import type { ExternalCredentialIssuer } from "../types/domain";

export function isExternalMembershipIssuer(issuer: ExternalCredentialIssuer): boolean {
  return issuer.is_active && (
    issuer.code.toUpperCase() === "NRHA" ||
    isOfficialOptsIssuer(issuer)
  );
}

export function isOfficialOptsIssuer(issuer: ExternalCredentialIssuer): boolean {
  return issuer.issuer_type === "provincial_territorial_sport_organization" &&
    issuer.country_code === "CA" &&
    issuer.metadata?.equestrian_canada_partner === true;
}

export function riderOptsScopeGroup(scopeId: string) {
  return `rider-opts:${scopeId}`;
}

export function membershipRequirementGroupKey(group: string | null) {
  if (group?.startsWith("rider-opts:")) return "rider-opts";
  if (group?.startsWith("owner-opts:")) return "owner-opts";
  return group ?? "";
}
