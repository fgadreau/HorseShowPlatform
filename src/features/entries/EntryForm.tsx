import { billingRpc, type Json } from "../../services/billingFolio";
import { WarmupScheduleSignup } from "../warmups/WarmupScheduleSignup";
import { warmupError } from "../warmups/errors";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronLeft, ChevronRight, Plus, ShieldCheck } from "lucide-react";
import { ContactPicker, ModalDialog, SearchSelect } from "../../components/ui";
import { contactLabel, findById, formatCurrency, formatDate, horseLabel } from "../../lib/display";
import type { Locale } from "../../lib/i18n";
import { buildEntryShowReadiness } from "../../lib/readiness";
import { createContact, createEntry, createHorse, createUploadedHorseHealthDocument, verifyGvlCogginsDocument, verifyNrhaEligibility, verifyNrhaHorse } from "../../services/supabaseServices";
import type { Block, Contact, ContactExternalIdentifier, ContactRole, ClassRecord, Entry, ExternalCredentialIssuer, Horse, HorseExternalIdentifier, HorseHealthDocument, NrhaRiderRanking, Organization, OrganizationExternalCredentialRequirement, Show, ShowDay } from "../../types/domain";
import { classScheduleStartLabel, buildEntryDeadlineReadiness, buildEntryProgramLimitReadiness, compareScheduleClasses, eligibilityNotesFromRules, showDayLabel } from "../classes/classUtils";
import { uiText, entryNumberValue, InlineHealthMessage, ReadinessChecklist, birthYearFromDateValue } from "../dashboard/shared";
import { healthComplianceReasonSummary, healthComplianceStatusLabel, healthComplianceTone, useHorseHealthComplianceOverview } from "../health/HealthComplianceSummary";
import { HorseForm } from "../horses/HorseForm";
import { buildClassEligibilityGateForEntry, formatNrhaEligibilityMessage, type NrhaEligibilityMessage } from "./NrhaEligibilityCheck";
import { entryClassLabel, entryPatternLabel } from "./entryDisplay";
import { EntryBackNumberField, type EntryBackNumberSelection } from "../backNumbers/EntryBackNumberField";
import { useHouseClassBlocks } from "./useHouseClassBlocks";
import {useStabledHorses} from './useStabledHorses';
import {HouseEligibilityPanel} from './HouseEligibilityPanel';

type ClassEvaluation = {
  canSelect: boolean;
  block: Block | null;
  classRecord: ClassRecord;
  fee: number | null;
  message: InlineHealthMessage | null;
  nrhaMessage: InlineHealthMessage | null;
  nrhaKey: string;
  nrhaPending: boolean;
  nrhaResult: NrhaEligibilityMessage | null;
  nrhaRequiresVerification: boolean;
  nrhaRequest: Parameters<typeof verifyNrhaEligibility>[0] | null;
  show: Show | null;
};

type ShowbillBlock = {
  block: Block;
  evaluations: ClassEvaluation[];
};

type NrhaBulkSummary = {
  blocked: number;
  eligible: number;
  message?: string;
  requested: number;
  status: "checking" | "complete" | "error";
};

function EntryForm({
  locale = "fr",
  blocks,
  contacts,
  contactExternalIdentifiers,
  contactRoles,
  classes,
  entries,
  externalCredentialIssuers,
  horseExternalIdentifiers,
  horseHealthDocuments,
  horses,
  membershipRequirements,
  nrhaRiderRankings,
  organization,
  profileId,
  showDays,
  shows,
  onCreateContact,
  onCreateEntry,
  onCreateHorse,
  onCreateHorseHealthDocument,
  onVerifyGvlCogginsDocument,
  onVerifyNrhaEligibility,
  onVerifyNrhaHorse,
  staffLateEntry,
  canOverrideHouse = false,
  onCreated,
}: {
  locale?: Locale;
  blocks: Block[];
  contacts: Contact[];
  contactExternalIdentifiers: ContactExternalIdentifier[];
  contactRoles: ContactRole[];
  classes: ClassRecord[];
  entries: Entry[];
  externalCredentialIssuers: ExternalCredentialIssuer[];
  horseExternalIdentifiers: HorseExternalIdentifier[];
  horseHealthDocuments: HorseHealthDocument[];
  horses: Horse[];
  membershipRequirements: OrganizationExternalCredentialRequirement[];
  nrhaRiderRankings: NrhaRiderRanking[];
  organization: Organization | null;
  profileId: string;
  showDays: ShowDay[];
  shows: Show[];
  onCreateContact: (input: Parameters<typeof createContact>[0]) => Promise<Contact>;
  onCreateEntry: (input: Parameters<typeof createEntry>[0]) => Promise<void>;
  onCreateHorse: (input: Parameters<typeof createHorse>[0]) => Promise<Horse>;
  onCreateHorseHealthDocument: (input: Parameters<typeof createUploadedHorseHealthDocument>[0]) => Promise<HorseHealthDocument>;
  onVerifyGvlCogginsDocument: (input: Parameters<typeof verifyGvlCogginsDocument>[0]) => Promise<HorseHealthDocument>;
  onVerifyNrhaEligibility: (input: Parameters<typeof verifyNrhaEligibility>[0]) => Promise<Awaited<ReturnType<typeof verifyNrhaEligibility>>>;
  onVerifyNrhaHorse: (input: Parameters<typeof verifyNrhaHorse>[0]) => Promise<Awaited<ReturnType<typeof verifyNrhaHorse>>>;
  canOverrideHouse?: boolean;
  staffLateEntry?: {
    chargeLateFee: boolean;
    lateFeePercent: number;
    placement: "negative" | "end";
  };
  onCreated?: () => void;
}) {
  const [warmupSessions, setWarmupSessions] = useState<Json[]>([]);
  const [warmupLoadError, setWarmupLoadError] = useState("");
  const warmupOrgId = organization?.id;
  useEffect(() => {
    let live = true;
    setWarmupSessions([]); setWarmupLoadError("");
    if (warmupOrgId) void billingRpc("paid_warmup_signup_options", { p_org: warmupOrgId })
      .then((sessions) => { if (live) setWarmupSessions(sessions); })
      .catch((error) => { if (live) setWarmupLoadError(warmupError(error)); });
    return () => { live = false; };
  }, [warmupOrgId]);
  const [creatingHorse, setCreatingHorse] = useState(false);
  const [createdHorse, setCreatedHorse] = useState<Horse | null>(null);
  const [showId, setShowId] = useState("");
  const [horseId, setHorseId] = useState("");
  const [payerContactId, setPayerContactId] = useState("");
  const [riderContactId, setRiderContactId] = useState("");
  const [entryNumber, setEntryNumber] = useState("");
  const [backNumberSelection, setBackNumberSelection] = useState<EntryBackNumberSelection>({ choice: "reuse", number: null, ready: false });
  const backNumberRequestToken = useRef(crypto.randomUUID());
  useEffect(() => {
    backNumberRequestToken.current = crypto.randomUUID();
    setBackNumberSelection({ choice: "reuse", number: null, ready: false });
  }, [horseId]);
  const [activeDayId, setActiveDayId] = useState("");
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [nrhaResults, setNrhaResults] = useState<Record<string, NrhaEligibilityMessage>>({});
  const [nrhaVerifyBusy, setNrhaVerifyBusy] = useState(false);
  const [nrhaRetry, setNrhaRetry] = useState(0);
  const [nrhaBulkSummary, setNrhaBulkSummary] = useState<NrhaBulkSummary | null>(null);
  const [preauthAccepted, setPreauthAccepted] = useState(false);
  const [submitMessage, setSubmitMessage] = useState<InlineHealthMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedShowId = showId || shows[0]?.id || "";
  const selectedShow = findById(shows, selectedShowId) ?? null;
  const selectedShowDays = useMemo(
    () => showDays.filter((day) => day.show_id === selectedShowId).sort(compareShowDays),
    [selectedShowId, showDays],
  );
  const effectiveActiveDayId = activeDayId && selectedShowDays.some((day) => day.id === activeDayId) ? activeDayId : selectedShowDays[0]?.id || "unscheduled";
  const activeDay = findById(selectedShowDays, effectiveActiveDayId) ?? null;
  const activeDayIndex = Math.max(0, selectedShowDays.findIndex((day) => day.id === effectiveActiveDayId));
  const directoryHorses = useMemo(() => {
    if (!createdHorse || horses.some((horse) => horse.id === createdHorse.id)) {
      return horses;
    }

    return [createdHorse, ...horses];
  }, [createdHorse, horses]);
  const stabled=useStabledHorses(selectedShowId,directoryHorses);
  const visibleHorses=stabled.horses;
  const selectedHorse = findById(visibleHorses, horseId) ?? null;
  const selectedOwnerContact = findById(contacts, selectedHorse?.primary_owner_contact_id) ?? null;
  const selectedRiderContact = findById(contacts, riderContactId) ?? null;
  const selectedPayerId = payerContactId || selectedHorse?.primary_owner_contact_id || contacts[0]?.id || "";
  const selectedPayerContact = findById(contacts, selectedPayerId) ?? null;
  const teamIsDefined = Boolean(selectedShow && selectedHorse && selectedRiderContact && selectedPayerContact);
  const hasHouseClasses = classes.some(item => item.show_id === selectedShowId && item.class_template_id && !item.governing_body_assignments.some(a=>a.code.toUpperCase()==='NRHA'));
  const houseBlocks = useHouseClassBlocks(organization?.id, selectedShowId, horseId, riderContactId, teamIsDefined && hasHouseClasses);
  const selectedHorseAgeOnJan1 = horseAgeOnJan1ForShow(selectedHorse, selectedShow);
  const selectedRiderAgeOnJan1 = riderAgeOnJan1ForShow(selectedRiderContact, selectedShow);
  const healthComplianceRevision = horseHealthDocuments.map((document) => `${document.id}:${document.status}:${document.updated_at}`).join("|");
  const healthComplianceOverview = useHorseHealthComplianceOverview({
    horseIds: selectedShow && organization ? visibleHorses.map((horse) => horse.id) : [],
    organizationId: selectedShow ? organization?.id : undefined,
    referenceDate: selectedShow?.start_date ?? "1970-01-01",
    refreshToken: healthComplianceRevision,
  });
  const healthComplianceByHorseId = useMemo(
    () => new Map(healthComplianceOverview.results.map((result) => [result.horse_id, result])),
    [healthComplianceOverview.results],
  );
  const selectedHealthCompliance = selectedHorse ? healthComplianceByHorseId.get(selectedHorse.id) ?? null : null;
  const entryReadiness = buildEntryShowReadiness({
    contactExternalIdentifiers,
    externalCredentialIssuers,
    healthCompliance: selectedHorse ? selectedHealthCompliance : undefined,
    healthComplianceLoading: Boolean(selectedHorse && healthComplianceOverview.loading),
    horse: selectedHorse,
    membershipRequirements,
    ownerContact: selectedOwnerContact,
    payerContact: selectedPayerContact,
    riderContact: selectedRiderContact,
    show: selectedShow,
  });
  const selectedNrhaOrganization = externalCredentialIssuers.find((externalCredentialIssuer) => externalCredentialIssuer.code.toUpperCase() === "NRHA") ?? null;
  const horseNrhaReference = selectedNrhaOrganization && selectedHorse
    ? horseExternalIdentifiers.find((membership) => membership.horse_id === selectedHorse.id && membership.external_credential_issuer_id === selectedNrhaOrganization.id && membership.identifier_type === "competition_license") ?? null
    : null;
  const riderNrhaMembership = selectedNrhaOrganization && selectedRiderContact
    ? contactExternalIdentifiers.find((membership) => membership.contact_id === selectedRiderContact.id && membership.external_credential_issuer_id === selectedNrhaOrganization.id) ?? null
    : null;
  const showbillEvaluations = useMemo(
    () =>
      classes.map((classRecord) =>
        evaluateClass({
          blocks,
          contactExternalIdentifiers,
          classRecord,
          classes,
          entries,
          entryReadinessCanProceed: entryReadiness.canProceed,
          externalCredentialIssuers,
          horse: selectedHorse,
          horseExternalIdentifiers,
          locale,
          nrhaResult: nrhaResults[classRecord.id] ?? null,
          nrhaRiderRankings,
          organization,
          riderContact: selectedRiderContact,
          selectedShow,
          staffLateEntry: Boolean(staffLateEntry),
          houseClassBlocked: houseBlocks.blocked.has(classRecord.id),
          houseClassChecking: Boolean(classRecord.class_template_id && !classRecord.governing_body_assignments.some(a=>a.code.toUpperCase()==='NRHA') && (houseBlocks.loading || houseBlocks.error)),
        }),
      ),
    [blocks, contactExternalIdentifiers, classes, selectedRiderContact, entries, entryReadiness.canProceed, externalCredentialIssuers, horseExternalIdentifiers, locale, nrhaResults, nrhaRiderRankings, organization, selectedHorse, selectedShow, staffLateEntry, houseBlocks.loading, houseBlocks.error, houseBlocks.blocked],
  );
  const evaluationByClassId = useMemo(() => new Map(showbillEvaluations.map((evaluation) => [evaluation.classRecord.id, evaluation])), [showbillEvaluations]);
  const dayBlocks = useMemo(
    () => buildShowbillBlocks({ blocks, evaluations: showbillEvaluations, showDayId: effectiveActiveDayId === "unscheduled" ? null : effectiveActiveDayId }),
    [blocks, effectiveActiveDayId, showbillEvaluations],
  );
  const daySchedule = [
    ...dayBlocks.map((block) => ({ id: block.block.id, sort: block.block.sort_order, time: block.block.scheduled_time, block, warmup: null as Json | null })),
    ...warmupSessions.filter((session) => session.show_id === selectedShowId && session.show_day_id === effectiveActiveDayId)
      .map((warmup) => ({ id: warmup.id as string, sort: Number(warmup.sort_order), time: warmup.schedule_start_time as string | null, block: null, warmup })),
  ].sort((a, b) => (a.time ?? "99:99").localeCompare(b.time ?? "99:99") || a.sort - b.sort || a.id.localeCompare(b.id));
  // The signature excludes results and the visible day: publishing results or
  // navigating the schedule must not restart an in-flight verification queue.
  const nrhaQueue = showbillEvaluations.filter(evaluation =>
    evaluation.classRecord.show_id === selectedShowId && evaluation.nrhaRequest,
  );
  const nrhaQueueSignature = JSON.stringify(nrhaQueue.map(evaluation => [evaluation.classRecord.id, evaluation.nrhaKey, evaluation.nrhaRequest]));
  const nrhaQueueRef = useRef(nrhaQueue);
  nrhaQueueRef.current = nrhaQueue;
  const nrhaVisibleDayRef = useRef(effectiveActiveDayId);
  nrhaVisibleDayRef.current = effectiveActiveDayId;
  const nrhaVerifierRef = useRef(onVerifyNrhaEligibility);
  nrhaVerifierRef.current = onVerifyNrhaEligibility;
  const selectedEvaluations = selectedClassIds.map((classId) => evaluationByClassId.get(classId)).filter((evaluation): evaluation is ClassEvaluation => Boolean(evaluation));
  const selectedTotal = selectedEvaluations.reduce((total, evaluation) => total + (evaluation.fee ?? 0), 0);
  const selectedNrhaFinalChecks = selectedEvaluations.filter((evaluation) => evaluation.nrhaRequest);
  const selectedBlocked = selectedEvaluations.filter((evaluation) => !evaluation.canSelect);
  const checkoutPreview = buildEntryCheckoutPreview({
    evaluations: selectedEvaluations,
    organization,
    show: selectedShow,
    backNumberFee: organization?.back_number_policy === "horse" && selectedEvaluations.length ? backNumberSelection.requestFee ?? 0 : 0,
  });
  const judgeFeePreviewLines = buildJudgeFeePreviewLines(checkoutPreview.lines);
  const judgeFeeByBlockId = new Map(judgeFeePreviewLines.map((item) => [item.line.evaluation.block!.id, item]));
  const selectedBlockIds = new Set(selectedEvaluations.flatMap((evaluation) => evaluation.block ? [evaluation.block.id] : []));
  const requiresPreauthAcceptance = !staffLateEntry && checkoutPreview.preauthRequired && checkoutPreview.invoiceTotal > 0 && selectedClassIds.length > 0;
  const confirmationMessage = !checkoutPreview.preauthRequired
    ? uiText(locale, "La confirmation active immédiatement l’inscription. Le paiement est suivi séparément par l’association.", "Confirmation activates the entry immediately. The association tracks payment separately.")
    : checkoutPreview.invoiceTotal === 0
      ? uiText(locale, "Si aucun autre frais n’est à régler dans le compte, cette inscription gratuite sera active dès sa confirmation.", "If no other account charges are due, this free entry becomes active upon confirmation.")
      : uiText(locale, "L’inscription sera active après une préautorisation ou un paiement confirmé. La préautorisation suit le déclenchement prévu par l’association.", "Your entry becomes active after confirmed authorization or payment. Authorization follows the association’s configured timing.");
  const canCreate = Boolean(
    organization &&
      profileId &&
      selectedShow &&
      selectedHorse &&
      selectedOwnerContact &&
      selectedRiderContact &&
      selectedPayerId &&
      selectedClassIds.length &&
      entryReadiness.canProceed &&
      !selectedBlocked.length &&
      (!requiresPreauthAcceptance || preauthAccepted),
  );
  const entryHeaderMessage = selectedClassIds.length
    ? uiText(locale, `${selectedClassIds.length} classe${selectedClassIds.length === 1 ? "" : "s"} sélectionnée${selectedClassIds.length === 1 ? "" : "s"}.`, `${selectedClassIds.length} class${selectedClassIds.length === 1 ? "" : "es"} selected.`)
    : teamIsDefined
      ? uiText(locale, "Choisis les blocks dans le showbill par journée.", "Choose blocks from the day-by-day showbill.")
      : uiText(locale, "Commence par choisir le cheval, le cavalier et le payeur.", "Start by choosing the horse, rider and payer.");

  useEffect(() => {
    if (!teamIsDefined || !nrhaQueueSignature) { setNrhaVerifyBusy(false); return; }
    let cancelled = false;
    const visibleDay = nrhaVisibleDayRef.current;
    const pending = nrhaQueueRef.current.filter(evaluation => evaluation.nrhaResult?.key !== evaluation.nrhaKey);
    // Finish the visible day, then continue through the remaining days in schedule order.
    const days = [visibleDay, ...selectedShowDays.map(day => day.id).filter(id => id !== visibleDay), null];
    pending.sort((a, b) => days.indexOf(a.block?.show_day_id ?? null) - days.indexOf(b.block?.show_day_id ?? null) || (a.block && b.block ? compareScheduleClasses(a.block, b.block) : 0) || compareClassEvaluations(a, b));
    if (!pending.length) { setNrhaVerifyBusy(false); return; }
    setNrhaVerifyBusy(true);
    setNrhaBulkSummary({ blocked: 0, eligible: 0, requested: pending.length, status: "checking" });
    void (async () => {
      let eligible = 0, blocked = 0, failures = 0;
      for (const evaluation of pending) {
        if (cancelled) return;
        try {
          const verification = await nrhaVerifierRef.current(evaluation.nrhaRequest!);
          if (cancelled) return;
          const message = formatNrhaEligibilityMessage(verification, evaluation.nrhaKey, locale);
          if (message.tone === "error") blocked++; else if (message.tone === "success") eligible++;
          setNrhaResults(current => ({ ...current, [evaluation.classRecord.id]: message }));
        } catch {
          if (cancelled) return;
          failures++;
        }
        setNrhaBulkSummary({ blocked, eligible, requested: pending.length, status: "checking" });
      }
      if (!cancelled) {
        setNrhaVerifyBusy(false);
        setNrhaBulkSummary({ blocked, eligible, requested: pending.length, status: failures ? "error" : "complete",
          message: failures ? uiText(locale, "Certaines vérifications ont échoué. Réessaie pour ces classes.", "Some checks failed. Retry these classes.") : undefined });
      }
    })();
    return () => { cancelled = true; };
  }, [nrhaQueueSignature, locale, teamIsDefined, nrhaRetry]);

  function handleShowChange(nextShowId: string) {
    setShowId(nextShowId);
    setActiveDayId("");
    setSelectedClassIds([]);
    setNrhaResults({});
    setNrhaBulkSummary(null);
    setPreauthAccepted(false);
    setSubmitMessage(null);
  }

  function handleEligibilityTeamChange(updater: () => void) {
    updater();
    setSelectedClassIds([]);
    setNrhaResults({});
    setNrhaBulkSummary(null);
    setPreauthAccepted(false);
    setSubmitMessage(null);
  }

  function handleDayChange(nextDayId: string) {
    setActiveDayId(nextDayId);
    setSubmitMessage(null);
  }

  function handlePayerChange(updater: () => void) {
    updater();
    setPreauthAccepted(false);
    setSubmitMessage(null);
  }

  function toggleClass(classId: string) {
    const evaluation = evaluationByClassId.get(classId);
    const alreadySelected = selectedClassIds.includes(classId);

    if (!alreadySelected && !evaluation?.canSelect) {
      return;
    }

    setSelectedClassIds((current) => (current.includes(classId) ? current.filter((id) => id !== classId) : [...current, classId]));
    setPreauthAccepted(false);
    setSubmitMessage(null);
  }

  async function handleSubmit() {
    if (organization?.back_number_policy === "horse" && !backNumberSelection.ready) return;
    if (!canCreate || !organization || !profileId || !selectedHorse || !selectedOwnerContact || !selectedRiderContact || !selectedShow || !selectedPayerId) {
      return;
    }

    const submissionBackNumberToken = backNumberRequestToken.current;
    setBusy(true);
    setSubmitMessage(null);

    let createdCount = 0;
    try {
      if (selectedNrhaFinalChecks.length) {
        setNrhaVerifyBusy(true);
        const nextResults: Record<string, NrhaEligibilityMessage> = {};

        for (const evaluation of selectedNrhaFinalChecks) {
          if (!evaluation.nrhaRequest) {
            continue;
          }

          const verification = await onVerifyNrhaEligibility(evaluation.nrhaRequest);
          const message = formatNrhaEligibilityMessage(verification, evaluation.nrhaKey, locale);
          nextResults[evaluation.classRecord.id] = message;

          const finalGate = buildClassEligibilityGateForEntry({
            block: evaluation.block, classRecord: evaluation.classRecord,
            contactExternalIdentifiers, externalCredentialIssuers,
            horse: selectedHorse, horseExternalIdentifiers, locale,
            nrhaRiderRankings, organization, resultMessage: message,
            riderContact: selectedRiderContact, show: selectedShow,
          });
          if (!finalGate.canProceed) {
            setNrhaResults((current) => ({ ...current, ...nextResults }));
            setSubmitMessage({
              tone: "error",
              message: uiText(locale, `Validation finale NRHA refusée: ${finalGate.message?.message ?? message.message}`, `Final NRHA validation refused: ${finalGate.message?.message ?? message.message}`),
            });
            return;
          }
        }

        setNrhaResults((current) => ({ ...current, ...nextResults }));
      }

      const orderedEvaluations = [...selectedEvaluations].sort((left, right) => Number(right.block?.back_number_request_fee ?? organization.back_number_request_fee ?? 0) - Number(left.block?.back_number_request_fee ?? organization.back_number_request_fee ?? 0));
      for (const evaluation of orderedEvaluations) {
        await onCreateEntry({
          organization_id: organization.id,
          show_id: selectedShow.id,
          horse_id: selectedHorse.id,
          class_id: evaluation.classRecord.id,
          created_by_user_id: profileId,
          owner_contact_id: selectedHorse.primary_owner_contact_id,
          rider_contact_id: selectedRiderContact.id,
          payer_contact_id: selectedPayerId,
          entry_number: organization.back_number_policy === "horse" ? backNumberSelection.number : entryNumberValue(entryNumber) ?? undefined,
          back_number_choice: organization.back_number_policy === "horse" ? backNumberSelection.choice : undefined,
          back_number_request_token: submissionBackNumberToken,
          base_fee: evaluation.fee ?? undefined,
          ...(staffLateEntry
            ? {
                staff_override: true,
                late_draw_placement: staffLateEntry.placement,
                late_fee_percent: staffLateEntry.chargeLateFee ? staffLateEntry.lateFeePercent : 0,
              }
            : {}),
        });
        createdCount += 1;
        // A later failure must leave only the unsaved classes selected for retry.
        setSelectedClassIds((current) => current.filter((id) => id !== evaluation.classRecord.id));
      }

      setEntryNumber("");
      backNumberRequestToken.current = crypto.randomUUID();
      setRiderContactId("");
      setPayerContactId("");
      setSelectedClassIds([]);
      setNrhaResults({});
      setPreauthAccepted(false);
      onCreated?.();
    } catch (error) {
      const code = error && typeof error === "object" && "message" in error ? String(error.message) : "";
      const sectionError = code.includes("DRAW_SECTION_ALREADY_STARTED")
        ? uiText(locale, "Cette section a commencé : aucune inscription tardive ne peut y être ajoutée.", "This section has started: no late entry can be added.")
        : code.includes("DRAW_SECTION_UNASSIGNED")
          ? uiText(locale, "Cette équipe ne correspond à aucune section du draw.", "This team does not match any draw section.")
          : code.includes("DRAW_SECTION_RIDER_SPACING")
            ? uiText(locale, "Cette position ne respecte pas l'espacement entre les passages du cavalier. Choisissez l'autre position.", "This position does not preserve the spacing between the rider's runs. Choose the other position.")
            : code.includes("DRAW_SECTION_NO_NUMBERING_SPACE")
              ? uiText(locale, "Il n'y a plus de numéro disponible à cette position dans la section.", "There is no draw number available at this position in the section.")
          : "";
      setSubmitMessage({
        tone: "error",
        message: [
          createdCount ? uiText(locale, `${createdCount} inscription${createdCount > 1 ? "s" : ""} créée${createdCount > 1 ? "s" : ""}. Les classes restantes sont conservées pour réessayer.`, `${createdCount} ${createdCount > 1 ? "entries" : "entry"} created. Remaining classes are kept for retry.`) : "",
          sectionError || (error instanceof Error ? error.message : uiText(locale, "Impossible de créer les inscriptions sélectionnées.", "Unable to create selected entries.")),
        ].filter(Boolean).join(" "),
      });
    } finally {
      setNrhaVerifyBusy(false);
      setBusy(false);
    }
  }

  return (
    <section className="panel entry-showbill-panel">
      <div className="panel-header">
        <div>
          <h2>{uiText(locale, "Nouvelle inscription", "New entry")}</h2>
          <p>{entryHeaderMessage}</p>
        </div>
      </div>
      <div className="stack">
        <section className="entry-flow-section">
          <div className="entry-flow-section-header">
            <span>1</span>
            <div>
              <strong>{uiText(locale, "Équipe", "Team")}</strong>
              <p>{uiText(locale, "Définis le cheval, le cavalier et le payeur avant de choisir les blocks.", "Set the horse, rider and payer before choosing blocks.")}</p>
            </div>
          </div>
          <label>
            {uiText(locale, "Concours", "Show")}
            <select disabled={!shows.length} value={selectedShowId} onChange={(event) => handleShowChange(event.target.value)}>
              {shows.map((show) => (
                <option key={show.id} value={show.id}>
                  {show.name}
                </option>
              ))}
            </select>
          </label>
          <div className="inline-picker-field">
            <span className="contact-picker-label">{uiText(locale, "Cheval", "Horse")}</span>
            <div className="contact-picker-row">
              <SearchSelect
                disabled={stabled.loading||!visibleHorses.length}
                items={visibleHorses.map((horse) => {
                  const compliance = healthComplianceByHorseId.get(horse.id);

                  return {
                    id: horse.id,
                    label: horse.name,
                    detail: `${contactLabel(findById(contacts, horse.primary_owner_contact_id))} - ${
                      compliance
                        ? `${healthComplianceStatusLabel(compliance.compliance_status, locale)} · ${healthComplianceReasonSummary(compliance, locale)}`
                        : healthComplianceOverview.loading
                          ? uiText(locale, "Vérification santé…", "Checking health…")
                          : uiText(locale, "Conformité santé indisponible", "Health compliance unavailable")
                    }`,
                  };
                })}
                placeholder={uiText(locale, "Rechercher un cheval", "Search horse")}
                value={selectedHorse?.id ?? ""}
                onChange={(nextHorseId) => handleEligibilityTeamChange(() => setHorseId(nextHorseId))}
              />
              <button className="ghost-button" disabled={!organization} type="button" onClick={() => setCreatingHorse(true)}>
                {uiText(locale, "+ Cheval", "+ Horse")}
              </button>
            </div>
          </div>
          {creatingHorse ? (
            <ModalDialog className="horse-form-modal" description={uiText(locale, "Après sa création, réservez une stalle pour ce cheval au concours avant de l’inscrire.", "After creating the horse, reserve a stall for this show before entering it.")} eyebrow={uiText(locale, "Inscriptions", "Entries")} title={uiText(locale, "Ajouter un cheval", "Add horse")} onClose={() => setCreatingHorse(false)}>
              <HorseForm
                locale={locale}
                contacts={contacts}
                contactRoles={contactRoles}
                createdByUserId={profileId}
                externalCredentialIssuers={externalCredentialIssuers}
                organization={organization}
                onCreateContact={onCreateContact}
                onCreateHorse={onCreateHorse}
                onCreateHorseHealthDocument={onCreateHorseHealthDocument}
                onVerifyGvlCogginsDocument={onVerifyGvlCogginsDocument}
                onVerifyNrhaHorse={onVerifyNrhaHorse}
                onCreated={(horse) => {
                  setCreatedHorse(horse);
                  setSubmitMessage({tone:'info',message:uiText(locale,'Cheval créé. Réservez sa stalle pour ce concours, puis actualisez la liste.','Horse created. Reserve its stall for this show, then refresh the list.')});
                  setCreatingHorse(false);
                }}
              />
            </ModalDialog>
          ) : null}
          <div className="row-actions"><small>{stabled.loading?uiText(locale,'Chargement des chevaux avec stalle…','Loading horses with stalls…'):stabled.error||(!visibleHorses.length?uiText(locale,'Aucun de vos chevaux n’a de stalle réservée à ce concours.','None of your horses has a reserved stall at this show.'):uiText(locale,'Chevaux avec stalle réservée pour ce concours.','Horses with a reserved stall for this show.'))}</small><button className="text-button" type="button" disabled={stabled.loading} onClick={stabled.refresh}>{uiText(locale,'Actualiser les chevaux','Refresh horses')}</button></div>
          <div className="form-grid">
            <ContactPicker
              contacts={contacts}
              contactRoles={contactRoles}
              createdByUserId={profileId}
              disabled={!organization}
              label={uiText(locale, "Cavalier", "Rider")}
              locale={locale}
              organization={organization}
              role="rider"
              value={riderContactId}
              onChange={(nextContactId) => handleEligibilityTeamChange(() => setRiderContactId(nextContactId))}
              onCreateContact={onCreateContact}
            />
            <ContactPicker
              contacts={contacts}
              contactRoles={contactRoles}
              createdByUserId={profileId}
              disabled={!organization}
              label={uiText(locale, "Payeur", "Payer")}
              locale={locale}
              organization={organization}
              role="payer"
              value={selectedPayerId}
              onChange={(nextContactId) => handlePayerChange(() => setPayerContactId(nextContactId))}
              onCreateContact={onCreateContact}
            />
          </div>
          {organization?.back_number_policy === "horse" ? <EntryBackNumberField key={horseId} orgId={organization.id} horseId={horseId} blockIds={[...selectedBlockIds]} currency={selectedShow?.default_currency ?? organization.currency ?? "CAD"} locale={locale} onChange={setBackNumberSelection} /> : <div className="form-grid">
            <label>
              {uiText(locale, "Numéro de dossard", "Back number")}
              <input min="1" step="1" type="number" value={entryNumber} onChange={(event) => setEntryNumber(event.target.value)} />
              <span className="input-help">{uiText(locale, "Le même dossard sera proposé pour les blocks sélectionnées.", "The same back number will be used for selected blocks.")}</span>
            </label>
          </div>}
        </section>

        <section className="entry-flow-section">
          <div className="entry-flow-section-header">
            <span>2</span>
            <div>
              <strong>{uiText(locale, "Profil déduit", "Deduced profile")}</strong>
              <p>{uiText(locale, "HSP résume les données qui influencent la sélection des blocks.", "HSP summarizes the details that affect class selection.")}</p>
            </div>
          </div>
          <div className="entry-team-profile">
            <ProfileFact label={uiText(locale, "Cheval", "Horse")} value={selectedHorse ? horseLabel(selectedHorse) : uiText(locale, "À choisir", "Choose one")} />
            <ProfileFact label={uiText(locale, "Cavalier", "Rider")} value={selectedRiderContact ? contactLabel(selectedRiderContact) : uiText(locale, "À choisir", "Choose one")} />
            <ProfileFact label="NRHA cheval" value={horseNrhaReference?.identifier_value || uiText(locale, "Non validé", "Not validated")} />
            <ProfileFact label="NRHA cavalier" value={riderNrhaMembership ? `${riderNrhaMembership.identifier_value}${riderNrhaMembership.expires_on ? ` · ${uiText(locale, "expire", "expires")} ${riderNrhaMembership.expires_on}` : ""}` : uiText(locale, "Non validé", "Not validated")} />
            <ProfileFact label={uiText(locale, "Âge cheval", "Horse age")} value={selectedHorseAgeOnJan1 === null ? uiText(locale, "Non disponible", "Unavailable") : uiText(locale, `${selectedHorseAgeOnJan1} au 1er janv.`, `${selectedHorseAgeOnJan1} on Jan. 1`)} />
            <ProfileFact label={uiText(locale, "Âge cavalier", "Rider age")} value={selectedRiderAgeOnJan1 === null ? uiText(locale, "Non disponible", "Unavailable") : uiText(locale, `${selectedRiderAgeOnJan1} au 1er janv.`, `${selectedRiderAgeOnJan1} on Jan. 1`)} />
            <ProfileFact label={uiText(locale, "Santé", "Health")} value={selectedHealthCompliance ? healthComplianceStatusLabel(selectedHealthCompliance.compliance_status, locale) : uiText(locale, "Cheval requis", "Horse required")} />
            <ProfileFact label={uiText(locale, "Sélection", "Selection")} value={`${selectedClassIds.length} · ${formatCurrency(selectedTotal, organization?.currency ?? "CAD")}`} />
          </div>
          <InlineHealthMessage
            value={
              selectedHealthCompliance
                ? {
                    tone: healthComplianceTone(selectedHealthCompliance.compliance_status) === "success" ? "success" : selectedHealthCompliance.can_proceed ? "info" : "error",
                    message: `${healthComplianceReasonSummary(selectedHealthCompliance, locale)} ${uiText(locale, "Référence", "Reference")}: ${selectedShow ? formatDate(selectedShow.start_date) : uiText(locale, "concours", "show")}.`,
                  }
                : healthComplianceOverview.error
                  ? { tone: "error", message: healthComplianceOverview.error }
                  : healthComplianceOverview.loading && selectedHorse
                    ? { tone: "info", message: uiText(locale, "Calcul de la conformité santé…", "Calculating health compliance…") }
                    : null
            }
          />
          <ReadinessChecklist readiness={selectedHorse ? entryReadiness : null} />
        </section>

        <section className="entry-flow-section">
          <div className="entry-flow-section-header">
            <span>3</span>
            <div>
              <strong>{uiText(locale, "Showbill", "Showbill")}</strong>
              <p>{uiText(locale, "Avance journée par journée et sélectionne les blocks admissibles.", "Move day by day and choose eligible blocks.")}</p>
            </div>
          </div>
          <div className="entry-day-tabs">
            {selectedShowDays.map((day) => (
              <button className={effectiveActiveDayId === day.id ? "active" : ""} key={day.id} type="button" onClick={() => handleDayChange(day.id)}>
                {showDayLabel(day)}
              </button>
            ))}
            {!selectedShowDays.length ? (
              <button className="active" type="button">
                {uiText(locale, "Sans journée", "No day")}
              </button>
            ) : null}
          </div>
          <div className="entry-day-nav">
            <button className="ghost-button" disabled={!selectedShowDays.length || activeDayIndex <= 0} type="button" onClick={() => handleDayChange(selectedShowDays[activeDayIndex - 1]?.id ?? "")}>
              <ChevronLeft size={18} />
              {uiText(locale, "Jour précédent", "Previous day")}
            </button>
            <span>{activeDay ? showDayLabel(activeDay) : uiText(locale, "Classes sans journée assignée", "Classes without assigned day")}</span>
            <button className="ghost-button" disabled={!selectedShowDays.length || activeDayIndex >= selectedShowDays.length - 1} type="button" onClick={() => handleDayChange(selectedShowDays[activeDayIndex + 1]?.id ?? "")}>
              {uiText(locale, "Jour suivant", "Next day")}
              <ChevronRight size={18} />
            </button>
          </div>
          <NrhaBulkSummaryLine locale={locale} summary={nrhaBulkSummary} />
          {houseBlocks.error ? <div role="alert"><p>{houseBlocks.error}</p><button className="ghost-button" type="button" onClick={houseBlocks.retry}>{uiText(locale, "Réessayer la vérification maison", "Retry house class checks")}</button></div> : null}
          <HouseEligibilityPanel rows={houseBlocks.rows} classes={classes} horse={horseId} rider={riderContactId} locale={locale} canOverride={canOverrideHouse} onRefresh={houseBlocks.retry}/>
          {nrhaBulkSummary?.status === "error" ? <button className="ghost-button" type="button" onClick={() => setNrhaRetry(value => value + 1)}>{uiText(locale, "Réessayer les vérifications", "Retry checks")}</button> : null}
          <div className="entry-showbill-list">
            {warmupLoadError ? <p role="alert">{warmupLoadError}</p> : null}
            {daySchedule.map(({ block, warmup, id }) => warmup ? (
              <WarmupScheduleSignup key={id} session={warmup} horseId={selectedHorse?.id ?? ""} locale={locale} onUpdated={async () => {
                if (warmupOrgId) setWarmupSessions(await billingRpc("paid_warmup_signup_options", { p_org: warmupOrgId }));
              }} />
            ) : block ? (
              <section className="entry-showbill-block" key={block.block.id}>
                <div className="entry-showbill-block-header">
                  <div>
                    <strong>{block.block.display_label || block.block.name}</strong>
                    <span className="muted-line">{entryPatternLabel(block.block, locale)}</span>
                    <span>{[classScheduleStartLabel(block.block, locale, blocks), block.block.arena].filter(Boolean).join(" · ")}</span>
                  </div>
                </div>
                <p className="entry-block-judge-fee">
                  {selectedBlockIds.has(block.block.id)
                    ? uiText(locale, `Frais de juge du bloc : ${formatCurrency(judgeFeeByBlockId.get(block.block.id)?.amount ?? 0, checkoutPreview.currency)} — une seule fois pour ce cheval et ce cavalier.`, `Block judge fee: ${formatCurrency(judgeFeeByBlockId.get(block.block.id)?.amount ?? 0, checkoutPreview.currency)} — once for this horse and rider.`)
                    : uiText(locale, "Un seul frais de juge par bloc pour ce cheval et ce cavalier.", "One judge fee per block for this horse and rider.")}
                </p>
                <div className="entry-showbill-class-list">
                  {block.evaluations.map((evaluation) => {
                    const selected = selectedClassIds.includes(evaluation.classRecord.id);
                    const retainedJudgeFee = judgeFeeByBlockId.get(block.block.id);
                    const currentJudgeAmount = retainedJudgeFee?.amount ?? 0;
                    const nominalJudgeFee = evaluation.classRecord.judge_fee ?? 0;
                    const blockHasSelection = selectedBlockIds.has(block.block.id);
                    const nextJudgeAmount = !selected && blockHasSelection
                      ? buildJudgeFeePreviewLines([...checkoutPreview.lines, {evaluation, fee: entryFeePreview(evaluation)}]).find((item) => item.line.evaluation.block?.id === block.block.id)?.amount ?? 0
                      : currentJudgeAmount;
                    const judgeFeeIncluded = nominalJudgeFee > 0 && blockHasSelection && (selected
                      ? retainedJudgeFee?.line.evaluation.classRecord.id !== evaluation.classRecord.id
                      : nextJudgeAmount === currentJudgeAmount);
                    const houseEligibility = eligibilityNotesFromRules(evaluation.classRecord.eligibility_rules);
                    const pendingNrha = evaluation.nrhaPending;
                    const Icon = pendingNrha ? ShieldCheck : evaluation.canSelect ? CheckCircle2 : AlertCircle;

                    return (
                      <button
                        className={`entry-showbill-class${selected ? " selected" : ""}${evaluation.canSelect ? "" : pendingNrha ? " pending" : " disabled"}`}
                        disabled={!evaluation.canSelect && !selected}
                        key={evaluation.classRecord.id}
                        type="button"
                        onClick={() => toggleClass(evaluation.classRecord.id)}
                      >
                        <Icon size={18} />
                        <span>
                          <strong>{entryClassLabel(evaluation.classRecord, locale)}</strong>
                          <small>{uiText(locale, "Inscription", "Entry")}: {evaluation.fee == null ? uiText(locale, "Frais à confirmer", "Fee to confirm") : formatCurrency(evaluation.fee, checkoutPreview.currency)}</small>
                          <small className={`entry-judge-fee${judgeFeeIncluded ? " included" : ""}`}>
                            {uiText(locale, "Frais de juge", "Judge fee")}: {judgeFeeIncluded ? <s>{formatCurrency(nominalJudgeFee, checkoutPreview.currency)}</s> : formatCurrency(nominalJudgeFee, checkoutPreview.currency)}
                            {judgeFeeIncluded ? <span> · {uiText(locale, "Aucun frais de juge supplémentaire", "No additional judge fee")}</span> : null}
                            {selected && retainedJudgeFee?.line.evaluation.classRecord.id === evaluation.classRecord.id ? <span> · {uiText(locale, "Une seule fois pour le bloc", "Once for the block")}</span> : null}
                            {!selected && blockHasSelection && nextJudgeAmount !== currentJudgeAmount ? <span> · {uiText(locale, `Frais du bloc si sélectionnée : ${formatCurrency(nextJudgeAmount, checkoutPreview.currency)}`, `Block fee if selected: ${formatCurrency(nextJudgeAmount, checkoutPreview.currency)}`)}</span> : null}
                          </small>
                          {houseEligibility ? (
                            <small className="entry-house-eligibility">
                              <strong>{uiText(locale, "Éligibilité Maison", "House eligibility")}:</strong>{" "}
                              {houseEligibility}
                            </small>
                          ) : null}
                        </span>
                        {evaluation.nrhaResult && !evaluation.message ? <small className={`entry-class-status ${evaluation.nrhaResult.tone}`}>{evaluation.nrhaResult.message}</small> : null}
                        {!evaluation.nrhaResult && pendingNrha ? <small className="entry-class-status info">{uiText(locale, "Validation NRHA de la journée en cours...", "Checking this day's NRHA blocks...")}</small> : null}
                        {evaluation.message ? <small className={`entry-class-status ${evaluation.message.tone}`}>{evaluation.message.message}</small> : null}
                        {!evaluation.nrhaResult && !evaluation.message && evaluation.nrhaMessage && !pendingNrha ? <small className={`entry-class-status ${evaluation.nrhaMessage.tone}`}>{evaluation.nrhaMessage.message}</small> : null}
                      </button>
                    );
                  })}
                </div>
              </section>
            ) : null)}
            {!daySchedule.length ? <p className="muted-line">{uiText(locale, "Aucun bloc pour cette journée.", "No blocks for this day.")}</p> : null}
          </div>
        </section>

        <section className="entry-flow-section">
          <div className="entry-flow-section-header">
            <span>4</span>
            <div>
              <strong>{uiText(locale, "Confirmer", "Confirm")}</strong>
              <p>{confirmationMessage}</p>
            </div>
          </div>
          {selectedEvaluations.length ? (
            <div className="entry-checkout-preview">
              <div className="entry-checkout-lines">
                {checkoutPreview.lines.map((line) => (
                  <div className="entry-checkout-line" key={line.evaluation.classRecord.id}>
                    <div>
                      <strong>{entryClassLabel(line.evaluation.classRecord, locale)}</strong>
                      <span>{line.evaluation.block?.display_label || line.evaluation.block?.name || uiText(locale, "Bloc", "Block")}</span>
                      {line.fee.isLate ? (
                        <small>
                          {uiText(locale, "Inscription tardive", "Late entry")} +{line.fee.lateFeePercent}%
                        </small>
                      ) : null}
                    </div>
                    <strong>{formatCurrency(line.fee.total, checkoutPreview.currency)}</strong>
                  </div>
                ))}
                {judgeFeePreviewLines.map(({line, amount}) => (
                  <div className="entry-checkout-line entry-checkout-judge-line" key={`judge-${line.evaluation.block!.id}`}>
                    <div>
                      <strong>{uiText(locale, "Frais de juge", "Judge fee")} — {line.evaluation.block?.display_label || line.evaluation.block?.name}</strong>
                      <span>{uiText(locale, "Retenu avec la classe", "Applied with class")} {entryClassLabel(line.evaluation.classRecord, locale)}</span>
                      <small>{uiText(locale, "Une seule fois pour ce cheval et ce cavalier dans ce bloc.", "Once for this horse and rider in this block.")}</small>
                    </div>
                    <strong>{formatCurrency(amount, checkoutPreview.currency)}</strong>
                  </div>
                ))}
              </div>
              <div className="entry-checkout-grid">
                <CheckoutFact label={uiText(locale, "Classes", "Classes")} value={formatCurrency(checkoutPreview.entryBaseSubtotal, checkoutPreview.currency)} />
                <CheckoutFact label={uiText(locale, "Frais tardifs", "Late fees")} value={formatCurrency(checkoutPreview.lateFeeTotal, checkoutPreview.currency)} />
                <CheckoutFact label={uiText(locale, "Frais juge", "Judge fees")} value={formatCurrency(checkoutPreview.judgeFeeTotal, checkoutPreview.currency)} />
                <CheckoutFact label={uiText(locale, "Nouveau dossard", "New back number")} value={formatCurrency(checkoutPreview.backNumberFee, checkoutPreview.currency)} />
                <CheckoutFact label={uiText(locale, "Taxes estimées", "Estimated taxes")} value={formatCurrency(checkoutPreview.taxAmount, checkoutPreview.currency)} />
                <CheckoutFact emphasized label={uiText(locale, "Total estimé", "Estimated total")} value={formatCurrency(checkoutPreview.invoiceTotal, checkoutPreview.currency)} />
                <CheckoutFact
                  emphasized
                  label={uiText(locale, "Préautorisation", "Preauthorization")}
                  value={checkoutPreview.preauthRequired ? formatCurrency(checkoutPreview.preauthAmount, checkoutPreview.currency) : uiText(locale, "Manuelle", "Manual")}
                />
              </div>
              <div className="entry-preauth-consent">
                {checkoutPreview.preauthRequired && checkoutPreview.invoiceTotal > 0 ? (
                  <label className="checkbox-row">
                    <input checked={preauthAccepted} type="checkbox" onChange={(event) => setPreauthAccepted(event.target.checked)} />
                    <span>
                      <strong>{uiText(locale, "J’accepte la préautorisation selon les modalités du concours.", "I accept authorization under the show’s payment terms.")}</strong>
                      <small>{preauthorizationDetail(checkoutPreview, selectedShow, locale)}</small>
                    </span>
                  </label>
                ) : (
                  <InlineHealthMessage
                    value={{
                      tone: "info",
                      message: checkoutPreview.preauthRequired ? uiText(locale, "Si aucun autre frais n’est à régler dans le compte, cette inscription gratuite sera active dès sa confirmation.", "If no other account charges are due, this free entry becomes active upon confirmation.") : uiText(locale, "Ce concours utilise un paiement manuel pour les inscriptions.", "This show uses manual payment for entries."),
                    }}
                  />
                )}
              </div>
            </div>
          ) : (
            <p className="muted-line">{uiText(locale, "Aucune classe sélectionnée.", "No selected blocks.")}</p>
          )}
          <InlineHealthMessage value={submitMessage} />
          {selectedBlocked.map((evaluation) => (
            <InlineHealthMessage key={evaluation.classRecord.id}
              value={{tone: "error", message: `${entryClassLabel(evaluation.classRecord, locale)} — ${evaluation.message?.message ?? evaluation.nrhaMessage?.message ?? uiText(locale, "Cette classe n’est plus admissible.", "This class is no longer eligible.")}`}}
            />
          ))}
          {selectedNrhaFinalChecks.length ? (
            <InlineHealthMessage
              value={{
                tone: "info",
                message: uiText(locale, "Les blocks NRHA sélectionnées seront confirmées directement avec NRHA à l'enregistrement.", "Selected NRHA blocks will be confirmed directly with NRHA on save."),
              }}
            />
          ) : null}
          {requiresPreauthAcceptance && !preauthAccepted ? (
            <InlineHealthMessage
              value={{
                tone: "info",
                message: uiText(locale, "Accepte la préautorisation pour continuer.", "Accept preauthorization to continue."),
              }}
            />
          ) : null}
          <button className="primary-button" disabled={busy || !canCreate || (organization?.back_number_policy === "horse" && !backNumberSelection.ready)} type="button" onClick={handleSubmit}>
            <Plus size={18} />
            {busy
              ? nrhaVerifyBusy
                ? uiText(locale, "Validation NRHA...", "Checking NRHA...")
                : uiText(locale, "Création...", "Creating...")
              : uiText(locale, selectedClassIds.length > 1 ? "Confirmer les inscriptions" : "Confirmer l’inscription", selectedClassIds.length > 1 ? "Confirm entries" : "Confirm entry")}
          </button>
        </section>
      </div>
    </section>
  );
}

function evaluateClass({
  houseClassBlocked = false,
  houseClassChecking = false,
  blocks,
  contactExternalIdentifiers,
  classRecord,
  classes,
  entries,
  entryReadinessCanProceed,
  externalCredentialIssuers,
  horse,
  horseExternalIdentifiers,
  locale,
  nrhaResult,
  nrhaRiderRankings,
  organization,
  riderContact,
  selectedShow,
  staffLateEntry,
}: {
  houseClassBlocked?: boolean;
  houseClassChecking?: boolean;
  blocks: Block[];
  contactExternalIdentifiers: ContactExternalIdentifier[];
  classRecord: ClassRecord;
  classes: ClassRecord[];
  entries: Entry[];
  entryReadinessCanProceed: boolean;
  externalCredentialIssuers: ExternalCredentialIssuer[];
  horse: Horse | null;
  horseExternalIdentifiers: HorseExternalIdentifier[];
  locale: Locale;
  nrhaResult: NrhaEligibilityMessage | null;
  nrhaRiderRankings: NrhaRiderRanking[];
  organization: Organization | null;
  riderContact: Contact | null;
  selectedShow: Show | null;
  staffLateEntry?: boolean;
}): ClassEvaluation {
  const block = findById(blocks, classRecord.block_id) ?? null;
  const fee = classRecord.entry_fee ?? null;
  const deadlineReadiness = staffLateEntry
    ? { canProceed: true, message: block?.draw_prepared_at ? { tone: "info" as const, message: uiText(locale, "Inscription tardive autorisée par l'association.", "Late entry authorized by the association.") } : null }
    : buildEntryDeadlineReadiness(block, selectedShow, fee, organization?.currency ?? "CAD");
  const programLimitReadiness = buildEntryProgramLimitReadiness({
    classRecord,
    classes,
    entries,
    horse,
    ownerContact: horse ? null : null,
    riderContact,
  });
  const nrhaGate = buildClassEligibilityGateForEntry({
    block,
    contactExternalIdentifiers,
    classRecord,
    externalCredentialIssuers,
    horse,
    horseExternalIdentifiers,
    locale,
    nrhaRiderRankings,
    organization,
    resultMessage: nrhaResult,
    riderContact,
    show: selectedShow,
  });
  const message = !entryReadinessCanProceed
    ? { tone: "info" as const, message: uiText(locale, "Complète l'équipe avant de choisir cette classe.", "Complete the team before choosing this class.") }
    : !riderContact
      ? { tone: "info" as const, message: uiText(locale, "Choisis un cavalier avant de sélectionner cette classe.", "Choose a rider before selecting this class.") }
    : !deadlineReadiness.canProceed
      ? deadlineReadiness.message
      : !programLimitReadiness.canProceed
        ? programLimitReadiness.message
        : houseClassBlocked
          ? { tone: "error" as const, message: uiText(locale, "Le cavalier est inéligible à cette classe maison selon les règles de l’association.", "The rider is ineligible for this house class under the association’s rules.") }
          : houseClassChecking
            ? { tone: "info" as const, message: uiText(locale, "Vérification de l’éligibilité maison…", "Checking house class eligibility…") }
        : nrhaGate.message && !nrhaGate.canProceed && nrhaGate.message.tone === "error"
          ? nrhaGate.message
          : null;
  const currentNrhaResult = nrhaResult?.key === nrhaGate.key ? nrhaResult : null;
  const nrhaRequiresVerification = Boolean(nrhaGate.applies && nrhaGate.request && !currentNrhaResult);
  const canSelect = Boolean(
    horse &&
      riderContact &&
      entryReadinessCanProceed &&
      deadlineReadiness.canProceed &&
      programLimitReadiness.canProceed &&
      !houseClassBlocked && !houseClassChecking &&
      (!nrhaGate.applies || Boolean(nrhaGate.request)) &&
      (!nrhaGate.applies || nrhaGate.canProceed),
  );

  return {
    canSelect,
    block,
    classRecord,
    fee,
    message,
    nrhaMessage: nrhaGate.message,
    nrhaKey: nrhaGate.key,
    nrhaPending: nrhaRequiresVerification,
    nrhaRequest: nrhaGate.request ?? null,
    nrhaRequiresVerification,
    nrhaResult: currentNrhaResult,
    show: selectedShow,
  };
}

function buildShowbillBlocks({
  blocks,
  evaluations,
  showDayId,
}: {
  blocks: Block[];
  evaluations: ClassEvaluation[];
  showDayId: string | null;
}): ShowbillBlock[] {
  const blockClasses = blocks
    .filter((block) => block.show_day_id === showDayId && block.block_type === "competition")
    .sort(compareScheduleClasses);

  return blockClasses
    .map((block) => ({
      block,
      evaluations: evaluations.filter((evaluation) => evaluation.classRecord.block_id === block.id).sort(compareClassEvaluations),
    }))
    .filter((block) => block.evaluations.length);
}

function compareShowDays(a: ShowDay, b: ShowDay) {
  return a.sort_order - b.sort_order || a.day_date.localeCompare(b.day_date) || (a.day_number ?? 0) - (b.day_number ?? 0);
}

function compareClassEvaluations(a: ClassEvaluation, b: ClassEvaluation) {
  return (a.classRecord.code ?? "").localeCompare(b.classRecord.code ?? "") || a.classRecord.name.localeCompare(b.classRecord.name);
}

function uniqueClassEvaluations(evaluations: ClassEvaluation[]) {
  const seen = new Set<string>();

  return evaluations.filter((evaluation) => {
    if (seen.has(evaluation.classRecord.id)) {
      return false;
    }

    seen.add(evaluation.classRecord.id);
    return true;
  });
}

function riderAgeOnJan1ForShow(contact: Contact | null, show: Show | null) {
  return ageOnJan1FromDate(contact?.date_of_birth ?? null, show?.start_date ?? null);
}

function horseAgeOnJan1ForShow(horse: Horse | null, show: Show | null) {
  if (!horse || !show?.start_date) {
    return null;
  }

  const showYear = Number(show.start_date.slice(0, 4));
  const birthYear = horse.birth_year ?? birthYearFromDateValue(horse.date_of_birth);

  if (!Number.isInteger(showYear) || !birthYear) {
    return null;
  }

  const age = showYear - birthYear;
  return age >= 0 ? age : null;
}

function ageOnJan1FromDate(dateOfBirth: string | null, showDate: string | null) {
  if (!dateOfBirth || !showDate) {
    return null;
  }

  const referenceDate = `${showDate.slice(0, 4)}-01-01`;
  const [birthYear, birthMonth, birthDay] = dateOfBirth.split("-").map(Number);
  const [referenceYear, referenceMonth, referenceDay] = referenceDate.split("-").map(Number);

  if (![birthYear, birthMonth, birthDay, referenceYear, referenceMonth, referenceDay].every(Number.isFinite)) {
    return null;
  }

  let age = referenceYear - birthYear;

  if (referenceMonth < birthMonth || (referenceMonth === birthMonth && referenceDay < birthDay)) {
    age -= 1;
  }

  return age >= 0 ? age : null;
}

function NrhaBulkSummaryLine({ locale, summary }: { locale: Locale; summary: NrhaBulkSummary | null }) {
  if (!summary) {
    return null;
  }

  const statusLabel =
    summary.status === "checking"
      ? uiText(locale, "Validation NRHA des journées", "Checking NRHA across show days")
      : summary.status === "error"
        ? uiText(locale, "Validation NRHA incomplète", "NRHA validation incomplete")
        : uiText(locale, "Validation NRHA des journées prête", "NRHA checks across show days are ready");
  const resultLabel =
    summary.status === "complete"
      ? uiText(
          locale,
          `${summary.eligible} admissible${summary.eligible === 1 ? "" : "s"}, ${summary.blocked} refusée${summary.blocked === 1 ? "" : "s"}`,
          `${summary.eligible} eligible, ${summary.blocked} refused`,
        )
      : summary.message ?? uiText(locale, "validation automatique en cours", "automatic validation in progress");

  return (
    <p className={`entry-nrha-summary ${summary.status}`}>
      <ShieldCheck size={14} />
      <span>
        {statusLabel}: {summary.requested} {uiText(locale, "requête", "request")}{summary.requested === 1 ? "" : "s"} NRHA · {resultLabel}
      </span>
    </p>
  );
}

type EntryCheckoutLine = {
  evaluation: ClassEvaluation;
  fee: {
    base: number;
    isLate: boolean;
    lateFee: number;
    lateFeePercent: number;
    total: number;
  };
};

type EntryCheckoutPreview = {
  backNumberFee: number;
  currency: string;
  entryBaseSubtotal: number;
  entrySubtotal: number;
  invoiceSubtotal: number;
  invoiceTotal: number;
  judgeFeeTotal: number;
  lateFeeTotal: number;
  lines: EntryCheckoutLine[];
  preauthAmount: number;
  preauthRequired: boolean;
  taxAmount: number;
  taxRate: number;
};

function buildEntryCheckoutPreview({
  evaluations,
  organization,
  show,
  backNumberFee = 0,
}: {
  evaluations: ClassEvaluation[];
  organization: Organization | null;
  show: Show | null;
  backNumberFee?: number;
}): EntryCheckoutPreview {
  const currency = show?.default_currency || organization?.currency || "CAD";
  const taxRate = show?.tax_rate ?? organization?.tax_rate ?? 0;
  const lines = evaluations.map((evaluation) => ({
    evaluation,
    fee: entryFeePreview(evaluation),
  }));
  const entryBaseSubtotal = roundMoney(lines.reduce((total, line) => total + line.fee.base, 0));
  const lateFeeTotal = roundMoney(lines.reduce((total, line) => total + line.fee.lateFee, 0));
  const entrySubtotal = roundMoney(lines.reduce((total, line) => total + line.fee.total, 0));
  const judgeFeeTotal = roundMoney(buildJudgeFeePreviewLines(lines).reduce((total, line) => total + line.amount, 0));
  const invoiceSubtotal = roundMoney(entrySubtotal + judgeFeeTotal + backNumberFee);
  const taxAmount = roundMoney(invoiceSubtotal * (taxRate / 100));
  const invoiceTotal = roundMoney(invoiceSubtotal + taxAmount);
  const preauthRequired = show?.entry_payment_policy === "card_on_file_preauth";
  const marginPercent = preauthRequired && show?.entry_preauth_amount_strategy === "entry_balance_with_margin" ? show.entry_preauth_margin_percent ?? 0 : 0;
  const preauthAmount = preauthRequired ? roundMoney(invoiceTotal * (1 + marginPercent / 100)) : 0;

  return {
    backNumberFee,
    currency,
    entryBaseSubtotal,
    entrySubtotal,
    invoiceSubtotal,
    invoiceTotal,
    judgeFeeTotal,
    lateFeeTotal,
    lines,
    preauthAmount,
    preauthRequired,
    taxAmount,
    taxRate,
  };
}

function entryFeePreview(evaluation: ClassEvaluation): EntryCheckoutLine["fee"] {
  const base = evaluation.fee ?? 0;
  const closeValue = evaluation.show?.entry_deadline_mode === "show"
    ? evaluation.show.entries_close_at
    : evaluation.block?.entries_close_at;
  const closeDate = closeValue ? new Date(closeValue) : null;
  const isLate = Boolean(closeDate && Date.now() > closeDate.getTime());
  const lateFeePercent = isLate ? evaluation.show?.late_entry_fee_percent ?? 50 : 0;
  const lateFee = isLate ? roundMoney(base * (lateFeePercent / 100)) : 0;

  return {
    base,
    isLate,
    lateFee,
    lateFeePercent,
    total: roundMoney(base + lateFee),
  };
}

function buildJudgeFeePreviewLines(lines: EntryCheckoutLine[]) {
  const groups = new Map<string, EntryCheckoutLine[]>();

  for (const line of lines) {
    if (!line.evaluation.block) {
      continue;
    }

    const current = groups.get(line.evaluation.block.id) ?? [];
    current.push(line);
    groups.set(line.evaluation.block.id, current);
  }

  return [...groups.values()]
    .map((group) =>
      [...group].sort((a, b) => b.fee.base - a.fee.base || a.evaluation.classRecord.name.localeCompare(b.evaluation.classRecord.name))[0],
    )
    .filter((line): line is EntryCheckoutLine => Boolean(line && (line.evaluation.classRecord.judge_fee ?? 0) > 0))
    .map((line) => ({
      amount: line.evaluation.classRecord.judge_fee ?? 0,
      line,
    }));
}

function roundMoney(value: number) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function preauthorizationDetail(preview: EntryCheckoutPreview, show: Show | null, locale: Locale) {
  const preauthTime = showClock(show?.entry_preauth_time, "08:00");
  const settlementTime = showClock(show?.entry_settlement_due_time, "14:00");
  const marginLabel =
    show?.entry_preauth_amount_strategy === "entry_balance_with_margin" && Number(show.entry_preauth_margin_percent ?? 0) > 0
      ? uiText(locale, `Inclut une marge de ${show.entry_preauth_margin_percent}%.`, `Includes a ${show.entry_preauth_margin_percent}% margin.`)
      : uiText(locale, "Montant basé sur le solde estimé.", "Amount based on the estimated balance.");

  return uiText(
    locale,
    `${formatCurrency(preview.preauthAmount, preview.currency)} à préautoriser à partir de ${preauthTime}; encaissement distinct prévu vers ${settlementTime}. ${marginLabel}`,
    `${formatCurrency(preview.preauthAmount, preview.currency)} to authorize from ${preauthTime}; separate capture is planned around ${settlementTime}. ${marginLabel}`,
  );
}

function showClock(value: string | null | undefined, fallback: string) {
  return (value || fallback).slice(0, 5);
}

function ProfileFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="entry-profile-fact">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function CheckoutFact({ emphasized = false, label, value }: { emphasized?: boolean; label: string; value: string }) {
  return (
    <div className={`entry-checkout-fact${emphasized ? " emphasized" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export { EntryForm };
