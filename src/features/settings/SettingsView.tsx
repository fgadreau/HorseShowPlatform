import {MembershipBillingSetup} from "./MembershipBillingSetup";
import {HouseIneligibilitySettings} from './HouseIneligibilitySettings';
import { AssociationTeamSettings } from "./AssociationTeamSettings";
import { AssociationLogoSettings } from "./AssociationLogoSettings";
import { MembershipImportSettings } from './MembershipImportSettings';
import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { AssociationSettingsLayout, SettingsSection } from './AssociationSettingsLayout';
import { EmptyState, ViewIntro } from "../../components/ui";
import { ExternalMembershipGroups } from "../../components/ExternalMembershipGroups";
import { canadianProvinceOptions, countryOptions, currencyOptions, taxPresetById, taxPresetForLocation, taxPresetIdForValues, taxPresetsForLocation, type TaxPreset } from "../../lib/billingSettings";
import { errorMessage, formatCurrency, formatDate, numericValue } from "../../lib/display";
import { isExternalMembershipIssuer, isOfficialOptsIssuer } from "../../lib/externalMembershipIssuers";
import type { Locale } from "../../lib/i18n";
import type { AppContext } from "../../services/supabaseServices";
import { createOrganizationMembershipType, createOrganizationProduct, setOrganizationExternalCredentialRequirement, setOrganizationHealthPolicy, updateOrganizationHealthSettings, updateOrganizationMembershipType, updateOrganizationProduct } from "../../services/supabaseServices";
import type { CogginsValidityRule, ExternalCredentialIssuer, HealthIdentityValidationRequirement, HealthPolicyEnforcementMode, Organization, OrganizationBackNumber, OrganizationExternalCredentialRequirement, OrganizationHealthPolicy, OrganizationMembershipType, OrganizationProduct, ProductCategory, SanctioningBody } from "../../types/domain";
import { uiText, organizationBackNumberMode } from "../dashboard/shared";
import { backNumberPolicyLabel } from "../classes/classUtils";
import { DisciplineRequirementsSettings } from "./DisciplineRequirementsSettings";

type OrganizationBillingFormState = {
  name: string;
  shortName: string;
  primaryContactName: string;
  primaryContactEmail: string;
  primaryContactPhone: string;
  billingName: string;
  billingEmail: string;
  billingPhone: string;
  address: string;
  addressLine2: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  currency: string;
  taxPresetId: string;
  taxName: string;
  taxRate: string;
  taxNumber: string;
  secondaryTaxName: string;
  secondaryTaxNumber: string;
};

type MembershipTypeFormState = {
  id: string;
  name: string;
  code: string;
  description: string;
  seasonYear: string;
  price: string;
  taxApplicable: boolean;
  validFrom: string;
  validUntil: string;
  isActive: boolean;
  isPublic: boolean;
};

type ProductFormState = {
  id: string;
  name: string;
  code: string;
  description: string;
  category: ProductCategory;
  defaultPrice: string;
  taxApplicable: boolean;
  isActive: boolean;
};

type HealthPolicyFormState = {
  effectiveFrom: string;
  cogginsRequired: boolean;
  cogginsValidityRule: CogginsValidityRule;
  cogginsValidityMonths: string;
  influenzaRequired: boolean;
  rhinoRequired: boolean;
  comboVaccineAccepted: boolean;
  vaccineValidityMonths: string;
  identityValidationRequirement: HealthIdentityValidationRequirement;
  associationReviewRequired: boolean;
  enforcementMode: HealthPolicyEnforcementMode;
  notes: string;
};

const productCategoryOptions: ProductCategory[] = ["stall_extra", "feed", "merch", "ticket", "meal", "admin_fee", "manual"];

function currentSeasonYear() {
  return new Date().getFullYear();
}

function seasonStartDate(year: number) {
  return `${year}-01-01`;
}

function seasonEndDate(year: number) {
  return `${year}-12-31`;
}

function membershipTypeFormState(type?: OrganizationMembershipType | null): MembershipTypeFormState {
  const seasonYear = type?.season_year ?? currentSeasonYear();
  return {
    id: type?.id ?? "",
    name: type?.name ?? "",
    code: type?.code ?? "",
    description: type?.description ?? "",
    seasonYear: String(seasonYear),
    price: type ? String(type.price ?? 0) : "",
    taxApplicable: type?.tax_applicable ?? false,
    validFrom: type?.valid_from ?? seasonStartDate(seasonYear),
    validUntil: type?.valid_until ?? seasonEndDate(seasonYear),
    isActive: type?.is_active ?? true,
    isPublic: type?.is_public ?? true,
  };
}

function productFormState(product?: OrganizationProduct | null): ProductFormState {
  return {
    id: product?.id ?? "",
    name: product?.name ?? "",
    code: product?.code ?? "",
    description: product?.description ?? "",
    category: product?.category ?? "manual",
    defaultPrice: product ? String(product.default_price ?? 0) : "",
    taxApplicable: product?.tax_applicable ?? true,
    isActive: product?.is_active ?? true,
  };
}

function healthPolicyFormState(policy?: OrganizationHealthPolicy | null): HealthPolicyFormState {
  return {
    effectiveFrom: new Date().toISOString().slice(0, 10),
    cogginsRequired: policy?.coggins_required ?? true,
    cogginsValidityRule: policy?.coggins_validity_rule ?? "rolling_months",
    cogginsValidityMonths: String(policy?.coggins_validity_months ?? 12),
    influenzaRequired: policy?.influenza_required ?? true,
    rhinoRequired: policy?.rhino_required ?? true,
    comboVaccineAccepted: policy?.combo_vaccine_accepted ?? true,
    vaccineValidityMonths: String(policy?.vaccine_validity_months ?? 6),
    identityValidationRequirement: policy?.identity_validation_requirement ?? "identified",
    associationReviewRequired: policy?.association_review_required ?? false,
    enforcementMode: policy?.enforcement_mode ?? "blocking",
    notes: policy?.notes ?? "",
  };
}

function boundedHealthMonths(value: string, fallback: number) {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) ? Math.min(36, Math.max(1, parsed)) : fallback;
}

function organizationBillingFormState(organization: Organization | null): OrganizationBillingFormState {
  const country = (organization?.country ?? "CA").toUpperCase();
  const state = (organization?.state ?? (country === "CA" ? "QC" : "")).toUpperCase();
  const locationPreset = taxPresetForLocation(country, state);
  const taxName = organization?.tax_name ?? locationPreset.taxName;
  const taxRate = organization?.tax_rate ?? locationPreset.rate ?? 0;

  return {
    name: organization?.name ?? "",
    shortName: organization?.short_name ?? "",
    primaryContactName: organization?.primary_contact_name ?? "",
    primaryContactEmail: organization?.primary_contact_email ?? "",
    primaryContactPhone: organization?.primary_contact_phone ?? "",
    billingName: organization?.billing_name ?? organization?.name ?? "",
    billingEmail: organization?.billing_email ?? organization?.primary_contact_email ?? "",
    billingPhone: organization?.billing_phone ?? organization?.primary_contact_phone ?? "",
    address: organization?.address ?? "",
    addressLine2: organization?.address_line2 ?? "",
    city: organization?.city ?? "",
    state,
    zipCode: organization?.zip_code ?? "",
    country,
    currency: organization?.currency ?? "CAD",
    taxPresetId: taxPresetIdForValues(country, state, taxRate, taxName),
    taxName,
    taxRate: taxRateValue(taxRate),
    taxNumber: organization?.tax_number ?? "",
    secondaryTaxName: organization?.secondary_tax_name ?? locationPreset.secondaryTaxName ?? "",
    secondaryTaxNumber: organization?.secondary_tax_number ?? "",
  };
}

function applyTaxPresetToBillingForm(current: OrganizationBillingFormState, preset: TaxPreset, preserveManualRate = false): OrganizationBillingFormState {
  return {
    ...current,
    taxPresetId: preset.id,
    taxName: preset.taxName,
    taxRate: preset.rate == null ? (preserveManualRate ? current.taxRate : "0") : taxRateValue(preset.rate),
    secondaryTaxName: preset.secondaryTaxName ?? "",
  };
}

function taxRateValue(value: number) {
  return Number.isInteger(value) ? String(value) : String(value);
}

function taxRateNumber(value: string) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
}

function SettingsView({
  locale = "fr",
  context,
  externalCredentialIssuers,
  healthPolicy,
  healthPolicies,
  membershipRequirements,
  membershipTypes,
  organization,
  onCreateOrganizationMembershipType,
  onCreateOrganizationProduct,
  onSetExternalMembershipRequirement,
  onSetOrganizationHealthPolicy,
  onUpdateOrganizationHealthSettings,
  onUpdateOrganizationMembershipType,
  onUpdateOrganizationProduct,
  onRefresh,
  products,
}: {
  locale?: Locale;
  context: AppContext | null;
  externalCredentialIssuers: ExternalCredentialIssuer[];
  healthPolicy: OrganizationHealthPolicy | null;
  healthPolicies: OrganizationHealthPolicy[];
  membershipRequirements: OrganizationExternalCredentialRequirement[];
  membershipTypes: OrganizationMembershipType[];
  organization: Organization | null;
  onCreateOrganizationMembershipType: (input: Parameters<typeof createOrganizationMembershipType>[0]) => Promise<void>;
  onCreateOrganizationProduct: (input: Parameters<typeof createOrganizationProduct>[0]) => Promise<void>;
  onSetExternalMembershipRequirement: (input: Parameters<typeof setOrganizationExternalCredentialRequirement>[0]) => Promise<void>;
  onSetOrganizationHealthPolicy: (input: Parameters<typeof setOrganizationHealthPolicy>[0]) => Promise<void>;
  onUpdateOrganizationHealthSettings: (id: string, input: Parameters<typeof updateOrganizationHealthSettings>[1]) => Promise<void>;
  onUpdateOrganizationMembershipType: (id: string, input: Parameters<typeof updateOrganizationMembershipType>[1]) => Promise<void>;
  onUpdateOrganizationProduct: (id: string, input: Parameters<typeof updateOrganizationProduct>[1]) => Promise<void>;
  onRefresh: () => void;
  products: OrganizationProduct[];
}) {
  const [busyRequirementId, setBusyRequirementId] = useState("");
  const [membershipRequirementError, setMembershipRequirementError] = useState("");
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingForm, setBillingForm] = useState<OrganizationBillingFormState>(() => organizationBillingFormState(organization));
  const [membershipBusyId, setMembershipBusyId] = useState("");
  const [membershipTypeForm, setMembershipTypeForm] = useState<MembershipTypeFormState>(() => membershipTypeFormState());
  const [productBusyId, setProductBusyId] = useState("");
  const [productForm, setProductForm] = useState<ProductFormState>(() => productFormState());
  const [healthBusy, setHealthBusy] = useState(false);
  const [backNumberPolicy, setBackNumberPolicy] = useState<OrganizationBackNumber["assignment_mode"]>(organizationBackNumberMode(organization));
  const [healthPolicyForm, setHealthPolicyForm] = useState<HealthPolicyFormState>(() => healthPolicyFormState(healthPolicy));
  const isCanadaBillingAddress = billingForm.country === "CA";
  const availableTaxPresets = taxPresetsForLocation(billingForm.country, billingForm.state);
  const selectedTaxPresetId = availableTaxPresets.some((preset) => preset.id === billingForm.taxPresetId) ? billingForm.taxPresetId : "manual";
  const riderRequirementIds = new Set(
    membershipRequirements
      .filter((requirement) => requirement.contact_type === "rider" && requirement.identifier_type === "membership" && requirement.is_required)
      .map((requirement) => requirement.external_credential_issuer_id),
  );
  const ownerRequirementIds = new Set(
    membershipRequirements
      .filter((requirement) => requirement.contact_type === "owner" && requirement.identifier_type === "membership" && requirement.is_required)
      .map((requirement) => requirement.external_credential_issuer_id),
  );
  const membershipIssuers = externalCredentialIssuers.filter((issuer) =>
    isExternalMembershipIssuer(issuer) || riderRequirementIds.has(issuer.id) || ownerRequirementIds.has(issuer.id),
  );
  const officialOpts = membershipIssuers.filter((issuer) => issuer.is_active && isOfficialOptsIssuer(issuer));
  const selectedRiderOptsIds = officialOpts.filter((issuer) => riderRequirementIds.has(issuer.id)).map((issuer) => issuer.id);
  const selectedOwnerOptsIds = officialOpts.filter((issuer) => ownerRequirementIds.has(issuer.id)).map((issuer) => issuer.id);
  const sortedMembershipTypes = [...membershipTypes].sort((left, right) => {
    if (left.season_year !== right.season_year) {
      return right.season_year - left.season_year;
    }
    return left.name.localeCompare(right.name);
  });
  const sortedProducts = [...products].sort((left, right) => {
    if (left.category !== right.category) {
      return left.category.localeCompare(right.category);
    }
    return left.name.localeCompare(right.name);
  });

  useEffect(() => {
    setBillingForm(organizationBillingFormState(organization));
    setMembershipTypeForm(membershipTypeFormState());
    setProductForm(productFormState());
    setBackNumberPolicy(organizationBackNumberMode(organization));
    setHealthPolicyForm(healthPolicyFormState(healthPolicy));
  }, [healthPolicy, organization]);

  function handleBillingFieldChange(field: keyof OrganizationBillingFormState, value: string) {
    setBillingForm((current) => {
      let next = { ...current, [field]: value };

      if (field === "country") {
        next.country = value.toUpperCase();

        if (next.country === "CA" && !canadianProvinceOptions.some((province) => province.value === next.state)) {
          next.state = "QC";
        }

        next = applyTaxPresetToBillingForm(next, taxPresetForLocation(next.country, next.state));
      }

      if (field === "state") {
        next.state = value.toUpperCase();
        next = applyTaxPresetToBillingForm(next, taxPresetForLocation(next.country, next.state));
      }

      return next;
    });
  }

  function handleTaxPresetChange(presetId: string) {
    const preset = taxPresetById(presetId);
    setBillingForm((current) => applyTaxPresetToBillingForm({ ...current, taxPresetId: preset.id }, preset, true));
  }

  function handleMembershipTypeFieldChange(field: keyof MembershipTypeFormState, value: string | boolean) {
    setMembershipTypeForm((current) => {
      const next = { ...current, [field]: value };

      if (field === "seasonYear") {
        const seasonYear = Number(value) || currentSeasonYear();
        next.validFrom = seasonStartDate(seasonYear);
        next.validUntil = seasonEndDate(seasonYear);
      }

      return next;
    });
  }

  async function handleMembershipTypeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!organization || !membershipTypeForm.name.trim()) {
      return;
    }

    const seasonYear = Number(membershipTypeForm.seasonYear) || currentSeasonYear();
    const payload = {
      name: membershipTypeForm.name,
      code: membershipTypeForm.code,
      description: membershipTypeForm.description,
      season_year: seasonYear,
      price: numericValue(membershipTypeForm.price) ?? 0,
      tax_applicable: membershipTypeForm.taxApplicable,
      valid_from: membershipTypeForm.validFrom || seasonStartDate(seasonYear),
      valid_until: membershipTypeForm.validUntil || seasonEndDate(seasonYear),
      is_active: membershipTypeForm.isActive,
      is_public: membershipTypeForm.isPublic,
    };

    setMembershipBusyId(membershipTypeForm.id || "new");

    try {
      if (membershipTypeForm.id) {
        await onUpdateOrganizationMembershipType(membershipTypeForm.id, payload);
      } else {
        await onCreateOrganizationMembershipType({
          ...payload,
          organization_id: organization.id,
        });
      }

      setMembershipTypeForm(membershipTypeFormState());
    } finally {
      setMembershipBusyId("");
    }
  }

  async function handleMembershipTypeActiveToggle(type: OrganizationMembershipType) {
    setMembershipBusyId(type.id);

    try {
      await onUpdateOrganizationMembershipType(type.id, {
        is_active: !type.is_active,
      });
    } finally {
      setMembershipBusyId("");
    }
  }

  function handleProductFieldChange(field: keyof ProductFormState, value: string | boolean) {
    setProductForm((current) => ({
      ...current,
      [field]: value,
    }));
  }

  async function handleProductSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!organization || !productForm.name.trim()) {
      return;
    }

    const payload = {
      name: productForm.name,
      code: productForm.code,
      description: productForm.description,
      category: productForm.category,
      default_price: numericValue(productForm.defaultPrice) ?? 0,
      tax_applicable: productForm.taxApplicable,
      is_active: productForm.isActive,
    };

    setProductBusyId(productForm.id || "new");

    try {
      if (productForm.id) {
        await onUpdateOrganizationProduct(productForm.id, payload);
      } else {
        await onCreateOrganizationProduct({
          ...payload,
          organization_id: organization.id,
        });
      }

      setProductForm(productFormState());
    } finally {
      setProductBusyId("");
    }
  }

  async function handleProductActiveToggle(product: OrganizationProduct) {
    setProductBusyId(product.id);

    try {
      await onUpdateOrganizationProduct(product.id, {
        is_active: !product.is_active,
      });
    } finally {
      setProductBusyId("");
    }
  }

  async function handleRequirementToggle(externalCredentialIssuer: ExternalCredentialIssuer, contactType: "rider" | "owner", isRequired: boolean) {
    if (!organization) {
      return;
    }

    setBusyRequirementId(`${externalCredentialIssuer.id}:${contactType}`);
    setMembershipRequirementError("");

    try {
      await onSetExternalMembershipRequirement({
        organization_id: organization.id,
        external_credential_issuer_id: externalCredentialIssuer.id,
        contact_type: contactType,
        requirement_group_code: externalCredentialIssuer.issuer_type === "provincial_territorial_sport_organization" ? "opts" : null,
        match_rule: externalCredentialIssuer.issuer_type === "provincial_territorial_sport_organization" ? "at_least_one" : "all",
        is_required: isRequired,
      });
    } catch (error) {
      setMembershipRequirementError(errorMessage(error));
    } finally {
      setBusyRequirementId("");
    }
  }

  async function toggleOpts(contactType: "rider" | "owner", enabled: boolean) {
    if (!organization) return;
    const selectedOptsIds = contactType === "rider" ? selectedRiderOptsIds : selectedOwnerOptsIds;
    setBusyRequirementId(`opts:${contactType}`);
    setMembershipRequirementError("");
    try {
      await onSetExternalMembershipRequirement({
        organization_id: organization.id,
        external_credential_issuer_ids: enabled ? officialOpts.map((issuer) => issuer.id) : selectedOptsIds,
        contact_type: contactType,
        requirement_group_code: "opts",
        match_rule: "at_least_one",
        is_required: enabled,
      });
    } catch (error) {
      setMembershipRequirementError(errorMessage(error));
    } finally {
      setBusyRequirementId("");
    }
  }

  async function handleHealthSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!organization || !healthPolicyForm.effectiveFrom) {
      return;
    }

    setHealthBusy(true);

    try {
      await onUpdateOrganizationHealthSettings(organization.id, {
        back_number_policy: backNumberPolicy,
      });
      await onSetOrganizationHealthPolicy({
        organization_id: organization.id,
        effective_from: healthPolicyForm.effectiveFrom,
        policy: {
          coggins_required: healthPolicyForm.cogginsRequired,
          coggins_validity_rule: healthPolicyForm.cogginsValidityRule,
          coggins_validity_months: boundedHealthMonths(healthPolicyForm.cogginsValidityMonths, 12),
          influenza_required: healthPolicyForm.influenzaRequired,
          rhino_required: healthPolicyForm.rhinoRequired,
          combo_vaccine_accepted: healthPolicyForm.comboVaccineAccepted,
          vaccine_validity_months: boundedHealthMonths(healthPolicyForm.vaccineValidityMonths, 6),
          identity_validation_requirement: healthPolicyForm.identityValidationRequirement,
          association_review_required: healthPolicyForm.associationReviewRequired,
          enforcement_mode: healthPolicyForm.enforcementMode,
          notes: healthPolicyForm.notes,
        },
      });
    } finally {
      setHealthBusy(false);
    }
  }

  async function handleBillingSettingsSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!organization || !billingForm.name.trim()) {
      return;
    }

    setBillingBusy(true);

    try {
      await onUpdateOrganizationHealthSettings(organization.id, {
        name: billingForm.name,
        short_name: billingForm.shortName,
        primary_contact_name: billingForm.primaryContactName,
        primary_contact_email: billingForm.primaryContactEmail,
        primary_contact_phone: billingForm.primaryContactPhone,
        billing_name: billingForm.billingName,
        billing_email: billingForm.billingEmail,
        billing_phone: billingForm.billingPhone,
        address: billingForm.address,
        address_line2: billingForm.addressLine2,
        city: billingForm.city,
        state: billingForm.state,
        zip_code: billingForm.zipCode,
        country: billingForm.country,
        currency: billingForm.currency,
        tax_rate: taxRateNumber(billingForm.taxRate),
        tax_name: billingForm.taxName,
        tax_number: billingForm.taxNumber,
        secondary_tax_name: billingForm.secondaryTaxName,
        secondary_tax_number: billingForm.secondaryTaxNumber,
      });
    } finally {
      setBillingBusy(false);
    }
  }

  return (
    <AssociationSettingsLayout key={organization?.id ?? 'none'} locale={locale}>
      <ViewIntro
        eyebrow={uiText(locale, "Paramètres", "Settings")}
        title={organization?.name ?? uiText(locale, "Gérer l’association", "Manage association")}
        description={uiText(locale, "L’équipe, les adhésions et les règles de votre association, au même endroit.", "Your association’s team, memberships and rules in one place.")}
      />

      {context && organization ? <SettingsSection id="team"><AssociationTeamSettings key={organization.id} organizationId={organization.id} locale={locale} currentProfileId={context.profile.id} canAdminister={context.isPlatformAdmin || context.organizationMembers.some(member => member.organization_id === organization.id && member.user_id === context.profile.id && member.role === 'admin')} onRefresh={onRefresh} /></SettingsSection> : null}

      {context && organization ? <SettingsSection id="disciplines"><DisciplineRequirementsSettings context={context} organization={organization} onRefresh={onRefresh} /></SettingsSection> : null}
      {context && organization ? <SettingsSection id="house-ineligibility"><HouseIneligibilitySettings organizationId={organization.id} contacts={context.contacts} locale={locale}/></SettingsSection> : null}

      <SettingsSection
        id="profile"
        description={context?.profile ? `${context.profile.first_name ?? ""} ${context.profile.last_name ?? ""}`.trim() || uiText(locale, "Utilisateur connecté", "Signed-in user") : uiText(locale, "Chargement", "Loading")}
      >
        <dl className="detail-list">
          <div>
            <dt>{uiText(locale, "Type de profil personnel", "Personal profile type")}</dt>
            <dd>{context?.profile.type_user ?? uiText(locale, "Non défini", "Unset")}</dd>
          </div>
          <div>
            <dt>{uiText(locale, "ID du profil", "Profile ID")}</dt>
            <dd>{context?.profile.id ?? uiText(locale, "En attente", "Pending")}</dd>
          </div>
        </dl>
      </SettingsSection>

      <SettingsSection
        id="products"
        description={uiText(locale, "Catalogue utilisé pour les ventes manuelles et, au besoin, les extras de réservation.", "Catalog used for manual sales and, when needed, reservation extras.")}
      >
        <div className="requirement-list">
          {sortedProducts.map((product) => (
            <div className="membership-type-row" key={product.id}>
              <span className="membership-type-main">
                <strong>{product.code ? `${product.code} · ${product.name}` : product.name}</strong>
                {`${productCategoryLabel(product.category, locale)} · ${formatCurrency(product.default_price, organization?.currency ?? "CAD")}`}
              </span>
              <div className="membership-type-actions">
                <small>{product.is_active ? uiText(locale, "Actif", "Active") : uiText(locale, "Inactif", "Inactive")}</small>
                <div className="row-actions">
                  <button className="secondary-button" disabled={!organization || Boolean(productBusyId)} type="button" onClick={() => setProductForm(productFormState(product))}>
                    {uiText(locale, "Modifier", "Edit")}
                  </button>
                  <button className="secondary-button" disabled={!organization || Boolean(productBusyId)} type="button" onClick={() => void handleProductActiveToggle(product)}>
                    {product.is_active ? uiText(locale, "Désactiver", "Deactivate") : uiText(locale, "Activer", "Activate")}
                  </button>
                </div>
              </div>
            </div>
          ))}
          {!sortedProducts.length ? <EmptyState label={uiText(locale, "Aucun produit configuré.", "No product configured.")} /> : null}
        </div>
        <form className="stack" onSubmit={handleProductSubmit}>
          <div className="form-grid">
            <label>
              {uiText(locale, "Nom du produit", "Product name")}
              <input disabled={!organization || Boolean(productBusyId)} value={productForm.name} onChange={(event) => handleProductFieldChange("name", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Code / SKU", "Code / SKU")}
              <input disabled={!organization || Boolean(productBusyId)} value={productForm.code} onChange={(event) => handleProductFieldChange("code", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Catégorie", "Category")}
              <select disabled={!organization || Boolean(productBusyId)} value={productForm.category} onChange={(event) => handleProductFieldChange("category", event.target.value as ProductCategory)}>
                {productCategoryOptions.map((category) => (
                  <option key={category} value={category}>
                    {productCategoryLabel(category, locale)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Prix par défaut", "Default price")}
              <input disabled={!organization || Boolean(productBusyId)} min="0" step="0.01" type="number" value={productForm.defaultPrice} onChange={(event) => handleProductFieldChange("defaultPrice", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Description", "Description")}
              <input disabled={!organization || Boolean(productBusyId)} value={productForm.description} onChange={(event) => handleProductFieldChange("description", event.target.value)} />
            </label>
          </div>
          <label className="requirement-row">
            <input checked={productForm.taxApplicable} disabled={!organization || Boolean(productBusyId)} type="checkbox" onChange={(event) => handleProductFieldChange("taxApplicable", event.target.checked)} />
            <span>
              <strong>{uiText(locale, "Taxes applicables (prix avant taxes)", "Apply taxes (price before tax)")}</strong>
              {uiText(locale, "Appliquer les taxes lorsque ce produit est vendu.", "Apply taxes when this product is sold.")}
            </span>
          </label>
          <label className="requirement-row">
            <input checked={productForm.isActive} disabled={!organization || Boolean(productBusyId)} type="checkbox" onChange={(event) => handleProductFieldChange("isActive", event.target.checked)} />
            <span>
              <strong>{uiText(locale, "Disponible à la vente", "Available for sale")}</strong>
              {uiText(locale, "Un produit inactif reste au catalogue mais n'est plus offert.", "An inactive product stays in the catalog but is no longer offered.")}
            </span>
          </label>
          <div className="row-actions">
            <button className="primary-button" disabled={!organization || Boolean(productBusyId) || !productForm.name.trim()} type="submit">
              {productBusyId
                ? uiText(locale, "Enregistrement...", "Saving...")
                : productForm.id
                  ? uiText(locale, "Enregistrer le produit", "Save product")
                  : uiText(locale, "Créer le produit", "Create product")}
            </button>
            {productForm.id ? (
              <button className="secondary-button" disabled={Boolean(productBusyId)} type="button" onClick={() => setProductForm(productFormState())}>
                {uiText(locale, "Annuler", "Cancel")}
              </button>
            ) : null}
          </div>
        </form>
      </SettingsSection>

      <SettingsSection
        id="memberships"
        description={uiText(locale, "Types de cartes vendues directement par cette association, par saison.", "Membership cards sold directly by this association, by season.")}
      >
        <div className="requirement-list">
          {sortedMembershipTypes.map((type) => (
            <div className="membership-type-row" key={type.id}>
              <span className="membership-type-main">
                <strong>{type.code ? `${type.code} · ${type.name}` : type.name}</strong>
                {`${type.season_year} · ${formatCurrency(type.price, organization?.currency ?? "CAD")} · ${formatDate(type.valid_from)} - ${formatDate(type.valid_until)}`}
              </span>
              <div className="membership-type-actions">
                <small>{type.is_active ? uiText(locale, "Active", "Active") : uiText(locale, "Inactive", "Inactive")} · {type.is_public !== false ? uiText(locale, "Catalogue public", "Public catalog") : uiText(locale, "Attribution interne", "Internal assignment")}</small>
                <div className="row-actions">
                  <button
                    className="secondary-button"
                    disabled={!organization || Boolean(membershipBusyId)}
                    type="button"
                    onClick={() => setMembershipTypeForm(membershipTypeFormState(type))}
                  >
                    {uiText(locale, "Modifier", "Edit")}
                  </button>
                  <button
                    className="secondary-button"
                    disabled={!organization || Boolean(membershipBusyId)}
                    type="button"
                    onClick={() => void handleMembershipTypeActiveToggle(type)}
                  >
                    {type.is_active ? uiText(locale, "Désactiver", "Deactivate") : uiText(locale, "Activer", "Activate")}
                  </button>
                </div>
              </div>
            </div>
          ))}
          {!sortedMembershipTypes.length ? <EmptyState label={uiText(locale, "Aucun type de carte configuré.", "No membership type configured.")} /> : null}
        </div>
        <form className="stack" onSubmit={handleMembershipTypeSubmit}>
          <div className="form-grid">
            <label>
              {uiText(locale, "Nom de la carte", "Membership name")}
              <input disabled={!organization || Boolean(membershipBusyId)} value={membershipTypeForm.name} onChange={(event) => handleMembershipTypeFieldChange("name", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Code interne", "Internal code")}
              <input disabled={!organization || Boolean(membershipBusyId)} value={membershipTypeForm.code} onChange={(event) => handleMembershipTypeFieldChange("code", event.target.value)} />
              <span className="input-help">{uiText(locale, "Ex. AQR-REG ou JEUNESSE. Le code sert au filtrage et aux imports.", "Example: AQR-REG or YOUTH. The code is used for filtering and imports.")}</span>
            </label>
            <label>
              {uiText(locale, "Saison", "Season")}
              <input disabled={!organization || Boolean(membershipBusyId)} min="2020" type="number" value={membershipTypeForm.seasonYear} onChange={(event) => handleMembershipTypeFieldChange("seasonYear", event.target.value)} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Prix", "Price")}
              <input disabled={!organization || Boolean(membershipBusyId)} min="0" step="0.01" type="number" value={membershipTypeForm.price} onChange={(event) => handleMembershipTypeFieldChange("price", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Début de validité", "Valid from")}
              <input disabled={!organization || Boolean(membershipBusyId)} type="date" value={membershipTypeForm.validFrom} onChange={(event) => handleMembershipTypeFieldChange("validFrom", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Fin de validité", "Valid until")}
              <input disabled={!organization || Boolean(membershipBusyId)} type="date" value={membershipTypeForm.validUntil} onChange={(event) => handleMembershipTypeFieldChange("validUntil", event.target.value)} />
            </label>
          </div>
          <label>
            {uiText(locale, "Description", "Description")}
            <textarea disabled={!organization || Boolean(membershipBusyId)} rows={3} value={membershipTypeForm.description} onChange={(event) => handleMembershipTypeFieldChange("description", event.target.value)} />
          </label>
          <label className="requirement-row">
            <input checked={membershipTypeForm.taxApplicable} disabled={!organization || Boolean(membershipBusyId)} type="checkbox" onChange={(event) => handleMembershipTypeFieldChange("taxApplicable", event.target.checked)} />
            <span>
              <strong>{uiText(locale, "Taxes applicables (prix avant taxes)", "Apply taxes (price before tax)")}</strong>
              {uiText(locale, "Appliquer les taxes de l'association lorsque cette carte sera facturée.", "Apply the association taxes when this membership is invoiced.")}
            </span>
          </label>
          <label className="requirement-row">
            <input checked={membershipTypeForm.isActive} disabled={!organization || Boolean(membershipBusyId)} type="checkbox" onChange={(event) => handleMembershipTypeFieldChange("isActive", event.target.checked)} />
            <span>
              <strong>{uiText(locale, "Type de carte actif", "Active membership type")}</strong>
              {uiText(locale, "Une carte inactive reste dans l'historique mais ne sera pas offerte pour les nouvelles ventes.", "An inactive membership stays in history but will not be offered for new sales.")}
            </span>
          </label>
          <label className="requirement-row">
            <input checked={membershipTypeForm.isPublic} disabled={!organization || Boolean(membershipBusyId)} type="checkbox" onChange={(event) => handleMembershipTypeFieldChange("isPublic", event.target.checked)} />
            <span><strong>{uiText(locale, "Visible dans le catalogue public", "Visible in the public catalog")}</strong>{uiText(locale, "Décochez pour une carte attribuée seulement par le secrétariat, par exemple une carte gratuite pour le CA. Les cartes déjà attribuées restent visibles à leur titulaire.", "Uncheck for staff-only assignment, such as a complimentary board membership. Assigned cards remain visible to their holders.")}</span>
          </label>
          <div className="row-actions">
            <button className="primary-button" disabled={!organization || Boolean(membershipBusyId) || !membershipTypeForm.name.trim()} type="submit">
              {membershipBusyId
                ? uiText(locale, "Enregistrement...", "Saving...")
                : membershipTypeForm.id
                  ? uiText(locale, "Enregistrer la carte", "Save membership")
                  : uiText(locale, "Créer la carte", "Create membership")}
            </button>
            {membershipTypeForm.id ? (
              <button className="secondary-button" disabled={Boolean(membershipBusyId)} type="button" onClick={() => setMembershipTypeForm(membershipTypeFormState())}>
                {uiText(locale, "Annuler", "Cancel")}
              </button>
            ) : null}
          </div>
        </form>
      </SettingsSection>

      <SettingsSection id="membership-billing">
        <MembershipBillingSetup organization={organization} types={membershipTypes} locale={locale}/>
      </SettingsSection>
      <SettingsSection id="membership-import">
        {organization && context ? <MembershipImportSettings key={organization.id} organizationId={organization.id} types={membershipTypes} contacts={context.contacts ?? []} locale={locale} onRefresh={onRefresh} /> : null}
      </SettingsSection>

      <SettingsSection
        id="identity"
      >
        {organization && context ? <AssociationLogoSettings key={organization.id} organization={organization} locale={locale} canAdminister={context.isPlatformAdmin || context.organizationMembers.some(member => member.organization_id === organization.id && member.user_id === context.profile.id && member.role === 'admin')} onRefresh={onRefresh} /> : null}
        <form className="stack" onSubmit={handleBillingSettingsSubmit}>
          <h3 className="settings-form-heading">{uiText(locale, "Identité de l’association", "Association identity")}</h3>
          <div className="form-grid">
            <label>
              {uiText(locale, "Nom de l'association", "Association name")}
              <input disabled={!organization || billingBusy} value={billingForm.name} onChange={(event) => handleBillingFieldChange("name", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Abréviation", "Short name")}
              <input disabled={!organization || billingBusy} value={billingForm.shortName} onChange={(event) => handleBillingFieldChange("shortName", event.target.value)} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Contact principal", "Primary contact")}
              <input disabled={!organization || billingBusy} value={billingForm.primaryContactName} onChange={(event) => handleBillingFieldChange("primaryContactName", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Courriel principal", "Primary email")}
              <input disabled={!organization || billingBusy} type="email" value={billingForm.primaryContactEmail} onChange={(event) => handleBillingFieldChange("primaryContactEmail", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Téléphone principal", "Primary phone")}
              <input disabled={!organization || billingBusy} value={billingForm.primaryContactPhone} onChange={(event) => handleBillingFieldChange("primaryContactPhone", event.target.value)} />
            </label>
          </div>
          <h3 className="settings-form-heading">{uiText(locale, "Coordonnées de facturation", "Billing contact details")}</h3>
          <div className="form-grid">
            <label>
              {uiText(locale, "Nom légal sur facture", "Legal billing name")}
              <input disabled={!organization || billingBusy} value={billingForm.billingName} onChange={(event) => handleBillingFieldChange("billingName", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Courriel de facturation", "Billing email")}
              <input disabled={!organization || billingBusy} type="email" value={billingForm.billingEmail} onChange={(event) => handleBillingFieldChange("billingEmail", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Téléphone de facturation", "Billing phone")}
              <input disabled={!organization || billingBusy} value={billingForm.billingPhone} onChange={(event) => handleBillingFieldChange("billingPhone", event.target.value)} />
            </label>
          </div>
          <h3 className="settings-form-heading">{uiText(locale, "Adresse de l’association", "Association address")}</h3>
          <div className="form-grid">
            <label>
              {uiText(locale, "Adresse", "Address")}
              <input disabled={!organization || billingBusy} value={billingForm.address} onChange={(event) => handleBillingFieldChange("address", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Appartement, bureau ou suite", "Apartment, office or suite")}
              <input disabled={!organization || billingBusy} value={billingForm.addressLine2} onChange={(event) => handleBillingFieldChange("addressLine2", event.target.value)} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Ville", "City")}
              <input disabled={!organization || billingBusy} value={billingForm.city} onChange={(event) => handleBillingFieldChange("city", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Pays", "Country")}
              <select disabled={!organization || billingBusy} value={billingForm.country} onChange={(event) => handleBillingFieldChange("country", event.target.value)}>
                {countryOptions.map((country) => (
                  <option key={country.value} value={country.value}>
                    {country.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {isCanadaBillingAddress ? uiText(locale, "Province", "Province") : uiText(locale, "État / région", "State / region")}
              {isCanadaBillingAddress ? (
                <select disabled={!organization || billingBusy} value={billingForm.state} onChange={(event) => handleBillingFieldChange("state", event.target.value)}>
                  {canadianProvinceOptions.map((province) => (
                    <option key={province.value} value={province.value}>
                      {province.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input disabled={!organization || billingBusy} value={billingForm.state} onChange={(event) => handleBillingFieldChange("state", event.target.value)} />
              )}
            </label>
            <label>
              {uiText(locale, "Code postal", "Postal code")}
              <input disabled={!organization || billingBusy} value={billingForm.zipCode} onChange={(event) => handleBillingFieldChange("zipCode", event.target.value)} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Devise", "Currency")}
              <select disabled={!organization || billingBusy} value={billingForm.currency} onChange={(event) => handleBillingFieldChange("currency", event.target.value)}>
                {currencyOptions.map((currency) => (
                  <option key={currency.value} value={currency.value}>
                    {currency.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {uiText(locale, "Taxe de vente", "Sales tax")}
              <select disabled={!organization || billingBusy} value={selectedTaxPresetId} onChange={(event) => handleTaxPresetChange(event.target.value)}>
                {availableTaxPresets.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
              </select>
              <span className="input-help">{uiText(locale, "Le taux reste modifiable pour les exemptions, exceptions ou taxes locales.", "The rate remains editable for exemptions, exceptions or local taxes.")}</span>
            </label>
            <label>
              {uiText(locale, "Taux de taxe effectif (%)", "Effective tax rate (%)")}
              <input disabled={!organization || billingBusy} min="0" step="0.001" type="number" value={billingForm.taxRate} onChange={(event) => handleBillingFieldChange("taxRate", event.target.value)} />
            </label>
          </div>
          <div className="form-grid">
            <label>
              {uiText(locale, "Libellé de taxe principale", "Primary tax label")}
              <input disabled={!organization || billingBusy} value={billingForm.taxName} onChange={(event) => handleBillingFieldChange("taxName", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "No de taxe principale", "Primary tax number")}
              <input disabled={!organization || billingBusy} value={billingForm.taxNumber} onChange={(event) => handleBillingFieldChange("taxNumber", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "Libellé de taxe secondaire", "Secondary tax label")}
              <input disabled={!organization || billingBusy} placeholder="TVQ, PST, RST..." value={billingForm.secondaryTaxName} onChange={(event) => handleBillingFieldChange("secondaryTaxName", event.target.value)} />
            </label>
            <label>
              {uiText(locale, "No de taxe secondaire", "Secondary tax number")}
              <input disabled={!organization || billingBusy} value={billingForm.secondaryTaxNumber} onChange={(event) => handleBillingFieldChange("secondaryTaxNumber", event.target.value)} />
            </label>
          </div>
          <button className="primary-button" disabled={!organization || billingBusy || !billingForm.name.trim()} type="submit">
            {billingBusy ? uiText(locale, "Enregistrement...", "Saving...") : uiText(locale, "Enregistrer les infos de facturation", "Save billing information")}
          </button>
        </form>
      </SettingsSection>

      <SettingsSection
        id="credentials"
        description={uiText(locale, "Cartes obligatoires pour le cavalier et le propriétaire du cheval lors d’une inscription.", "Memberships required from the rider and horse owner when entering.")}
      >
        <div className="requirement-list">
          {membershipRequirementError ? <p role="alert">{membershipRequirementError}</p> : null}
          <ExternalMembershipGroups
            items={membershipIssuers}
            getIssuer={(issuer) => issuer}
            locale={locale}
            optsDetails={officialOpts.length ? <>
              <label className="check-row">
                <input type="checkbox" checked={selectedRiderOptsIds.length > 0} disabled={!organization || Boolean(busyRequirementId)} onChange={(event) => void toggleOpts("rider", event.target.checked)} />
                <span>{uiText(locale, "Exiger au moins une adhésion OPTS par cavalier", "Require at least one PTSO membership per rider")}</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={selectedOwnerOptsIds.length > 0} disabled={!organization || Boolean(busyRequirementId)} onChange={(event) => void toggleOpts("owner", event.target.checked)} />
                <span>{uiText(locale, "Exiger au moins une adhésion OPTS par propriétaire", "Require at least one PTSO membership per horse owner")}</span>
              </label>
              <span className="input-help">{uiText(locale, "Une seule adhésion valide parmi les OPTS cochées suffit pour chaque rôle. Une personne peut en déclarer plusieurs.", "One valid membership from any checked PTSO is enough for each role. A person may record more than one.")}</span>
            </> : null}
            renderItem={(externalCredentialIssuer) => {
              const roleRequirements = [
                { contactType: "rider" as const, label: uiText(locale, "Cavalier", "Rider"), checked: riderRequirementIds.has(externalCredentialIssuer.id) },
                { contactType: "owner" as const, label: uiText(locale, "Propriétaire du cheval", "Horse owner"), checked: ownerRequirementIds.has(externalCredentialIssuer.id) },
              ];
              return <div className="stack">{roleRequirements.map(({ contactType, label, checked }) => (
                <label className="requirement-row" key={`${externalCredentialIssuer.id}:${contactType}`}>
                  <input
                    checked={checked}
                    disabled={!organization || Boolean(busyRequirementId)}
                    type="checkbox"
                    onChange={(event) => void handleRequirementToggle(externalCredentialIssuer, contactType, event.target.checked)}
                  />
                  <span>
                    <strong>{externalCredentialIssuer.code} · {label}</strong>
                    {externalCredentialIssuer.name}
                  </span>
                  <small>
                    {externalCredentialIssuer.issuer_type === "provincial_territorial_sport_organization"
                      ? uiText(locale, `OPTS${externalCredentialIssuer.subdivision_code ? ` · ${externalCredentialIssuer.subdivision_code}` : ""}`, `PTSO${externalCredentialIssuer.subdivision_code ? ` · ${externalCredentialIssuer.subdivision_code}` : ""}`)
                      : uiText(locale, "Validation manuelle ou par source liée", "Manual or linked-source validation")}
                  </small>
                </label>
              ))}</div>;
            }}
          />
          {!membershipIssuers.length ? <EmptyState label={uiText(locale, "Aucun émetteur externe configuré.", "No external credential issuer configured.")} /> : null}
        </div>
      </SettingsSection>

      <SettingsSection
        id="health"
        description={uiText(locale, "Règles utilisées pour les dossards, les inscriptions et les réservations de stalls.", "Rules used for back numbers, entries and stall reservations.")}
      >
        <form className="stack" onSubmit={handleHealthSettingsSubmit}>
          <label>
            {uiText(locale, "Politique de dossard de l'association", "Association back number policy")}
            <select disabled={!organization || healthBusy} value={backNumberPolicy} onChange={(event) => setBackNumberPolicy(event.target.value as OrganizationBackNumber["assignment_mode"])}>
              <option value="horse">{uiText(locale, "Par cheval", "By horse")}</option>
              <option value="rider">{uiText(locale, "Par cavalier", "By rider")}</option>
              <option value="horse_rider_team">{uiText(locale, "Par équipe cheval+cavalier", "By horse+rider team")}</option>
            </select>
            <span className="input-help">{uiText(locale, "Les utilisateurs ne choisissent pas ce mode: l'app applique automatiquement la politique de l'association active.", "Users do not choose this mode: the app automatically applies the active association policy.")}</span>
          </label>
          <div className="inline-form-header">
            <strong>{uiText(locale, "Politique de santé de l’association", "Association health policy")}</strong>
            <span>{uiText(locale, "Cette politique s’applique à l’association complète, indépendamment de la discipline ou du répertoire du cheval.", "This policy applies to the entire association, independently of the horse's discipline or directory.")}</span>
          </div>
          <label>
            {uiText(locale, "Date d’effet", "Effective date")}
            <input
              disabled={!organization || healthBusy}
              type="date"
              value={healthPolicyForm.effectiveFrom}
              onChange={(event) => setHealthPolicyForm((current) => ({ ...current, effectiveFrom: event.target.value }))}
            />
            <span className="input-help">{uiText(locale, "Une nouvelle date conserve l’ancienne politique dans l’historique.", "A new date preserves the prior policy in history.")}</span>
          </label>
          <div className="form-grid">
            <label className="requirement-row">
              <input
                checked={healthPolicyForm.cogginsRequired}
                disabled={!organization || healthBusy}
                type="checkbox"
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, cogginsRequired: event.target.checked }))}
              />
              <span><strong>{uiText(locale, "Coggins / EIA requis", "Coggins / EIA required")}</strong></span>
            </label>
            <label>
              {uiText(locale, "Règle de validité du Coggins", "Coggins validity rule")}
              <select
                disabled={!organization || healthBusy || !healthPolicyForm.cogginsRequired}
                value={healthPolicyForm.cogginsValidityRule}
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, cogginsValidityRule: event.target.value as CogginsValidityRule }))}
              >
                <option value="rolling_months">{uiText(locale, "Durée en mois", "Rolling number of months")}</option>
                <option value="calendar_year">{uiText(locale, "Test de l’année du concours", "Test from the show calendar year")}</option>
              </select>
            </label>
            {healthPolicyForm.cogginsValidityRule === "rolling_months" ? (
              <label>
                {uiText(locale, "Validité du Coggins (mois)", "Coggins validity (months)")}
                <input
                  disabled={!organization || healthBusy || !healthPolicyForm.cogginsRequired}
                  min={1}
                  max={36}
                  type="number"
                  value={healthPolicyForm.cogginsValidityMonths}
                  onChange={(event) => setHealthPolicyForm((current) => ({ ...current, cogginsValidityMonths: event.target.value }))}
                />
              </label>
            ) : (
              <span className="input-help">
                {uiText(locale, "Le test doit avoir été effectué entre le 1er janvier et la date du concours.", "The test must have been performed between January 1 and the show date.")}
              </span>
            )}
            <label className="requirement-row">
              <input
                checked={healthPolicyForm.influenzaRequired}
                disabled={!organization || healthBusy}
                type="checkbox"
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, influenzaRequired: event.target.checked }))}
              />
              <span><strong>{uiText(locale, "Vaccin influenza requis", "Influenza vaccine required")}</strong></span>
            </label>
            <label className="requirement-row">
              <input
                checked={healthPolicyForm.rhinoRequired}
                disabled={!organization || healthBusy}
                type="checkbox"
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, rhinoRequired: event.target.checked }))}
              />
              <span><strong>{uiText(locale, "Vaccin rhino requis", "Rhino vaccine required")}</strong></span>
            </label>
            <label className="requirement-row">
              <input
                checked={healthPolicyForm.comboVaccineAccepted}
                disabled={!organization || healthBusy || (!healthPolicyForm.influenzaRequired && !healthPolicyForm.rhinoRequired)}
                type="checkbox"
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, comboVaccineAccepted: event.target.checked }))}
              />
              <span><strong>{uiText(locale, "Certificat combiné accepté", "Combined certificate accepted")}</strong></span>
            </label>
            <label>
              {uiText(locale, "Validité des vaccins (mois)", "Vaccine validity (months)")}
              <input
                disabled={!organization || healthBusy || (!healthPolicyForm.influenzaRequired && !healthPolicyForm.rhinoRequired)}
                min={1}
                max={36}
                type="number"
                value={healthPolicyForm.vaccineValidityMonths}
                onChange={(event) => setHealthPolicyForm((current) => ({ ...current, vaccineValidityMonths: event.target.value }))}
              />
            </label>
          </div>
          <label>
            {uiText(locale, "Identification minimale du document", "Minimum document identification")}
            <select
              disabled={!organization || healthBusy}
              value={healthPolicyForm.identityValidationRequirement}
              onChange={(event) => setHealthPolicyForm((current) => ({ ...current, identityValidationRequirement: event.target.value as HealthIdentityValidationRequirement }))}
            >
              <option value="none">{uiText(locale, "Aucune concordance exigée", "No identity match required")}</option>
              <option value="identified">{uiText(locale, "Cheval identifié — concordance possible", "Horse identified — possible match")}</option>
              <option value="verified">{uiText(locale, "Cheval vérifié — concordance confirmée", "Horse verified — confirmed match")}</option>
            </select>
          </label>
          <label className="requirement-row">
            <input
              checked={healthPolicyForm.associationReviewRequired}
              disabled={!organization || healthBusy}
              type="checkbox"
              onChange={(event) => setHealthPolicyForm((current) => ({ ...current, associationReviewRequired: event.target.checked }))}
            />
            <span>
              <strong>{uiText(locale, "Révision propre à l’association requise", "Association-specific review required")}</strong>
              {uiText(locale, "L’approbation de cette association ne modifiera pas le document global ni la décision d’une autre association.", "This association's approval will not alter the global document or another association's decision.")}
            </span>
          </label>
          <label>
            {uiText(locale, "Comportement si une exigence n’est pas satisfaite", "Behavior when a requirement is not satisfied")}
            <select
              disabled={!organization || healthBusy}
              value={healthPolicyForm.enforcementMode}
              onChange={(event) => setHealthPolicyForm((current) => ({ ...current, enforcementMode: event.target.value as HealthPolicyEnforcementMode }))}
            >
              <option value="warning">{uiText(locale, "Avertissement — permettre de continuer", "Warning — allow continuing")}</option>
              <option value="blocking">{uiText(locale, "Blocage — empêcher de continuer", "Blocking — prevent continuing")}</option>
            </select>
          </label>
          <label>
            {uiText(locale, "Notes affichées avec la politique", "Policy notes")}
            <textarea
              disabled={!organization || healthBusy}
              value={healthPolicyForm.notes}
              onChange={(event) => setHealthPolicyForm((current) => ({ ...current, notes: event.target.value }))}
            />
          </label>
          <button className="primary-button" disabled={!organization || healthBusy || !healthPolicyForm.effectiveFrom} type="submit">
            {healthBusy ? uiText(locale, "Enregistrement...", "Saving...") : uiText(locale, "Enregistrer les règles", "Save rules")}
          </button>
          {healthPolicies.length ? (
            <details className="health-document-summary">
              <summary>{uiText(locale, "Historique des politiques de santé", "Health policy history")} ({healthPolicies.length})</summary>
              <div className="stack compact-stack">
                {healthPolicies.map((policy) => (
                  <div key={policy.id}>
                    <strong>
                      {formatDate(policy.effective_from)}
                      {policy.effective_until ? ` — ${formatDate(policy.effective_until)}` : ` — ${uiText(locale, "en cours", "current")}`}
                    </strong>
                    <span className="muted-line">
                      {[
                        policy.coggins_required
                          ? policy.coggins_validity_rule === "calendar_year"
                            ? uiText(locale, "Coggins année du concours", "Coggins show year")
                            : `Coggins ${policy.coggins_validity_months}m`
                          : null,
                        policy.influenza_required ? uiText(locale, "Influenza", "Influenza") : null,
                        policy.rhino_required ? uiText(locale, "Rhino", "Rhino") : null,
                        policy.enforcement_mode === "blocking" ? uiText(locale, "bloquant", "blocking") : uiText(locale, "avertissement", "warning"),
                      ].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          ) : null}
        </form>
      </SettingsSection>
    </AssociationSettingsLayout>
  );
}

function productCategoryLabel(category: ProductCategory, locale: Locale = "fr") {
  switch (category) {
    case "stall_extra":
      return uiText(locale, "Extra de réservation", "Reservation extra");
    case "feed":
      return uiText(locale, "Foin / ripe", "Feed / bedding");
    case "merch":
      return uiText(locale, "Promo", "Merch");
    case "ticket":
      return uiText(locale, "Billet", "Ticket");
    case "meal":
      return uiText(locale, "Repas", "Meal");
    case "admin_fee":
      return uiText(locale, "Frais admin", "Admin fee");
    default:
      return uiText(locale, "Manuel", "Manual");
  }
}


export { SettingsView };
