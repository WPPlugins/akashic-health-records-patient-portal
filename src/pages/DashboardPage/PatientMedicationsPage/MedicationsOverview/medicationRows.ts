import type { MedicationRequest, MedicationStatement } from "fhir/r4";
import { formatDate, formatMonthYear, formatShortDate } from "../../../../utils/dateUtils";
import { createdAtOrganization } from "../../../../utils/createdAtOrganization";
import { fhirCalendarDate } from "../../../../utils/practiceTimezone";

/**
 * One line on the patient's medication list.
 *
 * A PRESCRIPTION AND A DECLARATION LAND ON THE SAME LIST, and the row says which it is. The
 * approved deck: "what you are actually taking is the answer a doctor needs - but every row says
 * which it is." Keeping them in one shape here is what stops the page branching on resource type.
 */
export type MedicationRow = {
  id: string;
  name: string;
  schedule?: string;
  /** Who put them on it, or when they told us. */
  provenance: string;
  /**
 * The practice the row came from, shown beside the prescriber.
 *
 * Spencer, 2026-08-29: wherever a practitioner is named, the organization is named with them - a
 * patient can hold clinicians at several practices, and the name alone does not say which.
 */
  organization?: string;
  /** True when the patient (or someone acting for them) declared it themselves. */
  own: boolean;
  stopped: boolean;
  /** The practice's id, whose calendar a fill-by instant is read on. */
  organizationId?: string;
  /**
   * `dispenseRequest.validityPeriod.end`: the last day the prescription can be filled. It says nothing
   * about how much medicine is left, so it is never shown as days left.
   */
  validUntil?: string;
};

export type MedicationLists = {
  takingNow: MedicationRow[];
  stopped: MedicationRow[];
  prescribedCount: number;
  ownCount: number;
  /** Statements the care team recorded: neither a prescription nor something the patient told us. */
  recordedCount: number;
};

/** A row nobody should read: entered in error, or a prescription still being written. */
const isHidden = (status?: string) => status === "entered-in-error" || status === "draft";

/** Everything that is not still being taken. `not-taken` belongs here: it is a declaration that ended. */
const STOPPED = new Set(["stopped", "completed", "cancelled", "not-taken"]);

const nameOf = (concept: { text?: string; coding?: Array<{ display?: string }> } | undefined) =>
  concept?.text?.trim() || concept?.coding?.[0]?.display?.trim() || "";

const pastTense = (schedule: string | undefined, stopped: boolean) =>
  stopped && schedule ? `Was ${schedule.charAt(0).toLowerCase()}${schedule.slice(1)}` : schedule;

const requestRow = (request: MedicationRequest): MedicationRow | null => {
  if (isHidden(request.status) || !request.id) return null;

  const prescriber = request.requester?.display?.trim();
  const stopped = STOPPED.has(request.status ?? "");
  // Spencer 2026-09-01: a prescription is one written "within an encounter in our system", so the row names the visit.
  const visit = request.encounter ? formatShortDate(request.authoredOn) : "";
  const who = prescriber
    ? `${stopped ? "Stopped by" : "Prescribed by"} ${prescriber}`
    : stopped
      ? "Stopped"
      : "Prescribed for you";

  return {
    id: `request-${request.id}`,
    name: nameOf(request.medicationCodeableConcept) || "Prescription",
    schedule: pastTense(request.dosageInstruction?.[0]?.text?.trim(), stopped),
    provenance: visit && !stopped ? `${who} · visit on ${visit}` : who,
    organization: createdAtOrganization(request).name,
    organizationId: createdAtOrganization(request).id,
    own: false,
    stopped,
    validUntil: request.dispenseRequest?.validityPeriod?.end,
  };
};

/**
 * Who told us, read from `informationSource`.
 *
 * The server stamps Patient/ or RelatedPerson/ on a statement the patient side writes and leaves it
 * unset on one staff record, so an unset source is the care team's, never the patient's.
 */
const authorOf = (statement: MedicationStatement): "patient" | "family" | "care-team" => {
  const reference = statement.informationSource?.reference ?? "";
  if (reference.startsWith("Patient/")) return "patient";
  if (reference.startsWith("RelatedPerson/")) return "family";
  return "care-team";
};

const statementRow = (statement: MedicationStatement): MedicationRow | null => {
  if (isHidden(statement.status) || !statement.id) return null;

  const stopped = STOPPED.has(statement.status);
  const author = authorOf(statement);
  const added = formatMonthYear(statement.dateAsserted);
  const stoppedOn = formatDate(statement.dateAsserted);
  const reason = statement.statusReason?.[0]?.text?.trim() || statement.note?.[0]?.text?.trim();

  const subject = author === "patient"
    ? "You"
    : author === "family"
      ? statement.informationSource?.display?.trim() || "Someone caring for you"
      : "";

  // The reason is kept because the deck asks for it by name: stopping "keeps the date and the reason".
  const provenance = author === "care-team"
    ? stopped
      ? ["Stopped", stoppedOn, "recorded by your care team"].filter(Boolean).join(" · ")
      : ["Recorded by your care team", added].filter(Boolean).join(" · ")
    : stopped
      ? [stoppedOn ? `${subject} stopped this on ${stoppedOn}` : `${subject} stopped this`, reason].filter(Boolean).join(" - ")
      : [`${subject} added this`, added].filter(Boolean).join(" · ");

  return {
    id: `statement-${statement.id}`,
    name: nameOf(statement.medicationCodeableConcept) || (author === "care-team" ? "A medicine" : "A medicine you added"),
    schedule: pastTense(statement.dosage?.[0]?.text?.trim(), stopped),
    provenance,
    organization: createdAtOrganization(statement).name,
    own: author !== "care-team",
    stopped,
  };
};

/**
 * The two lists the page renders, and the counts above the first one.
 *
 * MedicationAdministration is deliberately absent: a dose given in the room belongs to the visit
 * that gave it, and the page says so in words rather than by quietly omitting it.
 */
export const buildMedicationLists = (
  requests: readonly MedicationRequest[] | undefined,
  statements: readonly MedicationStatement[] | undefined,
): MedicationLists => {
  const requestRows = (requests ?? []).map(requestRow).filter((row): row is MedicationRow => row !== null);
  const statementRows = (statements ?? []).map(statementRow).filter((row): row is MedicationRow => row !== null);
  const rows = [...requestRows, ...statementRows];
  const takingNow = rows.filter((row) => !row.stopped);

  return {
    takingNow,
    stopped: rows.filter((row) => row.stopped),
    prescribedCount: requestRows.filter((row) => !row.stopped).length,
    ownCount: takingNow.filter((row) => row.own).length,
    recordedCount: statementRows.filter((row) => !row.stopped && !row.own).length,
  };
};

/** "4 · 2 prescribed, 2 you added" - the count line the deck puts beside the heading. */
export const takingNowSummary = ({ takingNow, prescribedCount, ownCount, recordedCount }: MedicationLists): string =>
  `${takingNow.length} · ${prescribedCount} prescribed, ${ownCount} you added`
  + (recordedCount > 0 ? `, ${recordedCount} from your care team` : "");

/**
 * The fill deadline, read on the practice's calendar; nothing once it has passed. No renewal wording:
 * nothing we read records a renewal request, and `priorPrescription` marks a replacement.
 */
export const fillByLine = (
  row: Pick<MedicationRow, "validUntil" | "stopped" | "own">,
  today: string,
  zone: string,
): string | undefined => {
  if (row.stopped || row.own || !row.validUntil) return undefined;
  const lastDay = fhirCalendarDate(row.validUntil, zone);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || lastDay < today) return undefined;
  return `Prescription can be filled until ${formatDate(lastDay)}`;
};
