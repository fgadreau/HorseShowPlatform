\set ON_ERROR_STOP on
begin;
set local request.jwt.claim.sub = '10000000-0000-0000-0000-000000000001';

insert into public.entries (
  id, organization_id, show_id, horse_id, class_id, created_by_user_id,
  owner_contact_id, rider_contact_id, payer_contact_id, status
)
select
  '90000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001',
  '40000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000001',
  '60000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
  '70000000-0000-0000-0000-000000000001', '70000000-0000-0000-0000-000000000002',
  '70000000-0000-0000-0000-000000000001', 'draft'
where not exists (select 1 from public.entries where id = '90000000-0000-0000-0000-000000000001');

do $$
declare
  test_entry constant uuid := '90000000-0000-0000-0000-000000000001';
  test_date constant date := '2026-06-12';
  organization uuid;
  rider uuid;
  directory uuid;
  discipline uuid;
  quebec uuid := (select id from public.external_credential_issuers where code = 'CHEVAL_QUEBEC');
  ontario uuid := (select id from public.external_credential_issuers where code = 'ONTARIO_EQUESTRIAN');
  test_step integer;
  assessment jsonb;
  opts_group jsonb;
  discipline_opts_group jsonb;
begin
  select entry.organization_id, entry.rider_contact_id, class.organization_discipline_id, directory.discipline_id
  into strict organization, rider, directory, discipline
  from public.entries entry
  join public.classes class on class.id = entry.class_id
  join public.organization_disciplines directory on directory.id = class.organization_discipline_id
  where entry.id = test_entry;

  insert into public.organization_external_credential_requirements
    (organization_id, external_credential_issuer_id, contact_type, identifier_type, requirement_group_code, match_rule)
  values (organization, quebec, 'rider', 'membership', 'opts', 'at_least_one'),
         (organization, ontario, 'rider', 'membership', 'opts', 'at_least_one');

  insert into public.discipline_credential_issuers (discipline_id, external_credential_issuer_id)
  values (discipline, quebec), (discipline, ontario) on conflict do nothing;
  insert into public.eligibility_requirements (
    organization_id, scope_type, organization_discipline_id, requirement_type, subject_type,
    external_credential_issuer_id, credential_type, requirement_group_code, match_rule
  )
  values (organization, 'organization_discipline', directory, 'external_contact_credential',
          'rider', quebec, 'membership', 'rider-opts:' || directory, 'at_least_one'),
         (organization, 'organization_discipline', directory, 'external_contact_credential',
          'rider', ontario, 'membership', 'rider-opts:' || directory, 'at_least_one');

  delete from public.contact_external_identifiers
  where contact_id = rider and identifier_type = 'membership'
    and external_credential_issuer_id in (quebec, ontario);

  for test_step in 0..4 loop
    case test_step
      when 0 then null;
      when 1 then
        insert into public.contact_external_identifiers
          (contact_id, external_credential_issuer_id, identifier_type, identifier_value, status, expires_on)
        values (rider, quebec, 'membership', 'CQ-TEST', 'active', test_date);
      when 2 then
        insert into public.contact_external_identifiers
          (contact_id, external_credential_issuer_id, identifier_type, identifier_value, status)
        values (rider, ontario, 'membership', 'OE-TEST', 'active');
      when 3 then
        update public.contact_external_identifiers set status = 'pending'
        where contact_id = rider and identifier_type = 'membership' and external_credential_issuer_id = ontario;
      when 4 then
        update public.contact_external_identifiers set expires_on = test_date - 1
        where contact_id = rider and identifier_type = 'membership' and external_credential_issuer_id = quebec;
    end case;

    assessment := public.evaluate_entry_eligibility_requirements(test_entry, test_date);
    select value into opts_group from jsonb_array_elements(assessment -> 'groups')
    where value ->> 'code' = 'organization-rider-opts';
    select value into discipline_opts_group from jsonb_array_elements(assessment -> 'groups')
    where value ->> 'code' = 'rider-opts:' || directory;
    if opts_group is null
      or jsonb_array_length(opts_group -> 'checks') <> 2
      or (opts_group ->> 'passed')::boolean is distinct from (test_step in (1, 2, 3))
      or (discipline_opts_group ->> 'passed')::boolean is distinct from (test_step in (1, 2, 3))
      or (test_step in (0, 4) and (assessment ->> 'can_proceed')::boolean is distinct from false)
    then
      raise exception 'Unexpected OPTS assessment at step %: %', test_step, assessment;
    end if;
  end loop;
  raise notice 'OK — one or more valid OPTS passes; no valid OPTS blocks.';
end;
$$;

rollback;
