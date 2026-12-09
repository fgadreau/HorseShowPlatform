-- Secure, email-bound invitations for association management teams.
alter table public.association_invitations
  add column if not exists expires_at timestamptz,
  add column if not exists sent_at timestamptz,
  add column if not exists delivery_required boolean not null default false;

update public.association_invitations
  set expires_at=created_at+interval '14 days' where expires_at is null;
alter table public.association_invitations
  alter column expires_at set default (now()+interval '14 days'),
  alter column expires_at set not null;

alter table public.association_invitations alter column role set default 'user';
update public.association_invitations set role='user' where role='member';
alter table public.association_invitations drop constraint if exists association_invitations_role_check;
alter table public.association_invitations add constraint association_invitations_role_check
  check (role in ('admin','secretary','scribe','announcer','user'));

-- The former policy exposed every pending invitation (including its token).
drop policy if exists "Anyone can read invitation by token" on public.association_invitations;
drop policy if exists "Org admins can manage invitations" on public.association_invitations;
create policy "Org admins can manage invitations"
  on public.association_invitations for all to authenticated
  using (public.is_platform_admin() or public.is_org_member(association_id,array['admin']))
  with check (public.is_platform_admin() or public.is_org_member(association_id,array['admin']));
revoke all on public.association_invitations from anon;

-- Let the guarded membership table accept only the exact invitation currently
-- being redeemed by the authenticated email address.
create or replace function public.organization_member_role_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_org uuid; v_trusted boolean; v_invited boolean:=false;
begin
  v_org:=case when tg_op='DELETE' then old.organization_id else new.organization_id end;
  perform pg_advisory_xact_lock(hashtextextended('association-roles:' || v_org::text,0));
  if tg_op='UPDATE' and (new.organization_id<>old.organization_id or new.user_id<>old.user_id) then
    raise exception 'ROLE_IDENTITY_IMMUTABLE';
  end if;
  if tg_op='DELETE' and not exists(select 1 from public.organizations where id=v_org) then return old; end if;
  if tg_op<>'DELETE' and nullif(current_setting('hsp.association_invitation_id',true),'') is not null then
    select exists(
      select 1 from public.association_invitations i
      join public.user_profiles p on p.id=new.user_id
      join auth.users u on u.id=p.user_id
      where i.id::text=current_setting('hsp.association_invitation_id',true)
        and i.association_id=new.organization_id and i.role=new.role
        and i.status='pending' and i.expires_at>now()
        and (not i.delivery_required or i.sent_at is not null)
        and u.id=auth.uid() and u.email_confirmed_at is not null and lower(u.email)=lower(i.email)
    ) into v_invited;
  end if;
  v_trusted:=v_invited or (auth.uid() is null and (session_user in ('postgres','supabase_admin') or coalesce(auth.jwt()->>'role','')='service_role'));
  if not (v_trusted or public.is_platform_admin() or public.is_org_member(v_org,array['admin'])) then
    if tg_op<>'INSERT' then raise exception 'ASSOCIATION_ADMIN_REQUIRED' using errcode='42501'; end if;
    if not public.can_claim_first_org_admin(v_org,new.user_id,new.role) then
      raise exception 'ASSOCIATION_ADMIN_REQUIRED' using errcode='42501';
    end if;
  end if;
  if tg_op in ('DELETE','UPDATE') and old.role='admin' and (tg_op='DELETE' or new.role<>'admin') then
    if not exists(select 1 from public.organization_members where organization_id=v_org and role='admin' and id<>old.id) then
      raise exception 'LAST_ASSOCIATION_ADMIN';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function public.organization_member_role_guard() from public,anon,authenticated;

create or replace function public.create_association_team_invitation(p_org uuid,p_email text,p_role text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_email text:=lower(btrim(p_email));
  v_profile uuid;
  v_invitation public.association_invitations;
begin
  perform pg_advisory_xact_lock(hashtextextended('association-roles:' || p_org::text,0));
  if auth.uid() is null or not (public.is_platform_admin() or public.is_org_member(p_org,array['admin'])) then
    raise exception 'ASSOCIATION_ADMIN_REQUIRED' using errcode='42501';
  end if;
  if not exists(select 1 from public.organizations where id=p_org) then raise exception 'ASSOCIATION_NOT_FOUND'; end if;
  if v_email is null or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then raise exception 'INVALID_INVITATION_EMAIL'; end if;
  if p_role is null or p_role not in ('admin','secretary','scribe','announcer','user') then raise exception 'INVALID_ASSOCIATION_ROLE'; end if;

  -- Account creation may have completed between the initial lookup and this call.
  select p.id into v_profile from public.user_profiles p join auth.users u on u.id=p.user_id
    where lower(u.email)=v_email;
  if v_profile is not null then
    perform public.set_association_team_role(p_org,v_email,p_role,null);
    update public.association_invitations set status='cancelled',updated_at=now()
      where association_id=p_org and lower(email)=v_email and status='pending';
    return jsonb_build_object('status','member_added');
  end if;

  select * into v_invitation from public.association_invitations
    where association_id=p_org and lower(email)=v_email and status='pending'
    order by created_at desc limit 1 for update;
  if found and v_invitation.role=p_role and v_invitation.delivery_required and v_invitation.sent_at is null and v_invitation.expires_at>now() then
    return jsonb_build_object('status','invitation_created','invitation_id',v_invitation.id);
  elsif found then
    update public.association_invitations set role=p_role,token=gen_random_uuid()::text,
      invited_by=auth.uid()::text,expires_at=now()+interval '14 days',sent_at=null,delivery_required=true,updated_at=now()
      where id=v_invitation.id returning * into v_invitation;
  else
    insert into public.association_invitations(association_id,email,role,invited_by,expires_at,delivery_required)
      values(p_org,v_email,p_role,auth.uid()::text,now()+interval '14 days',true) returning * into v_invitation;
  end if;
  return jsonb_build_object('status','invitation_created','invitation_id',v_invitation.id);
end $$;

create or replace function public.association_team_invitation_email_details(p_invitation uuid)
returns table(email text,role text,token text,organization_name text)
language plpgsql security definer set search_path='' as $$
declare v_org uuid;
begin
  select i.association_id into v_org from public.association_invitations i
    where i.id=p_invitation and i.status='pending' and i.expires_at>now();
  if v_org is null then raise exception 'ASSOCIATION_INVITATION_NOT_FOUND'; end if;
  if auth.uid() is null or not (public.is_platform_admin() or public.is_org_member(v_org,array['admin'])) then
    raise exception 'ASSOCIATION_ADMIN_REQUIRED' using errcode='42501';
  end if;
  return query select i.email::text,i.role::text,i.token::text,o.name::text
    from public.association_invitations i join public.organizations o on o.id=i.association_id
    where i.id=p_invitation and i.status='pending' and i.expires_at>now();
end $$;

create or replace function public.mark_association_team_invitation_sent(p_invitation uuid,p_token text)
returns void language plpgsql security definer set search_path='' as $$
declare v_org uuid;
begin
  select association_id into v_org from public.association_invitations where id=p_invitation and token=p_token;
  if v_org is null then raise exception 'ASSOCIATION_INVITATION_NOT_FOUND'; end if;
  if auth.uid() is null or not (public.is_platform_admin() or public.is_org_member(v_org,array['admin'])) then
    raise exception 'ASSOCIATION_ADMIN_REQUIRED' using errcode='42501';
  end if;
  update public.association_invitations set sent_at=coalesce(sent_at,now()),updated_at=now()
    where id=p_invitation and token=p_token;
end $$;

-- A token can identify an invitation, but only the authenticated invited email can redeem it.
create or replace function public.accept_association_invitation(target_token text)
returns json language plpgsql security definer set search_path='' as $$
declare
  v_invitation public.association_invitations;
  v_profile_id uuid;
  v_user_email text;
  v_membership_id uuid;
  v_org uuid;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501'; end if;
  select lower(email) into v_user_email from auth.users where id=auth.uid() and email_confirmed_at is not null;
  select association_id into v_org from public.association_invitations where token=target_token;
  if v_org is null then raise exception 'ASSOCIATION_INVITATION_NOT_FOUND'; end if;
  perform pg_advisory_xact_lock(hashtextextended('association-roles:' || v_org::text,0));
  select * into v_invitation from public.association_invitations
    where token=target_token and status='pending' and expires_at>now()
      and (not delivery_required or sent_at is not null) for update;
  if not found then raise exception 'ASSOCIATION_INVITATION_NOT_FOUND'; end if;
  if lower(v_invitation.email) is distinct from v_user_email then
    raise exception 'ASSOCIATION_INVITATION_EMAIL_MISMATCH' using errcode='42501';
  end if;
  select id into v_profile_id from public.user_profiles where user_id=auth.uid();
  if v_profile_id is null then raise exception 'USER_PROFILE_NOT_FOUND'; end if;
  perform set_config('hsp.association_invitation_id',v_invitation.id::text,true);
  insert into public.organization_members(user_id,organization_id,role)
    values(v_profile_id,v_invitation.association_id,v_invitation.role)
    on conflict(organization_id,user_id) do nothing returning id into v_membership_id;
  if v_membership_id is null then
    select id into v_membership_id from public.organization_members
      where organization_id=v_invitation.association_id and user_id=v_profile_id;
  end if;
  update public.association_invitations set status='accepted',accepted_by=auth.uid()::text,
    accepted_at=now(),updated_at=now() where id=v_invitation.id;
  perform set_config('hsp.association_invitation_id','',true);
  return json_build_object('invitation_id',v_invitation.id,'association_id',v_invitation.association_id,
    'invitation_role',v_invitation.role,'invitation_status','accepted','membership_id',v_membership_id);
end $$;

create or replace function public.accept_pending_association_invitations()
returns json[] language plpgsql security definer set search_path='' as $$
declare
  v_user_email text;
  v_profile_id uuid;
  v_invitation public.association_invitations;
  v_membership_id uuid;
  v_results json[]:='{}';
  v_candidate record;
begin
  if auth.uid() is null then raise exception 'AUTHENTICATION_REQUIRED' using errcode='42501'; end if;
  select lower(email) into v_user_email from auth.users where id=auth.uid() and email_confirmed_at is not null;
  select id into v_profile_id from public.user_profiles where user_id=auth.uid();
  if v_user_email is null or v_profile_id is null then return v_results; end if;
  for v_candidate in select id,association_id from public.association_invitations
    where lower(email)=v_user_email and status='pending' and expires_at>now()
      and (not delivery_required or sent_at is not null)
    order by association_id,created_at desc,id
  loop
    perform pg_advisory_xact_lock(hashtextextended('association-roles:' || v_candidate.association_id::text,0));
    select * into v_invitation from public.association_invitations
      where id=v_candidate.id and lower(email)=v_user_email and status='pending' and expires_at>now()
        and (not delivery_required or sent_at is not null) for update;
    if not found then continue; end if;
    perform set_config('hsp.association_invitation_id',v_invitation.id::text,true);
    insert into public.organization_members(user_id,organization_id,role)
      values(v_profile_id,v_invitation.association_id,v_invitation.role)
      on conflict(organization_id,user_id) do nothing returning id into v_membership_id;
    if v_membership_id is null then
      select id into v_membership_id from public.organization_members
        where organization_id=v_invitation.association_id and user_id=v_profile_id;
    end if;
    update public.association_invitations set status='accepted',accepted_by=auth.uid()::text,
      accepted_at=now(),updated_at=now() where id=v_invitation.id;
    v_results:=array_append(v_results,json_build_object('invitation_id',v_invitation.id,
      'association_id',v_invitation.association_id,'invitation_role',v_invitation.role,
      'invitation_status','accepted','membership_id',v_membership_id));
  end loop;
  perform set_config('hsp.association_invitation_id','',true);
  return v_results;
end $$;

revoke all on function public.create_association_team_invitation(uuid,text,text),
  public.association_team_invitation_email_details(uuid),
  public.mark_association_team_invitation_sent(uuid,text),
  public.accept_association_invitation(text),
  public.accept_pending_association_invitations() from public,anon;
grant execute on function public.create_association_team_invitation(uuid,text,text),
  public.association_team_invitation_email_details(uuid),
  public.mark_association_team_invitation_sent(uuid,text),
  public.accept_association_invitation(text),
  public.accept_pending_association_invitations() to authenticated;
