-- Published rider OPTS requirements are needed by participants before entry submission.
create policy "Participants view rider OPTS requirements for public shows"
  on public.organization_external_credential_requirements for select to authenticated
  using (
    is_required and contact_type = 'rider' and identifier_type = 'membership'
    and requirement_group_code = 'opts' and match_rule = 'at_least_one'
    and exists (
      select 1 from public.shows show
      where show.organization_id = organization_external_credential_requirements.organization_id
        and show.is_public
    )
  );

-- Previously, selecting two official OPTS in a scope created two independent rules.
update public.eligibility_requirements requirement
set requirement_group_code = 'rider-opts:' || coalesce(requirement.organization_discipline_id,
      requirement.block_id, requirement.class_id, requirement.block_template_id, requirement.class_template_id)::text,
    match_rule = 'at_least_one'
from public.external_credential_issuers issuer
where issuer.id = requirement.external_credential_issuer_id
  and issuer.issuer_type = 'provincial_territorial_sport_organization'
  and issuer.country_code = 'CA'
  and issuer.metadata @> '{"equestrian_canada_partner":true}'
  and requirement.requirement_type = 'external_contact_credential'
  and requirement.subject_type = 'rider'
  and requirement.credential_type = 'membership'
  and requirement.credential_product_id is null
  and requirement.requirement_group_code is null
  and requirement.match_rule = 'all';

create or replace function public.evaluate_entry_eligibility_requirements(
  target_entry_id uuid,
  target_reference_date date default current_date
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with entry_context as (
    select
      entry.id as entry_id,
      entry.organization_id,
      entry.horse_id,
      entry.owner_contact_id,
      entry.rider_contact_id,
      class_record.id as class_id,
      class_record.block_id,
      class_record.organization_discipline_id
    from public.entries entry
    join public.classes class_record on class_record.id = entry.class_id
    where entry.id = target_entry_id
  ), effective_requirements as (
    select requirement.*
    from public.eligibility_requirements requirement
    cross join entry_context context
    where requirement.organization_id = context.organization_id
      and requirement.is_active
      and requirement.is_required
      and (
        (requirement.scope_type = 'organization_discipline' and requirement.organization_discipline_id = context.organization_discipline_id)
        or (requirement.scope_type = 'block' and requirement.block_id = context.block_id)
        or (requirement.scope_type = 'class' and requirement.class_id = context.class_id)
      )
  ), evaluated as (
    select
      requirement.*,
      case requirement.requirement_type
        when 'host_membership' then exists (
          select 1
          from public.contact_organization_memberships membership
          cross join entry_context context
          where membership.organization_id = context.organization_id
            and membership.contact_id = case requirement.subject_type when 'owner' then context.owner_contact_id else context.rider_contact_id end
            and membership.status = 'active'
            and (requirement.validity_rule = 'present' or target_reference_date between membership.valid_from and membership.valid_until)
        )
        when 'external_contact_credential' then exists (
          select 1
          from public.contact_external_identifiers identifier
          cross join entry_context context
          where identifier.contact_id = case requirement.subject_type when 'owner' then context.owner_contact_id else context.rider_contact_id end
            and (requirement.external_credential_issuer_id is null or identifier.external_credential_issuer_id = requirement.external_credential_issuer_id)
            and (requirement.credential_product_id is null or identifier.credential_product_id = requirement.credential_product_id)
            and (requirement.credential_type is null or identifier.identifier_type = requirement.credential_type)
            and (requirement.validity_rule = 'present' or (
              identifier.status = 'active'
              and (identifier.valid_from is null or identifier.valid_from <= target_reference_date)
              and (identifier.expires_on is null or identifier.expires_on >= target_reference_date)
            ))
        )
        when 'horse_registration' then exists (
          select 1
          from public.horse_external_identifiers identifier
          cross join entry_context context
          where identifier.horse_id = context.horse_id
            and identifier.identifier_type = 'registration'
            and (requirement.external_credential_issuer_id is null or identifier.external_credential_issuer_id = requirement.external_credential_issuer_id)
            and (requirement.credential_product_id is null or identifier.credential_product_id = requirement.credential_product_id)
            and (requirement.validity_rule = 'present' or (
              identifier.status = 'active'
              and (identifier.valid_from is null or identifier.valid_from <= target_reference_date)
              and (identifier.expires_on is null or identifier.expires_on >= target_reference_date)
            ))
        )
        when 'rider_insurance' then (
          exists (
            select 1
            from public.contact_external_identifiers identifier
            join public.external_credential_products product on product.id = identifier.credential_product_id
            cross join entry_context context
            where identifier.contact_id = context.rider_contact_id
              and product.includes_liability_insurance
              and product.is_active
              and (requirement.external_credential_issuer_id is null or identifier.external_credential_issuer_id = requirement.external_credential_issuer_id)
              and (requirement.credential_product_id is null or identifier.credential_product_id = requirement.credential_product_id)
              and (requirement.validity_rule = 'present' or (
                identifier.status = 'active'
                and (identifier.valid_from is null or identifier.valid_from <= target_reference_date)
                and (identifier.expires_on is null or identifier.expires_on >= target_reference_date)
              ))
          )
          or (
            requirement.external_credential_issuer_id is null
            and requirement.credential_product_id is null
            and exists (
              select 1
              from public.contact_insurance_evidence evidence
              cross join entry_context context
              where evidence.contact_id = context.rider_contact_id
                and evidence.status = 'approved'
                and (evidence.valid_from is null or evidence.valid_from <= target_reference_date)
                and evidence.expires_on >= target_reference_date
                and (
                  nullif(requirement.settings ->> 'minimum_coverage_amount', '') is null
                  or coalesce(evidence.coverage_amount, 0) >= (requirement.settings ->> 'minimum_coverage_amount')::numeric
                )
            )
          )
        )
        when 'program_nomination' then exists (
          select 1
          from public.incentive_program_nominations nomination
          join public.incentive_programs program on program.id = nomination.incentive_program_id
          cross join entry_context context
          left join public.incentive_program_nominations stallion_nomination
            on stallion_nomination.id = nomination.qualifying_stallion_nomination_id
          where nomination.incentive_program_id = requirement.incentive_program_id
            and nomination.organization_id = context.organization_id
            and nomination.horse_id = context.horse_id
            and nomination.nomination_role in ('horse', 'foal')
            and nomination.status = 'active'
            and program.is_active
            and (nomination.valid_from is null or nomination.valid_from <= target_reference_date)
            and (nomination.valid_until is null or nomination.valid_until >= target_reference_date)
            and (program.valid_from is null or program.valid_from <= target_reference_date)
            and (program.valid_until is null or program.valid_until >= target_reference_date)
            and (
              program.program_type in ('horse_foal_nomination', 'performance_incentive')
              or (
                program.program_type in ('stallion_nomination', 'stallion_subscription_foal_nomination', 'stallion_incentive')
                and stallion_nomination.incentive_program_id = program.id
                and stallion_nomination.nomination_role = 'stallion'
                and stallion_nomination.status = 'active'
                and (stallion_nomination.valid_from is null or stallion_nomination.valid_from <= target_reference_date)
                and (stallion_nomination.valid_until is null or stallion_nomination.valid_until >= target_reference_date)
              )
            )
        )
        else false
      end as passed
    from effective_requirements requirement
  ), checks as (
    select id, scope_type, requirement_type, subject_type, label, passed, enforcement_mode, match_rule, created_at,
      case when requirement_group_code like 'rider-opts:%' and match_rule = 'at_least_one'
        then 'rider-opts:' || coalesce(organization_discipline_id, block_id, class_id)::text
        else coalesce(requirement_group_code, id::text)
      end as evaluation_group
    from evaluated
    union all
    select requirement.id, 'organization', 'external_contact_credential', 'rider',
      'Adhésion OPTS — ' || issuer.name,
      issuer.is_active and exists (
        select 1
        from public.contact_external_identifiers identifier
        where identifier.contact_id = context.rider_contact_id
          and identifier.external_credential_issuer_id = requirement.external_credential_issuer_id
          and identifier.identifier_type = 'membership'
          and (requirement.validity_rule = 'present' or (
            identifier.status = 'active'
            and (identifier.valid_from is null or identifier.valid_from <= target_reference_date)
            and (identifier.expires_on is null or identifier.expires_on >= target_reference_date)
          ))
      ),
      requirement.enforcement_mode, requirement.match_rule, requirement.created_at, 'organization-rider-opts'
    from entry_context context
    join public.organization_external_credential_requirements requirement
      on requirement.organization_id = context.organization_id
    join public.external_credential_issuers issuer on issuer.id = requirement.external_credential_issuer_id
    where requirement.is_required
      and requirement.contact_type = 'rider'
      and requirement.identifier_type = 'membership'
      and requirement.requirement_group_code = 'opts'
      and requirement.match_rule = 'at_least_one'
      and issuer.issuer_type = 'provincial_territorial_sport_organization'
      and issuer.country_code = 'CA'
      and issuer.metadata @> '{"equestrian_canada_partner":true}'
  ), grouped as (
    select
      evaluation_group,
      case when match_rule = 'all' then bool_and(passed) else bool_or(passed) end as passed,
      bool_or(enforcement_mode = 'blocking') as blocking,
      jsonb_agg(jsonb_build_object(
        'id', id,
        'scope_type', scope_type,
        'requirement_type', requirement_type,
        'subject_type', subject_type,
        'label', label,
        'passed', passed,
        'enforcement_mode', enforcement_mode
      ) order by created_at) as checks
    from checks
    group by evaluation_group, match_rule
  )
  select jsonb_build_object(
    'entry_id', target_entry_id,
    'reference_date', target_reference_date,
    'can_proceed', coalesce(bool_and(passed or not blocking), true),
    'status', case
      when count(*) = 0 then 'not_required'
      when bool_and(passed) then 'compliant'
      when bool_and(passed or not blocking) then 'warning'
      else 'non_compliant'
    end,
    'groups', coalesce(jsonb_agg(jsonb_build_object(
      'code', evaluation_group,
      'passed', passed,
      'blocking', blocking,
      'checks', checks
    )), '[]'::jsonb)
  )
  from grouped;
$$;
