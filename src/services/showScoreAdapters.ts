import type {
  Block,
  Contact,
  ClassRecord,
  Entry,
  Horse,
  Organization,
  Show,
  ShowDay,
} from "../types/domain";
import { assignDrawSections, findSectionSpacingConflicts, type DrawSection } from "./drawSections";

export type ShowScoreAssociation = {
  id: string;
  name: string;
  shortName: string;
  timezone: string;
  logoDataUrl: string | null;
  websiteUrl: string | null;
};

export type ShowScoreShowStatus = "draft" | "active" | "completed" | "archived";

export type ShowScoreShow = {
  id: string;
  associationId: string;
  name: string;
  venue: string;
  location: string;
  startDate: string;
  endDate: string;
  status: ShowScoreShowStatus;
};

export type ShowScoreDay = {
  id: string;
  associationId: string;
  showId: string;
  label: string;
  date: string;
  sortOrder: number;
};

export type ShowScoreClass = {
  id: string;
  associationId: string;
  showId: string;
  dayId: string;
  name: string;
  classCode: string;
  arena: string;
  pattern: string;
  customPattern: Record<string, unknown> | null;
  judgeName: string;
  sortOrder: number;
};

export type ShowScoreRun = {
  id: string;
  runId: string;
  blockRunId: string;
  entryId: string;
  entryIds: string[];
  classId: string;
  /** Clés historiques du contrat ShowScore; elles transportent maintenant des IDs de classes HSP. */
  divisionId: string;
  divisionIds: string[];
  horseId: string;
  riderContactId: string | null;
  ownerContactId: string;
  payerContactId: string;
  order: number;
  draw: number;
  backNumber: string;
  rider: string;
  horse: string;
  owner: string;
  classCodes: string[];
  divisionNames: string[];
  isLate: boolean;
  drawGroup: "late" | "regular";
  latePlacement: "negative" | "end" | null;
  sectionId?: string;
  sectionLabel?: string;
};

type EntryRunGroup = {
  id: string;
  entries: Entry[];
  created_at: string;
  horse_id: string;
  rider_contact_id: string | null;
  owner_contact_id: string;
  payer_contact_id: string;
  is_late: boolean;
  late_draw_placement: "negative" | "end";
};

export type ShowScoreContext = {
  associations: ShowScoreAssociation[];
  shows: ShowScoreShow[];
  days: ShowScoreDay[];
  blocks: ShowScoreClass[];
};

type RunRelations = {
  classes: ClassRecord[];
  horses: Horse[];
  contacts: Contact[];
};

export function getSectionRunCandidates(blockId: string, entries: Entry[], relations: RunRelations) {
  const ids = new Set(relations.classes.filter((item) => item.block_id === blockId).map((item) => item.id));
  const eligible = entries.filter((entry) => ids.has(entry.class_id) && drawEligibleEntryStatuses.has(entry.status));
  return groupEntriesForPhysicalRuns(eligible, true).map((group) => ({
    id: group.id,
    classIds: group.entries.map((entry) => entry.class_id),
    horse: relations.horses.find((horse) => horse.id === group.horse_id)?.name ?? "",
    rider: formatContactName(relations.contacts.find((contact) => contact.id === (group.rider_contact_id || group.owner_contact_id))),
  }));
}

type ShowScoreAdapterContext = {
  organizations: Organization[];
  shows: Show[];
  showDays: ShowDay[];
  blocks: Block[];
};

const drawEligibleEntryStatuses = new Set<Entry["status"]>(["active", "completed"]);
const minimumRiderDrawSpacing = 9;

export function toShowScoreAssociation(organization: Organization): ShowScoreAssociation {
  return {
    id: organization.id,
    name: organization.name,
    shortName: organization.short_name || organization.name,
    timezone: organization.timezone,
    logoDataUrl: organization.logo_url,
    websiteUrl: organization.website_url,
  };
}

export function toShowScoreShow(show: Show): ShowScoreShow {
  return {
    id: show.id,
    associationId: show.organization_id,
    name: show.name,
    venue: show.venue || "",
    location: show.location || formatLocation(show),
    startDate: show.start_date,
    endDate: show.end_date,
    status: toShowScoreStatus(show.status),
  };
}

export function toShowScoreDay(day: ShowDay): ShowScoreDay {
  return {
    id: day.id,
    associationId: day.organization_id,
    showId: day.show_id,
    label: day.day_name || formatDateLabel(day.day_date),
    date: day.day_date,
    sortOrder: day.sort_order || day.day_number || 1,
  };
}

export function toShowScoreClass(block: Block): ShowScoreClass {
  return {
    id: block.id,
    associationId: block.organization_id,
    showId: block.show_id,
    dayId: block.show_day_id || "",
    name: block.name,
    classCode: block.display_label || block.name,
    arena: block.arena || "",
    pattern: block.pattern || "",
    customPattern: block.custom_pattern,
    judgeName: block.judge_display_name || "",
    sortOrder: block.sort_order || 1,
  };
}

export function buildShowScoreContext(context: ShowScoreAdapterContext, organizationId?: string): ShowScoreContext {
  const organizationIds = new Set(
    organizationId ? [organizationId] : context.organizations.map((organization) => organization.id),
  );
  const showIds = new Set(
    context.shows
      .filter((show) => organizationIds.has(show.organization_id))
      .map((show) => show.id),
  );

  return {
    associations: context.organizations
      .filter((organization) => organizationIds.has(organization.id))
      .map(toShowScoreAssociation),
    shows: context.shows.filter((show) => showIds.has(show.id)).map(toShowScoreShow),
    days: context.showDays.filter((day) => showIds.has(day.show_id)).map(toShowScoreDay),
    blocks: context.blocks.filter((block) => showIds.has(block.show_id)).map(toShowScoreClass),
  };
}

export function buildShowScoreRunsForClass(
  classId: string,
  entries: Entry[],
  relations: RunRelations,
  sections?: { sections: DrawSection[]; overrides?: Record<string, string | null> },
): ShowScoreRun[] {
  const classesById = new Map(relations.classes.map((classRecord) => [classRecord.id, classRecord]));
  const blockClassIds = new Set(
    relations.classes
      .filter((classRecord) => classRecord.block_id === classId)
      .map((classRecord) => classRecord.id),
  );
  const eligibleEntries = entries.filter((entry) => blockClassIds.has(entry.class_id) && drawEligibleEntryStatuses.has(entry.status));
  const eligibleRunGroups = groupEntriesForPhysicalRuns(eligibleEntries, Boolean(sections?.sections.length));
  if (sections?.sections.length) {
    const assignments = assignDrawSections(sections.sections, eligibleRunGroups.map((group) => ({
      id: group.id,
      classIds: group.entries.map((entry) => entry.class_id),
    })), sections.overrides);
    if ([...assignments.values()].some((assignment) => !assignment.sectionId)) {
      throw new Error("Des équipes ne sont attribuées à aucune section.");
    }
    const ordered: EntryRunGroup[] = [];
    const sectionByRun = new Map<string, { id: string; label: string }>();
    sections.sections.forEach((section, sectionIndex) => {
      const members = eligibleRunGroups.filter((group) => assignments.get(group.id)?.sectionId === section.id);
      const first = stableShuffle(members.filter((group) => group.is_late && group.late_draw_placement !== "end"), `${classId}:${section.id}:late`);
      const last = members.filter((group) => group.is_late && group.late_draw_placement === "end")
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      const regular = buildSpacedDrawOrder(members.filter((group) => !group.is_late), `${classId}:${section.id}`, [...ordered, ...first]);
      for (const group of [...first, ...regular, ...last]) {
        ordered.push(group);
        sectionByRun.set(group.id, { id: section.id, label: `Section ${sectionIndex + 1}${section.subtitle.trim() ? ` — ${section.subtitle.trim()}` : ""}` });
      }
    });
    const conflicts = findSectionSpacingConflicts(ordered.map((group) => ({ id: group.id, riderId: drawRiderKey(group) })), minimumRiderDrawSpacing);
    if (conflicts.length) throw new Error("Ce tirage ne respecte pas l'espacement des passages d'un cavalier. Ajustez les sections.");
    return ordered.map((group, index) => {
      const run = toShowScoreRun(group, index + 1, classesById, relations);
      const section = sectionByRun.get(group.id);
      return run && section ? { ...run, sectionId: section.id, sectionLabel: section.label } : null;
    }).filter((run): run is ShowScoreRun & { sectionId: string; sectionLabel: string } => Boolean(run));
  }
  const negativeLateRunGroups = stableShuffle(
    eligibleRunGroups.filter((group) => group.is_late && group.late_draw_placement !== "end"),
    `${classId}:late`,
  );
  const endLateRunGroups = eligibleRunGroups
    .filter((group) => group.is_late && group.late_draw_placement === "end")
    .sort((left, right) => left.created_at.localeCompare(right.created_at) || left.id.localeCompare(right.id));
  const regularEntries = buildSpacedDrawOrder(
    eligibleRunGroups.filter((group) => !group.is_late),
    classId,
    negativeLateRunGroups,
  );
  const orderedRunGroups = [...negativeLateRunGroups, ...regularEntries, ...endLateRunGroups];
  const negativeLateRunCount = negativeLateRunGroups.length;

  return orderedRunGroups
    .map((group, index) => {
      const draw = index < negativeLateRunCount ? index - negativeLateRunCount : index - negativeLateRunCount + 1;
      return toShowScoreRun(group, draw, classesById, relations);
    })
    .filter((run): run is ShowScoreRun => Boolean(run));
}

function toShowScoreRun(
  group: EntryRunGroup,
  fallbackDraw: number,
  classesById: Map<string, ClassRecord>,
  relations: RunRelations,
): ShowScoreRun | null {
  const representativeEntry = group.entries[0];
  const classRecord = classesById.get(representativeEntry.class_id);
  const horse = relations.horses.find((candidate) => candidate.id === group.horse_id);
  const owner = relations.contacts.find((candidate) => candidate.id === group.owner_contact_id);
  const rider = group.rider_contact_id
    ? relations.contacts.find((candidate) => candidate.id === group.rider_contact_id)
    : owner;

  if (!representativeEntry || !classRecord || !horse || !owner) {
    return null;
  }

  const draw = fallbackDraw;
  const entryIds = group.entries.map((entry) => entry.id);
  const classIds = Array.from(new Set(group.entries.map((entry) => entry.class_id)));

  return {
    id: group.id,
    runId: group.id,
    blockRunId: group.id,
    entryId: representativeEntry.id,
    entryIds,
    classId: classRecord.block_id,
    divisionId: classRecord.id,
    divisionIds: classIds,
    horseId: horse.id,
    riderContactId: group.rider_contact_id,
    ownerContactId: owner.id,
    payerContactId: group.payer_contact_id,
    order: draw,
    draw,
    backNumber: representativeEntry.entry_number ? String(representativeEntry.entry_number) : "",
    rider: formatContactName(rider),
    horse: horse.name,
    owner: formatContactName(owner),
    classCodes: Array.from(
      new Set(
        group.entries
          .map((entry) => classesById.get(entry.class_id)?.code)
          .filter((code): code is string => Boolean(code)),
      ),
    ),
    divisionNames: group.entries
      .map((entry) => classesById.get(entry.class_id))
      .filter((entryClass): entryClass is ClassRecord => Boolean(entryClass))
      .map(classDisplayName),
    isLate: group.is_late,
    drawGroup: group.is_late ? "late" : "regular",
    latePlacement: group.is_late ? group.late_draw_placement : null,
  };
}

function toShowScoreStatus(status: Show["status"]): ShowScoreShowStatus {
  if (status === "open") {
    return "active";
  }

  if (status === "closed") {
    return "completed";
  }

  return status;
}

function formatContactName(contact: Contact | undefined) {
  if (!contact) {
    return "";
  }

  return [contact.first_name, contact.middle_name, contact.last_name].filter(Boolean).join(" ").trim();
}

function classDisplayName(classRecord: ClassRecord) {
  return [classRecord.code, classRecord.name].filter(Boolean).join(" - ");
}

function formatLocation(show: Show) {
  return [show.city, show.state, show.country].filter(Boolean).join(", ");
}

function formatDateLabel(date: string) {
  return date;
}

function groupEntriesForPhysicalRuns(entries: Entry[], byTeam = false): EntryRunGroup[] {
  const groupsByKey = new Map<string, Entry[]>();

  entries.forEach((entry) => {
    const key = byTeam ? [entry.horse_id, entry.rider_contact_id || entry.owner_contact_id].join(":") : physicalRunKey(entry);
    const groupEntries = groupsByKey.get(key) ?? [];
    groupEntries.push(entry);
    groupsByKey.set(key, groupEntries);
  });

  return Array.from(groupsByKey.values()).map((groupEntries) => {
    const sortedEntries = [...groupEntries].sort(compareEntriesForRunGroup);
    const representative = sortedEntries[0];

    return {
      id: representative.id,
      entries: sortedEntries,
      created_at: representative.created_at,
      horse_id: representative.horse_id,
      rider_contact_id: representative.rider_contact_id,
      owner_contact_id: representative.owner_contact_id,
      payer_contact_id: representative.payer_contact_id,
      // An additional late class for an existing team must not turn its
      // already scheduled physical run into a late run.
      is_late: byTeam ? sortedEntries.every((entry) => entry.is_late) : sortedEntries.some((entry) => entry.is_late),
      late_draw_placement: sortedEntries.some((entry) => entry.late_draw_placement === "end") ? "end" : "negative",
    };
  });
}

function physicalRunKey(entry: Entry) {
  return [
    entry.horse_id,
    entry.rider_contact_id || entry.owner_contact_id,
    entry.owner_contact_id,
  ].join(":");
}

function compareEntriesForRunGroup(first: Entry, second: Entry) {
  return first.created_at.localeCompare(second.created_at) || first.id.localeCompare(second.id);
}

function buildSpacedDrawOrder<T extends { id: string; created_at: string; rider_contact_id: string | null; owner_contact_id: string }>(
  entries: T[],
  classId: string,
  precedingEntries: T[] = [],
) {
  const remaining = stableShuffle(entries, `${classId}:regular`);
  const ordered: T[] = [];
  const lastPositionByRider = new Map<string, number>();

  precedingEntries.forEach((entry, index) => {
    lastPositionByRider.set(drawRiderKey(entry), index);
  });

  while (remaining.length) {
    const position = precedingEntries.length + ordered.length;
    const candidates = remaining.map((entry, index) => {
      const riderKey = drawRiderKey(entry);
      const lastPosition = lastPositionByRider.get(riderKey);
      const gap = lastPosition == null ? Number.POSITIVE_INFINITY : position - lastPosition;
      const sameRiderRemaining = remaining.filter((candidate) => drawRiderKey(candidate) === riderKey).length;

      return {
        entry,
        gap,
        index,
        randomWeight: stableNumber(`${classId}:${entry.id}:${position}`),
        sameRiderRemaining,
      };
    });
    const eligibleCandidates = candidates.filter((candidate) => candidate.gap >= minimumRiderDrawSpacing);
    const pool = eligibleCandidates.length ? eligibleCandidates : candidates;

    pool.sort((left, right) => {
      if (left.sameRiderRemaining !== right.sameRiderRemaining) {
        return right.sameRiderRemaining - left.sameRiderRemaining;
      }

      if (left.gap !== right.gap) {
        return right.gap - left.gap;
      }

      return left.randomWeight - right.randomWeight;
    });

    const selected = pool[0];
    remaining.splice(selected.index, 1);
    ordered.push(selected.entry);
    lastPositionByRider.set(drawRiderKey(selected.entry), position);
  }

  return ordered;
}

function stableShuffle<T extends { id: string; created_at: string }>(entries: T[], salt: string) {
  return [...entries].sort((left, right) => {
    const leftWeight = stableNumber(`${salt}:${left.id}`);
    const rightWeight = stableNumber(`${salt}:${right.id}`);

    if (leftWeight !== rightWeight) {
      return leftWeight - rightWeight;
    }

    return left.created_at.localeCompare(right.created_at);
  });
}

function stableNumber(value: string) {
  let hash = 2_166_136_261;

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }

  return hash >>> 0;
}

function drawRiderKey(entry: { rider_contact_id: string | null; owner_contact_id: string }) {
  return entry.rider_contact_id ?? entry.owner_contact_id;
}
