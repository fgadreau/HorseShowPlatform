/** A section's class IDs are evaluated in display order, not by class name. */
export type DrawSection = {
  id: string;
  subtitle: string;
  classIds: string[];
};

export type SectionRun = {
  id: string;
  classIds: string[];
};

export type SectionAssignment = {
  sectionId: string | null;
  source: "manual" | "rule" | "unassigned";
};

/**
 * Assign physical runs, rather than individual class entries. Manual choices
 * override rules; otherwise the first matching section wins. An explicit null
 * is an unassigned manual choice, and must not silently fall back to a rule.
 */
export function assignDrawSections(
  sections: DrawSection[],
  runs: SectionRun[],
  overrides: Readonly<Record<string, string | null>> = {},
): Map<string, SectionAssignment> {
  const sectionIds = new Set<string>();
  for (const section of sections) {
    if (!section.id || sectionIds.has(section.id)) throw new Error("DRAW_SECTION_DUPLICATE_ID");
    sectionIds.add(section.id);
  }

  const assignments = new Map<string, SectionAssignment>();
  for (const run of runs) {
    if (assignments.has(run.id)) throw new Error("DRAW_SECTION_DUPLICATE_RUN");
    if (Object.prototype.hasOwnProperty.call(overrides, run.id)) {
      const sectionId = overrides[run.id];
      if (sectionId != null && !sectionIds.has(sectionId)) throw new Error("DRAW_SECTION_INVALID_OVERRIDE");
      assignments.set(run.id, { sectionId, source: sectionId == null ? "unassigned" : "manual" });
      continue;
    }
    const classIds = new Set(run.classIds);
    const match = sections.find((section) => section.classIds.some((classId) => classIds.has(classId)));
    assignments.set(run.id, match
      ? { sectionId: match.id, source: "rule" }
      : { sectionId: null, source: "unassigned" });
  }
  return assignments;
}

export type SectionSpacingConflict = {
  riderId: string;
  previousRunId: string;
  runId: string;
  gap: number;
};

/** Check the complete order, including gaps spanning two section boundaries. */
export function findSectionSpacingConflicts(
  runs: Array<{ id: string; riderId: string }>,
  minimumGap: number,
): SectionSpacingConflict[] {
  const lastByRider = new Map<string, { id: string; index: number }>();
  const conflicts: SectionSpacingConflict[] = [];
  runs.forEach((run, index) => {
    const previous = lastByRider.get(run.riderId);
    if (previous && index - previous.index < minimumGap) {
      conflicts.push({ riderId: run.riderId, previousRunId: previous.id, runId: run.id, gap: index - previous.index });
    }
    lastByRider.set(run.riderId, { id: run.id, index });
  });
  return conflicts;
}

/** Once a run begins, its section and earlier sections remain closed. */
export function startedDrawSections(
  orderedRuns: Array<{ id: string; sectionId: string }>,
  previouslyStarted: readonly string[],
  activeOrCompletedRunIds: readonly string[],
): Set<string> {
  const started = new Set(previouslyStarted);
  const progressed = new Set(activeOrCompletedRunIds);
  let lastStartedIndex = -1;
  orderedRuns.forEach((run, index) => {
    if (started.has(run.sectionId) || progressed.has(run.id)) lastStartedIndex = index;
  });
  orderedRuns.slice(0, lastStartedIndex + 1).forEach((run) => started.add(run.sectionId));
  return started;
}

/**
 * Plan positions for newly arrived runs without changing already published
 * draw numbers. A separate transactional persistence step is required.
 */
export function planLateSectionDraws(
  sections: readonly DrawSection[],
  existing: ReadonlyArray<{ id: string; sectionId: string; draw: number }>,
  additions: ReadonlyArray<{ id: string; sectionId: string; placement: "negative" | "end" }>,
): Array<{ id: string; sectionId: string; draw: number }> {
  const sectionIndex = new Map(sections.map((section, index) => [section.id, index]));
  const planned = existing.map((run) => ({ ...run })).sort((a, b) => a.draw - b.draw);
  const seenIds = new Set(planned.map((run) => run.id));
  if (seenIds.size !== planned.length || planned.some((run) => !sectionIndex.has(run.sectionId) || !Number.isFinite(run.draw) || run.draw <= 0 || Math.abs(run.draw * 100 - Math.round(run.draw * 100)) > 1e-7)) {
    throw new Error("DRAW_SECTION_INVALID_PUBLISHED_RUNS");
  }
  for (let i = 1; i < planned.length; i += 1) {
    if (planned[i - 1].draw >= planned[i].draw || sectionIndex.get(planned[i - 1].sectionId)! > sectionIndex.get(planned[i].sectionId)!) {
      throw new Error("DRAW_SECTION_INVALID_PUBLISHED_ORDER");
    }
  }
  for (const addition of additions) {
    const target = sectionIndex.get(addition.sectionId);
    if (target == null || seenIds.has(addition.id)) throw new Error("DRAW_SECTION_INVALID_ADDITION");
    let insertAt = planned.findIndex((run) => {
      const index = sectionIndex.get(run.sectionId)!;
      return addition.placement === "negative" ? index >= target : index > target;
    });
    if (insertAt < 0) insertAt = planned.length;
    const previous = insertAt ? Math.round(planned[insertAt - 1].draw * 100) : 0;
    const next = insertAt < planned.length ? Math.round(planned[insertAt].draw * 100) : previous + 200;
    if (next - previous < 2) throw new Error("DRAW_SECTION_NO_NUMBERING_SPACE");
    const draw = (insertAt === planned.length ? previous + 100 : addition.placement === "end" ? previous + 1 : next - 1) / 100;
    planned.splice(insertAt, 0, { id: addition.id, sectionId: addition.sectionId, draw });
    seenIds.add(addition.id);
  }
  return planned;
}
