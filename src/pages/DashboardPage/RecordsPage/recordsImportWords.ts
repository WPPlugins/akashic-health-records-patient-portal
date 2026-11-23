import type { ImportKind, ImportLimit, UncertainMark } from "../../../services/RecordsService.tsx";
import { formatDate, formatDateTime } from "../../../utils/dateUtils";

export const KIND_LABEL: Record<ImportKind, string> = {
  AllergyIntolerance: "Allergy",
  Condition: "Condition",
  // Use and orders are different facts: an outside order is not proof the patient takes the medication.
  MedicationStatement: "Medication use",
  MedicationRequest: "Medication order",
  Immunization: "Immunization",
  Observation: "Result",
  Procedure: "Procedure",
};

export const FIELD_LABEL: Record<"text" | "date" | "dosage" | "value" | "reaction", string> = {
  text: "Name",
  date: "Date as written",
  dosage: "Directions",
  value: "Reading",
  reaction: "Reaction",
};

/** How each thing a person must check is named in "I checked ... against the original". */
export const MARK_LABEL: Record<UncertainMark, string> = {
  text: "the name",
  date: "the date",
  dosage: "the directions",
  value: "the reading",
  reaction: "the reaction",
  recognition: "a hard-to-read line",
  assertion: "whether it is present",
};

/** What the original could not establish, said as it is written on the chart. */
const LIMIT_LABEL: Record<ImportLimit, string> = {
  "prescriber-unavailable": "Prescriber name unavailable in received record",
  "security-label-unread": "The received record carries a security label this chart does not recognize. It was not applied; check the original before adding.",
};

/** A limit this screen has no words for is still said, never left blank. */
export const limitLabel = (limit: string): string =>
  Object.prototype.hasOwnProperty.call(LIMIT_LABEL, limit)
    ? (LIMIT_LABEL as Record<string, string>)[limit]
    : "The received record has a limitation this screen cannot describe. Check the original before adding.";

const ACT_CODE = "http://terminology.hl7.org/CodeSystem/v3-ActCode";
const SHARE_RESTRICTION = "https://akashic.health/fhir/CodeSystem/share-restriction";
const RESTRICTION_LABEL: Record<string, string> = {
  [ACT_CODE + "|PSYTHPN"]: "psychotherapy note",
  [ACT_CODE + "|42CFRPart2"]: "substance use treatment program record",
  [ACT_CODE + "|ETH"]: "substance use information",
  [ACT_CODE + "|PSY"]: "mental health information",
  [ACT_CODE + "|SEX"]: "sexual and reproductive health information",
  [SHARE_RESTRICTION + "|sud-counseling-note"]: "substance use counseling note",
};

/** The restrictions the chart keeps from the received record, named as what they protect. */
export function restrictionNote(restrictions: { system: string; code: string }[] | undefined): string | undefined {
  if (!restrictions?.length) return undefined;
  const names = [...new Set(restrictions.map((label) => RESTRICTION_LABEL[label.system + "|" + label.code] ?? "a sharing restriction"))];
  return "Restrictions marked on the received record: " + names.join(", ") + ".";
}

// Unmatched does not establish that the source omits the value.
export const unmatchedNote = (mark: UncertainMark): string =>
  MARK_LABEL[mark].replace(/^the /, "The ") + " could not be matched to this item in the original. Check the quoted line, then enter what it says with Correct, or leave it out of this entry.";

/** Leaving such a value out is staff's own choice for the entry, not a statement about the original. */
export const leaveOutLabel = (mark: UncertainMark): string => "Leave " + MARK_LABEL[mark] + " out of this entry";

export const SEPARATOR = " " + String.fromCharCode(183) + " ";

/** What an item the source records as not so is called: for an order, an order not to give it. */
export const absentNote = (kind: ImportKind): string => (kind === "MedicationRequest" ? " (ordered not to give)" : " (recorded as not present)");

/** A line of the original as read, in typographic quotes. */
export const quoted = (text: string): string => String.fromCharCode(8220) + text + String.fromCharCode(8221);

const plural = (count: number, one: string, many: string) => count + " " + (count === 1 ? one : many);

/** What an import left out, said plainly so nobody takes the list for the whole record. */
export function leftOut(counts: { skipped: Record<string, number>; droppedUngrounded: number; truncated: boolean } | undefined): string[] {
  if (!counts) return [];
  const notes: string[] = [];
  const skipped = Object.entries(counts.skipped);
  if (skipped.length) {
    notes.push("Not offered here, read the original for these: " + skipped.map(([kind, count]) => plural(count, kind, kind)).join(", ") + ".");
  }
  if (counts.droppedUngrounded) notes.push(plural(counts.droppedUngrounded, "item", "items") + " could not be traced to a line and are not shown.");
  if (counts.truncated) notes.push("Only part of the original could be read. Check the rest by hand.");
  return notes;
}

/** The system a structured item came from, by its host; the item's own record number means nothing to staff. */
export function structuredSource(item: string | undefined): string | undefined {
  const match = item ? /^https:\/\/([^/?#\s]+)\/(?:[^?#\s]*\/)?[A-Z][A-Za-z]+\/[A-Za-z0-9\-.]{1,64}$/.exec(item) : null;
  return match ? "From " + match[1] : undefined;
}

/** A recorded date as people read it, with its time when it has one. A year or year and month stays as given. */
export function shownDate(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value);
  if (/^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value))) return formatDateTime(value);
  return value;
}

/**
 * A saved change whose activity log note (or, for filed records, the note of where they came from) was not confirmed.
 * The note may have saved anyway; the change itself is saved and shows in History, and only the note is retried.
 */
export const owedWords = (steps: readonly string[]): string => {
  const logNotes = steps.filter((step) => step !== "provenance").length;
  const what = logNotes === steps.length
    ? (logNotes === 1 ? "We couldn't confirm its note in the activity log." : "We couldn't confirm " + logNotes + " notes in the activity log.")
    : "We couldn't confirm the note of where these records came from.";
  return (steps.length === 1 ? "Your change is saved. " : "Your changes are saved. ") + what + " Try again so the log is complete.";
};

export const owedStepWords = (step: string): string => step === "provenance" ? "Where these records came from" : "Activity log note";

export const FINISH_OWED = "Try again";

const HISTORY_WORDS: Record<string, string> = {
  create: "Request logged",
  claim: "Started working it",
  "release-claim": "Stopped working it",
  "update-details": "Details changed",
  "match-patient": "Patient matched",
  start: "Work started",
  cancel: "Cancelled",
  "pin-manifest": "Records to send chosen",
  approve: "Approved to send",
  dispatch: "Sent",
  "record-delivery": "Delivery recorded",
  "send-request": "Marked as sent",
  "attach-intake": "Records received",
  "finish-review": "Review finished",
  file: "Filed to the chart",
};

/** A step in a request's history, in words. */
export const historyWords = (action: string): string => HISTORY_WORDS[action] ?? action.replace(/-/g, " ");
