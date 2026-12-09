-- Membership partners listed by Equestrian Canada. Keep existing issuer IDs.
-- https://equestrian.ca/community/get-involved/provincial-territorial-partners/
insert into public.external_credential_issuers as issuer
  (code, name, issuer_type, country_code, subdivision_code, website_url, metadata)
select partner.code, partner.name, 'provincial_territorial_sport_organization', 'CA',
  partner.subdivision_code, partner.website_url, '{"opts":true,"equestrian_canada_partner":true}'::jsonb
from (values
  ('HORSE_COUNCIL_BC', 'Horse Council British Columbia', 'CA-BC', 'https://www.hcbc.ca/'),
  ('ALBERTA_EQUESTRIAN_FEDERATION', 'Alberta Equestrian Federation', 'CA-AB', 'https://www.albertaequestrian.com/'),
  ('SASKATCHEWAN_HORSE_FEDERATION', 'Saskatchewan Horse Federation', 'CA-SK', 'https://www.saskhorse.ca/'),
  ('MANITOBA_HORSE_COUNCIL', 'Manitoba Horse Council', 'CA-MB', 'https://manitobahorsecouncil.ca/'),
  ('ONTARIO_EQUESTRIAN', 'Ontario Equestrian', 'CA-ON', 'https://ontarioequestrian.ca/'),
  ('CHEVAL_QUEBEC', 'Cheval Québec', 'CA-QC', 'https://www.cheval.quebec/'),
  ('EQUESTRIAN_NOVA_SCOTIA', 'Equestrian Nova Scotia', 'CA-NS', 'https://equestriannovascotia.ca/'),
  ('NEW_BRUNSWICK_EQUESTRIAN_ASSOCIATION', 'New Brunswick Equestrian Association', 'CA-NB', 'https://nbea.ca/'),
  ('PRINCE_EDWARD_ISLAND_HORSE_COUNCIL', 'Prince Edward Island Horse Council', 'CA-PE', 'https://www.islandhorsecouncil.ca/'),
  ('NEWFOUNDLAND_LABRADOR_EQUESTRIAN_ASSOCIATION', 'Newfoundland and Labrador Equestrian Association', 'CA-NL', 'https://equestriannl.ca/'),
  ('EQUINE_ASSOCIATION_OF_YUKON', 'Equine Association of Yukon', 'CA-YT', 'https://equineyukon.weebly.com/')
) as partner(code, name, subdivision_code, website_url)
on conflict (code) do update set
  name = excluded.name,
  issuer_type = excluded.issuer_type,
  country_code = excluded.country_code,
  subdivision_code = excluded.subdivision_code,
  website_url = excluded.website_url,
  is_active = true,
  metadata = issuer.metadata || excluded.metadata;

-- Offer these partners where the platform already makes an OPTS available.
-- Adding catalog links does not create or activate eligibility requirements.
with disciplines_with_opts as (
  select distinct link.discipline_id
  from public.discipline_credential_issuers link
  join public.external_credential_issuers issuer on issuer.id = link.external_credential_issuer_id
  where link.is_active and issuer.metadata @> '{"equestrian_canada_partner": true}'
)
insert into public.discipline_credential_issuers (discipline_id, external_credential_issuer_id)
select discipline.discipline_id, issuer.id
from disciplines_with_opts discipline
cross join public.external_credential_issuers issuer
where issuer.metadata @> '{"equestrian_canada_partner": true}'
on conflict (discipline_id, external_credential_issuer_id) do nothing;
