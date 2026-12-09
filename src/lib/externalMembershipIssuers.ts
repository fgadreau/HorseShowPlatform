import type { ExternalCredentialIssuer } from "../types/domain";

export function isExternalMembershipIssuer(issuer: ExternalCredentialIssuer): boolean {
  return issuer.is_active && (
    issuer.code.toUpperCase() === "NRHA" ||
    (issuer.issuer_type === "provincial_territorial_sport_organization" &&
      issuer.country_code === "CA" &&
      issuer.metadata?.equestrian_canada_partner === true)
  );
}
