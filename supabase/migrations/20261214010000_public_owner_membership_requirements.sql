-- Les participants doivent connaitre les cartes exigees du proprietaire avant
-- de soumettre une inscription a un concours public. Cette politique expose
-- uniquement la configuration de l'exigence, jamais les numeros de membre.
create policy "Participants view owner membership requirements for public shows"
  on public.organization_external_credential_requirements for select to authenticated
  using (
    is_required
    and contact_type = 'owner'
    and identifier_type = 'membership'
    and exists (
      select 1
      from public.shows show_record
      where show_record.organization_id = organization_external_credential_requirements.organization_id
        and show_record.is_public
    )
  );
