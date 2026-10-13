import type { ImportKind, UncertainMark } from "../../../services/RecordsService.tsx";

export const KIND_LABEL: Record<ImportKind, string> = {
  AllergyIntolerance: "Allergy",
  Condition: "Condition",
  MedicationStatement: "Medication",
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

export const SEPARATOR = " " + String.fromCharCode(183) + " ";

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
