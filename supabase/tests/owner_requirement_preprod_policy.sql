-- Seed identities only; every fixture is rolled back.
begin;
do $$
declare org uuid := '30000000-0000-0000-0000-000000000001'; private_org uuid := gen_random_uuid(); sh uuid := gen_random_uuid();
  issuer uuid := gen_random_uuid(); optional_issuer uuid := gen_random_uuid(); required_id uuid := gen_random_uuid(); optional_id uuid := gen_random_uuid(); license_id uuid := gen_random_uuid(); private_id uuid := gen_random_uuid();
begin
  insert into public.shows(id,organization_id,name,slug,start_date,end_date,is_public)
    values(sh,org,'Temporary credential visibility',sh::text,'2026-12-20','2026-12-20',true);
  insert into public.organizations(id,name,slug) values(private_org,'Temporary private organization',private_org::text);
  insert into public.external_credential_issuers(id,code,name,issuer_type)
    values(issuer,issuer::text,'Temporary test issuer','sanctioning_organization'),
          (optional_issuer,optional_issuer::text,'Temporary optional issuer','sanctioning_organization');
  insert into public.organization_external_credential_requirements(id,organization_id,external_credential_issuer_id,contact_type,identifier_type,is_required)
    values(required_id,org,issuer,'owner','membership',true),
          (optional_id,org,optional_issuer,'owner','membership',false),
          (license_id,org,issuer,'owner','license',true),
          (private_id,private_org,issuer,'owner','membership',true);
  perform set_config('test.owner_required',required_id::text,true);
  perform set_config('test.other_optional',optional_id::text,true);
  perform set_config('test.owner_license',license_id::text,true);
  perform set_config('test.private_requirement',private_id::text,true);
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-0000-0000-000000000006',true);
do $$ begin
  if not exists(select 1 from public.organization_external_credential_requirements where id=current_setting('test.owner_required')::uuid) then
    raise exception 'Public-show participants must see required owner membership configuration';
  end if;
  if exists(select 1 from public.organization_external_credential_requirements where id in (current_setting('test.other_optional')::uuid,current_setting('test.owner_license')::uuid,current_setting('test.private_requirement')::uuid)) then
    raise exception 'The policy must not expose optional, non-membership or private-organization requirements';
  end if;
end $$;
reset role;
set local role anon;
do $$ begin
  begin
    if exists(select 1 from public.organization_external_credential_requirements where id=current_setting('test.owner_required')::uuid) then
      raise exception 'Anonymous users must not see owner membership requirements';
    end if;
  exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
