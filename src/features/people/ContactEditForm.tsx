import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Plus, ShieldCheck } from "lucide-react";
import { ExternalMembershipGroups } from "../../components/ExternalMembershipGroups";
import { FormActions } from "../../components/ui";
import { contactLabel, errorMessage } from "../../lib/display";
import { defaultAcceptedExternalImportKeys } from "../../lib/externalImportProposal";
import type { Locale } from "../../lib/i18n";
import { updateContact, verifyNrhaMember } from "../../services/supabaseServices";
import type { Contact, ContactExternalIdentifier, ExternalCredentialIssuer, ExternalCredentialProduct, OrganizationExternalCredentialRequirement } from "../../types/domain";
import { uiText, buildExternalMembershipFields, hasMissingExternalMembershipNumber, InlineHealthMessage } from "../dashboard/shared";
import {
  integerFromMembershipNumber,
  compareNrhaMemberIdentity,
  nrhaMemberDataImportRows,
  nrhaMemberImportDecisionPayload,
  nrhaMemberMismatchMessage,
  nrhaMemberStatus,
  nrhaMemberVerificationFromPayload,
  nrhaMemberVerificationPayload,
  nrhaOfficialMemberValues,
  type NrhaMemberDataImportRow,
  type NrhaMemberLocalValues,
  type NrhaMemberVerificationState,
} from "./nrhaMemberValidation";

function ContactEditForm({
  locale = "fr",
  contact,
  contactExternalIdentifiers,
  externalCredentialProducts = [],
  externalCredentialIssuers = [],
  allowCredentialReview = false,
  membershipRequirements = [],
  onCancel,
  onUpdateContact,
  onVerifyNrhaMember,
}: {
  locale?: Locale;
  contact: Contact;
  contactExternalIdentifiers?: ContactExternalIdentifier[];
  externalCredentialProducts?: ExternalCredentialProduct[];
  externalCredentialIssuers?: ExternalCredentialIssuer[];
  allowCredentialReview?: boolean;
  membershipRequirements?: OrganizationExternalCredentialRequirement[];
  onCancel: () => void;
  onUpdateContact: (id: string, input: Parameters<typeof updateContact>[1]) => Promise<void>;
  onVerifyNrhaMember: (input: Parameters<typeof verifyNrhaMember>[0]) => Promise<Awaited<ReturnType<typeof verifyNrhaMember>>>;
}) {
  const type = contact.type;
  const [firstName, setFirstName] = useState(contact.first_name);
  const [middleName, setMiddleName] = useState(contact.middle_name ?? "");
  const [lastName, setLastName] = useState(contact.last_name);
  const [email, setEmail] = useState(contact.email ?? "");
  const [phone, setPhone] = useState(contact.phone ?? "");
  const [barnName, setBarnName] = useState(contact.barn_name ?? "");
  const [address, setAddress] = useState(contact.address ?? "");
  const [addressLine2, setAddressLine2] = useState(contact.address_line2 ?? "");
  const [city, setCity] = useState(contact.city ?? "");
  const [state, setState] = useState(contact.state ?? "");
  const [zipCode, setZipCode] = useState(contact.zip_code ?? "");
  const [country, setCountry] = useState(contact.country ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(contact.date_of_birth ?? "");
  const [membershipNumbers, setMembershipNumbers] = useState<Record<string, string>>(() =>
    Object.fromEntries((contactExternalIdentifiers ?? []).filter((membership) => membership.contact_id === contact.id).map((membership) => [membership.external_credential_issuer_id, membership.identifier_value])),
  );
  const [membershipProductIds, setMembershipProductIds] = useState<Record<string, string>>(() =>
    Object.fromEntries((contactExternalIdentifiers ?? []).filter((membership) => membership.contact_id === contact.id).map((membership) => [membership.external_credential_issuer_id, membership.credential_product_id ?? ""])),
  );
  const [membershipStatuses, setMembershipStatuses] = useState<Record<string, ContactExternalIdentifier["status"]>>(() =>
    Object.fromEntries((contactExternalIdentifiers ?? []).filter((membership) => membership.contact_id === contact.id).map((membership) => [membership.external_credential_issuer_id, membership.status])),
  );
  const [membershipExpiries, setMembershipExpiries] = useState<Record<string, string>>(() =>
    Object.fromEntries((contactExternalIdentifiers ?? []).filter((membership) => membership.contact_id === contact.id).map((membership) => [membership.external_credential_issuer_id, membership.expires_on ?? ""])),
  );
  const [nrhaMemberBusy, setNrhaMemberBusy] = useState(false);
  const [nrhaMemberMessage, setNrhaMemberMessage] = useState<InlineHealthMessage | null>(null);
  const [nrhaMemberLookup, setNrhaMemberLookup] = useState<Awaited<ReturnType<typeof verifyNrhaMember>> | null>(null);
  const [nrhaMemberVerification, setNrhaMemberVerification] = useState<NrhaMemberVerificationState | null>(null);
  const [nrhaMemberImportEvidence, setNrhaMemberImportEvidence] = useState<Record<string, unknown> | null>(null);
  const [saveMessage, setSaveMessage] = useState<InlineHealthMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const contactMemberships = useMemo(
    () => contactExternalIdentifiers?.filter((membership) => membership.contact_id === contact.id) ?? [],
    [contact.id, contactExternalIdentifiers],
  );
  const externalMembershipFields = useMemo(
    () => buildExternalMembershipFields(type, externalCredentialIssuers, membershipRequirements, contactMemberships),
    [contactMemberships, externalCredentialIssuers, membershipRequirements, type],
  );
  const nrhaExternalCredentialIssuer = externalMembershipFields.find((field) => field.organization.code.toUpperCase() === "NRHA")?.organization ?? null;
  const nrhaOrganizationId = nrhaExternalCredentialIssuer?.id ?? null;
  const currentNrhaMemberNumber = nrhaOrganizationId ? membershipNumbers[nrhaOrganizationId]?.trim() ?? "" : "";
  const existingNrhaMembership = nrhaOrganizationId
    ? contactMemberships.find((membership) => membership.external_credential_issuer_id === nrhaOrganizationId) ?? null
    : null;
  const existingNrhaLookup = nrhaMemberVerificationFromPayload(existingNrhaMembership?.verification_payload);
  const existingNrhaImportEvidence = existingNrhaMembership?.verification_payload?.externalImportDecision
    ? existingNrhaMembership.verification_payload
    : null;
  const existingNrhaOfficialValues = existingNrhaLookup ? nrhaOfficialMemberValues(existingNrhaLookup, { memberNumber: existingNrhaMembership?.identifier_value }) : null;
  const currentNrhaLocalValues: NrhaMemberLocalValues = {
    address,
    addressLine2,
    city,
    country,
    email,
    expiresOn: existingNrhaMembership?.expires_on ?? "",
    firstName,
    middleName,
    lastName,
    memberNumber: currentNrhaMemberNumber,
    phone,
    state,
    zipCode,
  };
  const existingNrhaRows = existingNrhaOfficialValues ? nrhaMemberDataImportRows(existingNrhaOfficialValues, currentNrhaLocalValues, locale) : [];
  const existingValidationStillCurrent =
    Boolean(existingNrhaMembership?.verification_source === "nrha_api" && existingNrhaLookup && existingNrhaRows.length === 0);
  const stateNrhaLocalValues: NrhaMemberLocalValues = {
    ...currentNrhaLocalValues,
    expiresOn: nrhaMemberVerification?.officialValues.expiresOn ?? currentNrhaLocalValues.expiresOn,
  };
  const stateNrhaRows = nrhaMemberVerification ? nrhaMemberDataImportRows(nrhaMemberVerification.officialValues, stateNrhaLocalValues, locale) : [];
  const stateValidationStillCurrent =
    Boolean(nrhaMemberVerification && nrhaMemberVerification.organizationId === nrhaOrganizationId && nrhaMemberVerification.memberNumber === currentNrhaMemberNumber && stateNrhaRows.length === 0);
  const verifiedNrhaMember: NrhaMemberVerificationState | null = stateValidationStillCurrent && nrhaMemberVerification
    ? nrhaMemberVerification
    : existingValidationStillCurrent && existingNrhaMembership && existingNrhaOfficialValues
      ? {
          memberNumber: currentNrhaMemberNumber,
          officialValues: existingNrhaOfficialValues,
          organizationId: existingNrhaMembership.external_credential_issuer_id,
          payload: existingNrhaMembership.verification_payload ?? (existingNrhaLookup ? nrhaMemberVerificationPayload(existingNrhaLookup) : {}),
        }
      : null;
  const activeNrhaOfficialValues = nrhaMemberLookup ? nrhaOfficialMemberValues(nrhaMemberLookup, { memberNumber: currentNrhaMemberNumber }) : existingNrhaOfficialValues;
  const displayNrhaLocalValues: NrhaMemberLocalValues = {
    ...currentNrhaLocalValues,
    expiresOn: verifiedNrhaMember?.officialValues.expiresOn ?? currentNrhaLocalValues.expiresOn,
  };
  const nrhaMemberRows = activeNrhaOfficialValues ? nrhaMemberDataImportRows(activeNrhaOfficialValues, displayNrhaLocalValues, locale) : [];
  const nrhaValidationWillReset =
    Boolean(existingNrhaMembership?.verification_source === "nrha_api" && existingNrhaLookup && !verifiedNrhaMember);
  const displayedNrhaMemberMessage: InlineHealthMessage | null =
    nrhaMemberMessage ??
    (verifiedNrhaMember
      ? {
          tone: "success",
          message: uiText(locale, "NRHA: membre validé. Si ces données changent, il faudra revalider.", "NRHA: member validated. If these details change, validation will be required again."),
        }
      : nrhaValidationWillReset
        ? {
            tone: "info",
            message: uiText(locale, "Validation NRHA à refaire: les données protégées ne correspondent plus à la fiche validée.", "NRHA validation required again: protected data no longer matches the validated record."),
          }
        : null);
  const missingRequiredMembership = hasMissingExternalMembershipNumber(externalMembershipFields, membershipNumbers);
  const requiresOpts = externalMembershipFields.some((field) => field.alternativeGroups.includes("opts"));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missingRequiredMembership) return;
    setSaveMessage(null);
    setBusy(true);

    try {
      await onUpdateContact(contact.id, {
        type,
        first_name: firstName,
        middle_name: middleName || null,
        last_name: lastName,
        email: email || null,
        phone: phone || null,
        barn_name: barnName || null,
        address: address || null,
        address_line2: addressLine2 || null,
        city: city || null,
        state: state || null,
        zip_code: zipCode || null,
        country: country || null,
        date_of_birth: dateOfBirth || null,
        external_memberships: externalMembershipFields.map((field) => {
          const verifiedMembership = verifiedNrhaMember && field.organization.id === verifiedNrhaMember.organizationId ? verifiedNrhaMember : null;

          return {
            external_credential_issuer_id: field.organization.id,
            credential_product_id: membershipProductIds[field.organization.id] || null,
            identifier_value: membershipNumbers[field.organization.id] ?? "",
            status: verifiedMembership ? nrhaMemberStatus(verifiedMembership.officialValues) : membershipStatuses[field.organization.id] ?? "pending",
            expires_on: verifiedMembership ? verifiedMembership.officialValues.expiresOn || null : membershipExpiries[field.organization.id] || null,
            verified_at: verifiedMembership ? new Date().toISOString() : null,
            verification_payload: field.organization.id === nrhaOrganizationId ? verifiedMembership?.payload ?? nrhaMemberImportEvidence ?? existingNrhaImportEvidence ?? undefined : undefined,
            verification_source: field.organization.id === nrhaOrganizationId && (verifiedMembership || nrhaMemberImportEvidence || existingNrhaImportEvidence) ? "nrha_api" : null,
          };
        }),
      });
    } catch (error) {
      setSaveMessage({
        tone: "error",
        message: errorMessage(error),
      });
    } finally {
      setBusy(false);
    }
  }

  function clearNrhaMemberValidation() {
    setNrhaMemberMessage(null);
    setNrhaMemberLookup(null);
    setNrhaMemberVerification(null);
    setNrhaMemberImportEvidence(null);
  }

  async function handleVerifyNrhaMember() {
    const memberNumber = integerFromMembershipNumber(currentNrhaMemberNumber);

    setNrhaMemberMessage(null);
    setNrhaMemberLookup(null);
    setNrhaMemberVerification(null);
    setNrhaMemberImportEvidence(null);

    if (!nrhaOrganizationId) {
      setNrhaMemberMessage({
        tone: "error",
        message: uiText(locale, "L'organisation externe NRHA doit être configurée avant la validation.", "The NRHA external organization must be configured before validation."),
      });
      return;
    }

    if (!memberNumber) {
      setNrhaMemberMessage({
        tone: "error",
        message: uiText(locale, "Entre un numéro de membre NRHA valide avant la validation.", "Enter a valid NRHA member number before validating."),
      });
      return;
    }

    if (!firstName.trim() || !lastName.trim()) {
      setNrhaMemberMessage({
        tone: "error",
        message: uiText(locale, "Prénom et nom sont requis pour valider NRHA.", "First name and last name are required for NRHA validation."),
      });
      return;
    }

    setNrhaMemberBusy(true);

    try {
      const verification = await onVerifyNrhaMember({
        emailAddress: email,
        firstName,
        fullName: [firstName, middleName, lastName].filter(Boolean).join(" "),
        lastName,
        memberNumber,
      });
      const officialValues = nrhaOfficialMemberValues(verification, { memberNumber });
      const identityComparison = compareNrhaMemberIdentity(
        { ...stateNrhaLocalValues, memberNumber: String(memberNumber) },
        officialValues,
      );

      if (verification.status === "not_found" || !verification.member) {
        setNrhaMemberMessage({
          tone: "error",
          message: uiText(locale, "NRHA: aucun membre trouvé pour ce numéro.", "NRHA: no member found for this number."),
        });
        return;
      }

      setNrhaMemberLookup(verification);

      if (verification.status === "verified" && verification.matched && identityComparison.verdict === "match") {
        setNrhaMemberVerification({
          memberNumber: String(memberNumber),
          officialValues,
          organizationId: nrhaOrganizationId,
          payload: nrhaMemberVerificationPayload(verification, identityComparison),
        });
        setNrhaMemberMessage({
          tone: "success",
          message: uiText(locale, "NRHA: membre confirmé.", "NRHA: member confirmed."),
        });
        return;
      }

      setNrhaMemberMessage({
        tone: "info",
        message: `${nrhaMemberMismatchMessage(verification, locale, identityComparison)} ${uiText(locale, "Tu peux importer les données officielles ci-dessous.", "You can import the official data below.")}`,
      });
    } catch (error) {
      setNrhaMemberMessage({
        tone: "error",
        message: errorMessage(error),
      });
    } finally {
      setNrhaMemberBusy(false);
    }
  }

  function handleApplyNrhaMemberData(keys: NrhaMemberDataImportRow["key"][]) {
    const activeLookup = nrhaMemberLookup ?? existingNrhaLookup;

    if (!activeNrhaOfficialValues || !nrhaOrganizationId || !activeLookup) {
      return;
    }

    const selectedKeys = new Set(keys);
    const intendedValues: NrhaMemberLocalValues = {
      address: selectedKeys.has("address") ? activeNrhaOfficialValues.address : address,
      addressLine2: selectedKeys.has("addressLine2") ? activeNrhaOfficialValues.addressLine2 : addressLine2,
      city: selectedKeys.has("city") ? activeNrhaOfficialValues.city : city,
      country: selectedKeys.has("country") ? activeNrhaOfficialValues.country : country,
      email: selectedKeys.has("email") ? activeNrhaOfficialValues.email : email,
      expiresOn: selectedKeys.has("expiresOn") ? activeNrhaOfficialValues.expiresOn : currentNrhaLocalValues.expiresOn,
      firstName: selectedKeys.has("firstName") ? activeNrhaOfficialValues.firstName : firstName,
      lastName: selectedKeys.has("lastName") ? activeNrhaOfficialValues.lastName : lastName,
      middleName: selectedKeys.has("middleName") ? activeNrhaOfficialValues.middleName : middleName,
      memberNumber: selectedKeys.has("memberNumber") ? activeNrhaOfficialValues.memberNumber : currentNrhaMemberNumber,
      phone: selectedKeys.has("phone") ? activeNrhaOfficialValues.phone : phone,
      state: selectedKeys.has("state") ? activeNrhaOfficialValues.state : state,
      zipCode: selectedKeys.has("zipCode") ? activeNrhaOfficialValues.zipCode : zipCode,
    };
    const comparison = compareNrhaMemberIdentity(intendedValues, activeNrhaOfficialValues);
    const importPayload = nrhaMemberImportDecisionPayload(activeLookup, nrhaMemberRows, selectedKeys, comparison);
    setNrhaMemberImportEvidence(importPayload);
    applyMemberValues(activeNrhaOfficialValues, selectedKeys);

    if (nrhaMemberRows.every((row) => selectedKeys.has(row.key))) {
      setNrhaMemberVerification({
        memberNumber: activeNrhaOfficialValues.memberNumber || currentNrhaMemberNumber,
        officialValues: activeNrhaOfficialValues,
        organizationId: nrhaOrganizationId,
        payload: importPayload,
      });
      setNrhaMemberMessage({
        tone: "success",
        message: uiText(locale, "Données NRHA importées et prêtes à enregistrer comme validées.", "NRHA data imported and ready to save as verified."),
      });
      return;
    }

    setNrhaMemberVerification(null);
    setNrhaMemberMessage({
      tone: "info",
      message: uiText(locale, "Champs NRHA sélectionnés importés. Les différences restantes devront être résolues avant d'enregistrer comme validé.", "Selected NRHA fields imported. Remaining differences must be resolved before saving as verified."),
    });
  }

  function applyMemberValues(values: ReturnType<typeof nrhaOfficialMemberValues>, selectedKeys?: Set<NrhaMemberDataImportRow["key"]>) {
    const shouldApply = (key: NrhaMemberDataImportRow["key"]) => !selectedKeys || selectedKeys.has(key);

    if (values.firstName && shouldApply("firstName")) setFirstName(values.firstName);
    if (values.middleName && shouldApply("middleName")) setMiddleName(values.middleName);
    if (values.lastName && shouldApply("lastName")) setLastName(values.lastName);
    if (values.email && shouldApply("email")) setEmail(values.email);
    if (values.phone && shouldApply("phone")) setPhone(values.phone);
    if (values.address && shouldApply("address")) setAddress(values.address);
    if (values.addressLine2 && shouldApply("addressLine2")) setAddressLine2(values.addressLine2);
    if (values.city && shouldApply("city")) setCity(values.city);
    if (values.state && shouldApply("state")) setState(values.state);
    if (values.zipCode && shouldApply("zipCode")) setZipCode(values.zipCode);
    if (values.country && shouldApply("country")) setCountry(values.country);
    if (values.memberNumber && nrhaOrganizationId && shouldApply("memberNumber")) {
      setMembershipNumbers((current) => ({
        ...current,
        [nrhaOrganizationId]: values.memberNumber,
      }));
    }
  }

  return (
    <section className="panel edit-panel">
      <div className="panel-header">
        <div>
          <h2>{uiText(locale, "Modifier le contact", "Edit contact")}</h2>
          <p>{contactLabel(contact)}</p>
        </div>
      </div>
      <form className="stack" onSubmit={handleSubmit}>
        <div className="form-grid">
          <label>
            {uiText(locale, "Prénom", "First name")}
            <input
              required
              value={firstName}
              onChange={(event) => {
                setFirstName(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>

          <label>
            {uiText(locale, "Nom", "Last name")}
            <input
              required
              value={lastName}
              onChange={(event) => {
                setLastName(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
        </div>
        <div className="form-grid">
          <label>
            {uiText(locale, "Courriel", "Email")}
            <input
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
          <label>
            {uiText(locale, "Téléphone", "Phone")}
            <input
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
        </div>
        <label>
          {uiText(locale, "Écurie", "Barn")}
          <input value={barnName} onChange={(event) => setBarnName(event.target.value)} />
        </label>
        <label>
          {uiText(locale, "Adresse", "Address")}
          <input
            value={address}
            onChange={(event) => {
              setAddress(event.target.value);
              clearNrhaMemberValidation();
            }}
          />
        </label>
        <label>
          {uiText(locale, "Appartement, suite, unité", "Apartment, suite, unit")}
          <input
            value={addressLine2}
            onChange={(event) => {
              setAddressLine2(event.target.value);
              clearNrhaMemberValidation();
            }}
          />
        </label>
        <div className="form-grid">
          <label>
            {uiText(locale, "Ville", "City")}
            <input
              value={city}
              onChange={(event) => {
                setCity(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
          <label>
            {uiText(locale, "Province / État", "Province / State")}
            <input
              value={state}
              onChange={(event) => {
                setState(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
        </div>
        <div className="form-grid">
          <label>
            {uiText(locale, "Code postal", "Postal code")}
            <input
              value={zipCode}
              onChange={(event) => {
                setZipCode(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
          <label>
            {uiText(locale, "Pays", "Country")}
            <input
              value={country}
              onChange={(event) => {
                setCountry(event.target.value);
                clearNrhaMemberValidation();
              }}
            />
          </label>
        </div>
        <label>
          {uiText(locale, "Date de naissance", "Date of birth")}
          <input type="date" value={dateOfBirth} onChange={(event) => setDateOfBirth(event.target.value)} />
        </label>
        {externalMembershipFields.length ? (
          <div className="external-membership-fields">
            <div className="inline-form-header">
              <strong>{uiText(locale, "Numéros de membre externes", "External membership numbers")}</strong>
              <span>{uiText(locale, "Une validation NRHA existante est conservée seulement si les données protégées restent identiques.", "An existing NRHA validation is kept only if protected details remain identical.")}</span>
            </div>
            <ExternalMembershipGroups
              items={externalMembershipFields}
              getIssuer={(field) => field.organization}
              locale={locale}
              optsDetails={requiresOpts ? <span className="input-help">{uiText(locale, "Indiquez au moins un numéro parmi les OPTS acceptées par l’association.", "Enter at least one membership number from a PTSO accepted by the association.")}</span> : null}
              nrhaDetails={<>
                <InlineHealthMessage value={displayedNrhaMemberMessage} />
                {nrhaMemberRows.length ? (
                  <NrhaMemberDataPanel rows={nrhaMemberRows} locale={locale} onApply={handleApplyNrhaMemberData} />
                ) : null}
              </>}
              renderItem={(field) => {
                const issuerProducts = externalCredentialProducts.filter((product) => product.external_credential_issuer_id === field.organization.id && product.is_active);
                return <div className="stack compact-stack external-membership-entry">
                  <label>{field.organization.issuer_type === "provincial_territorial_sport_organization" ? field.organization.name : field.organization.code} #
                    <input
                      required={field.required}
                      value={membershipNumbers[field.organization.id] ?? ""}
                      onChange={(event) => {
                        setMembershipNumbers((current) => ({
                          ...current,
                          [field.organization.id]: event.target.value,
                        }));

                        if (field.organization.code.toUpperCase() === "NRHA") {
                          clearNrhaMemberValidation();
                        }
                      }}
                    />
                    {field.organization.code.toUpperCase() === "NRHA" ? (
                      <div className="row-actions">
                        <button className="ghost-button" disabled={busy || nrhaMemberBusy || !membershipNumbers[field.organization.id]?.trim()} type="button" onClick={handleVerifyNrhaMember}>
                          <ShieldCheck size={18} />
                          {nrhaMemberBusy ? uiText(locale, "Validation...", "Validating...") : uiText(locale, "Valider NRHA", "Validate NRHA")}
                        </button>
                      </div>
                    ) : null}
                  </label>
                  {issuerProducts.length ? <label>{uiText(locale, "Type de carte ou produit", "Membership or product type")}<select value={membershipProductIds[field.organization.id] ?? ""} onChange={(event) => setMembershipProductIds((current) => ({ ...current, [field.organization.id]: event.target.value }))}><option value="">Non précisé</option>{issuerProducts.map((product) => <option key={product.id} value={product.id}>{product.name}{product.includes_liability_insurance ? ` — ${uiText(locale, "assurance incluse", "insurance included")}` : ""}</option>)}</select></label> : null}
                  {allowCredentialReview ? <div className="form-grid"><label>{uiText(locale, "Statut", "Status")}<select value={membershipStatuses[field.organization.id] ?? "pending"} onChange={(event) => setMembershipStatuses((current) => ({ ...current, [field.organization.id]: event.target.value as ContactExternalIdentifier["status"] }))}><option value="pending">À vérifier</option><option value="active">Active</option><option value="expired">Expirée</option><option value="inactive">Inactive</option><option value="revoked">Révoquée</option></select></label><label>{uiText(locale, "Expiration", "Expiry")}<input type="date" value={membershipExpiries[field.organization.id] ?? ""} onChange={(event) => setMembershipExpiries((current) => ({ ...current, [field.organization.id]: event.target.value }))} /></label></div> : null}
                </div>;
              }}
            />
          </div>
        ) : null}
        <InlineHealthMessage value={saveMessage} />
        {missingRequiredMembership ? (
          <InlineHealthMessage
            value={{
              tone: "info",
              message: uiText(locale, "Un numéro externe obligatoire est manquant.", "A required external membership number is missing."),
            }}
          />
        ) : null}
        <FormActions busy={busy} disabled={missingRequiredMembership} cancelLabel={uiText(locale, "Annuler", "Cancel")} saveLabel={uiText(locale, "Sauvegarder", "Save changes")} onCancel={onCancel} />
      </form>
    </section>
  );
}

function NrhaMemberDataPanel({
  locale,
  rows,
  onApply,
}: {
  locale: Locale;
  rows: NrhaMemberDataImportRow[];
  onApply: (keys: NrhaMemberDataImportRow["key"][]) => void;
}) {
  const [selectedKeys, setSelectedKeys] = useState<Set<NrhaMemberDataImportRow["key"]>>(() => new Set(defaultAcceptedExternalImportKeys(rows)));
  const rowSelectionSignature = rows.map((row) => `${row.key}:${row.current}:${row.official}`).join("|");

  useEffect(() => {
    setSelectedKeys(new Set(defaultAcceptedExternalImportKeys(rows)));
  }, [rowSelectionSignature]);

  function toggleKey(key: NrhaMemberDataImportRow["key"]) {
    setSelectedKeys((current) => {
      const next = new Set(current);

      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }

      return next;
    });
  }

  return (
    <div className="nrha-data-import-panel">
      <div className="inline-form-header">
        <strong>{uiText(locale, "Données NRHA disponibles", "Available NRHA data")}</strong>
        <span>{uiText(locale, "Les champs vides sont présélectionnés. Toute valeur HSP existante à remplacer doit être cochée explicitement.", "Missing fields are preselected. Any existing HSP value to replace must be checked explicitly.")}</span>
      </div>
      <div className="nrha-data-import-list">
        {rows.map((row) => (
          <div className="nrha-data-import-row" key={row.key}>
            <span>{row.label}</span>
            <strong>HSP: {row.current}</strong>
            <strong>NRHA: {row.official}</strong>
            <label className="nrha-data-import-choice">
              <input checked={selectedKeys.has(row.key)} type="checkbox" onChange={() => toggleKey(row.key)} />
              {uiText(locale, "Utiliser NRHA", "Use NRHA")}
            </label>
          </div>
        ))}
      </div>
      <button className="ghost-button" disabled={!selectedKeys.size} type="button" onClick={() => onApply(Array.from(selectedKeys))}>
        <Plus size={18} />
        {uiText(locale, "Importer les champs sélectionnés", "Import selected fields")}
      </button>
    </div>
  );
}

export { ContactEditForm };
