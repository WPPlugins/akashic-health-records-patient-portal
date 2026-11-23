import type { FhirResource } from "fhir/r4";
import { mixedAllergyName } from "../allergyPlaceholder";

/** What a held-back record is, in the words the chart uses for one of its kind. */
const TYPE_WORD: Record<string, string> = {
  Condition: "Problem",
  AllergyIntolerance: "Allergy",
  MedicationStatement: "Medication",
  MedicationRequest: "Prescription",
  Immunization: "Vaccine",
  Observation: "Result",
  DiagnosticReport: "Report",
  Procedure: "Procedure",
  Encounter: "Visit",
  ClinicalImpression: "Visit note",
  DocumentReference: "Document",
  CarePlan: "Care plan",
  ServiceRequest: "Order",
};

export const typeWord = (resourceType: string): string => TYPE_WORD[resourceType] ?? resourceType;

type Concept = { text?: string; coding?: Array<{ display?: string }> } | undefined;
const said = (concept: Concept): string | undefined => concept?.text?.trim() || concept?.coding?.find((c) => c.display?.trim())?.display?.trim();
const day = (value: unknown): string | undefined => (typeof value === "string" && value.length >= 10 ? value.slice(0, 10) : undefined);

/** The name staff know a record by, or undefined when it carries none. */
export function recordName(resource: FhirResource): string | undefined {
  const r = resource as unknown as Record<string, unknown>;
  switch (resource.resourceType) {
    case "AllergyIntolerance":
      return mixedAllergyName(resource) ?? said(resource.code);
    case "Immunization":
      return said(r.vaccineCode as Concept);
    case "MedicationRequest":
    case "MedicationStatement":
      return said(r.medicationCodeableConcept as Concept) ?? (r.medicationReference as { display?: string } | undefined)?.display;
    case "Encounter": {
      const what = said((r.type as Concept[] | undefined)?.[0]) ?? said(r.serviceType as Concept) ?? said((r.reasonCode as Concept[] | undefined)?.[0]);
      const when = day((r.period as { start?: string } | undefined)?.start);
      return [what, when].filter(Boolean).join(", ") || undefined;
    }
    case "ClinicalImpression":
      return (r.description as string | undefined)?.trim() || said(r.code as Concept) || (day(r.date) ? `Note of ${day(r.date)}` : undefined);
    case "DocumentReference":
      return (r.description as string | undefined)?.trim() || said(r.type as Concept)
        || (r.content as Array<{ attachment?: { title?: string } }> | undefined)?.[0]?.attachment?.title;
    case "CarePlan":
      return (r.title as string | undefined)?.trim() || said((r.category as Concept[] | undefined)?.[0]);
    default:
      return said(r.code as Concept);
  }
}

const EVIDENCE = "https://akashichealthrecords.com/fhir/extensions/share-origin-evidence";

/** What the person who saved the record's latest version said about where it came from. */
export function statedSource(resource: FhirResource): "my-own-entry" | "from-elsewhere" | undefined {
  const entries = ((resource as { extension?: Array<{ url?: string; extension?: Array<{ url?: string; valueCode?: string; valueDateTime?: string }> }> }).extension ?? [])
    .filter((e) => e.url === EVIDENCE)
    .map((e) => Object.fromEntries((e.extension ?? []).map((p) => [p.url, p.valueCode ?? p.valueDateTime])));
  const latest = entries.sort((a, b) => String(a.recordedAt ?? "").localeCompare(String(b.recordedAt ?? ""))).pop();
  return latest?.assertion === "my-own-entry" || latest?.assertion === "from-elsewhere" ? latest.assertion as "my-own-entry" | "from-elsewhere" : undefined;
}

// The server's reasons (recordsManifest.ts, recordsDisposition.ts), each said for staff. Its exact strings.
const ORIGIN_UNSETTLED = /^classification-unresolved: the record has origin \S+, whose program status is not established$/;
type Words = [one: string, many: string];
const PLAIN: Array<[RegExp, ...Words]> = [
  [/^draft: /, "The visit note isn't finished.", "The visit notes aren't finished."],
  [/^restricted: psychotherapy notes/, "Psychotherapy notes need the patient's written permission, which can't be attached here yet.", "Psychotherapy notes need the patient's written permission, which can't be attached here yet."],
  [/^restricted: Part 2 substance use records/, "Substance use treatment records need the patient's written consent, which can't be attached here yet.", "Substance use treatment records need the patient's written consent, which can't be attached here yet."],
  [/^restricted: the record is from a Part 2 program$/, "It was made in this practice's substance use treatment program, which needs the patient's written consent.", "They were made in this practice's substance use treatment program, which needs the patient's written consent."],
  [/^restricted: the record carries a release restriction$/, "It is marked not to be shared.", "They are marked not to be shared."],
  [/^sensitive: /, "It holds sensitive information that needs extra permission to share.", "They hold sensitive information that needs extra permission to share."],
  [/^inseparable: /, "Akashic can't separate its parts safely, so it isn't shared.", "Akashic can't separate their parts safely, so they aren't shared."],
  [/^classification-unresolved: the record has no recorded origin$/, "Akashic has no note of where it came from.", "Akashic has no note of where they came from."],
  [/^classification-unresolved: the record has conflicting origins$/, "Akashic has conflicting notes about where it came from.", "Akashic has conflicting notes about where they came from."],
  [/^classification-unresolved: the record does not name the one practice/, "Akashic can't tell which practice made it.", "Akashic can't tell which practice made them."],
  [/^classification-unresolved: the recording practice's program declaration could not be read$/, "Akashic couldn't read this practice's program answer. Build the packet again.", "Akashic couldn't read this practice's program answer. Build the packet again."],
  [/^classification-unresolved: the recording practice's program declaration does not allow/, "This practice's program answer doesn't allow sharing its records yet.", "This practice's program answer doesn't allow sharing its records yet."],
  [/^known to be outside this practice$/, "It came from outside this practice, and this request is for this practice's records.", "They came from outside this practice, and this request is for this practice's records."],
  [/^practice association not established$/, "Akashic can't confirm it belongs to this practice's records.", "Akashic can't confirm they belong to this practice's records."],
  [/^the record has no version to pin$/, "Akashic couldn't read which version of it to send.", "Akashic couldn't read which version of them to send."],
];

/**
 * Why a record is held back, for staff, said for one record and for several. An unsettled source is said by what
 * the person who saved it stated; the server's reason alone cannot tell an outside record from an unconfirmed own entry.
 */
function heldBackWords(reason: string | undefined, stated?: "my-own-entry" | "from-elsewhere", wasRead = true): Words {
  const text = reason ?? "";
  if (ORIGIN_UNSETTLED.test(text)) {
    if (stated === "from-elsewhere") return ["It came from another record or person, so Akashic can't share it.", "They came from another record or person, so Akashic can't share them."];
    if (stated === "my-own-entry") return ["Saved as this practice's own work, but Akashic couldn't confirm it can be shared.", "Saved as this practice's own work, but Akashic couldn't confirm they can be shared."];
    return wasRead ? ["Akashic has no note of where it came from.", "Akashic has no note of where they came from."]
      : ["Akashic couldn't confirm where it came from.", "Akashic couldn't confirm where they came from."];
  }
  const found = PLAIN.find(([pattern]) => pattern.test(text));
  const plain = text || "Akashic did not say why.";
  return found ? [found[1], found[2]] : [plain, plain];
}

export const heldBackWhy = (reason: string | undefined, stated?: "my-own-entry" | "from-elsewhere", wasRead = true): string =>
  heldBackWords(reason, stated, wasRead)[0];

export interface HeldBackRead { name?: string; stated?: "my-own-entry" | "from-elsewhere" }
export interface HeldBackItem { key: string; type: string; name?: string }
export interface HeldBackGroup { why: string; whyMany: string; items: HeldBackItem[] }

/** Every record left out, grouped by why, each named where its read gave a name. */
export function heldBackGroups(
  items: ReadonlyArray<{ resourceType: string; id: string; disposition: string; dispositionReason?: string }>,
  read: ReadonlyMap<string, HeldBackRead>,
): HeldBackGroup[] {
  const groups = new Map<string, { whyMany: string; items: HeldBackItem[] }>();
  for (const item of items) {
    if (item.disposition === "include") continue;
    const key = `${item.resourceType}/${item.id}`;
    const found = read.get(key);
    const [why, whyMany] = heldBackWords(item.dispositionReason, found?.stated, found !== undefined);
    const group = groups.get(why) ?? { whyMany, items: [] };
    group.items.push({ key, type: typeWord(item.resourceType), ...(found?.name ? { name: found.name } : {}) });
    groups.set(why, group);
  }
  return [...groups].map(([why, group]) => ({ why, ...group })).sort((a, b) => b.items.length - a.items.length);
}

const plural = (word: string): string => (/[^aeiou]y$/.test(word) ? word.slice(0, -1) + "ies" : word + "s");

/** The records of a group staff cannot open, counted by kind: "1 allergy and 2 problems". */
export function unnamedCount(items: ReadonlyArray<HeldBackItem>): string | undefined {
  const counts = new Map<string, number>();
  for (const item of items) if (!item.name) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  const parts = [...counts].map(([type, n]) => `${n} ${n === 1 ? type.toLowerCase() : plural(type.toLowerCase())}`);
  return parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0];
}

/** A reason said after a colon: "it came from ...", while "Akashic ..." keeps its capital. */
export const afterColon = (why: string): string => (why.startsWith("Akashic") ? why : why.charAt(0).toLowerCase() + why.slice(1));
