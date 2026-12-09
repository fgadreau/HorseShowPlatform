import { Fragment, type ReactNode } from "react";
import type { Locale } from "../lib/i18n";
import type { ExternalCredentialIssuer } from "../types/domain";

export function ExternalMembershipGroups<T>({
  items,
  getIssuer,
  renderItem,
  locale,
  nrhaDetails,
  optsDetails,
  otherLabel,
}: {
  items: readonly T[];
  getIssuer: (item: T) => ExternalCredentialIssuer;
  renderItem: (item: T) => ReactNode;
  locale: Locale;
  nrhaDetails?: ReactNode;
  optsDetails?: ReactNode;
  otherLabel?: string;
}) {
  const groups = {
    nrha: { label: "NRHA", items: [] as T[] },
    opts: { label: locale === "fr" ? "OPTS" : "PTSOs", items: [] as T[] },
    other: { label: otherLabel ?? (locale === "fr" ? "Autres adhésions" : "Other memberships"), items: [] as T[] },
  };

  for (const item of items) {
    const issuer = getIssuer(item);
    if (issuer.code.toUpperCase() === "NRHA") {
      groups.nrha.items.push(item);
    } else if (issuer.issuer_type === "provincial_territorial_sport_organization") {
      groups.opts.items.push(item);
    } else {
      groups.other.items.push(item);
    }
  }

  return Object.entries(groups).map(([key, group]) => group.items.length > 0 ? (
    <fieldset className="nested-fieldset external-membership-group" key={key}>
      <legend>{group.label}</legend>
      <div className="external-membership-group-content">
        {key === "opts" ? optsDetails : null}
        {group.items.map((item) => <Fragment key={getIssuer(item).id}>{renderItem(item)}</Fragment>)}
        {key === "nrha" ? nrhaDetails : null}
      </div>
    </fieldset>
  ) : null);
}
