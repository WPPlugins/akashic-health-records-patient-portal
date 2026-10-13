import type { RecordsCategory, RecordsManifestSummary } from "../../../services/RecordsReleaseService.tsx";

// The server's coverage registry decides what a packet holds; these are its labels, and the categories a release offers.
export const CATEGORY_LABEL: Record<RecordsCategory, string> = {
  Condition: "Problems and diagnoses",
  AllergyIntolerance: "Allergies and intolerances",
  MedicationStatement: "Medications taken",
  MedicationRequest: "Prescriptions",
  Immunization: "Immunizations",
  Observation: "Vitals and results",
  DiagnosticReport: "Diagnostic reports",
  Procedure: "Procedures",
  Encounter: "Visits",
  ClinicalImpression: "Visit notes",
  DocumentReference: "Documents",
  CarePlan: "Care plans",
  ServiceRequest: "Orders",
  Communication: "Clinical messages",
  Consent: "Consent documents",
};

export const OFFERED: RecordsCategory[] = [
  "Condition", "AllergyIntolerance", "MedicationStatement", "MedicationRequest", "Immunization", "Observation",
  "DiagnosticReport", "Procedure", "Encounter", "ClinicalImpression", "DocumentReference", "CarePlan",
];

export const NOT_OFFERED_NOTE = "Orders, clinical messages and consent documents are not part of a release yet. A document's file goes in only once it has passed its malware check; any file left out is named with the reason.";

export interface CategoryLine {
  category: RecordsCategory;
  label: string;
  included: number;
  withheld: number;
  unavailable: number;
  status: RecordsManifestSummary["categories"][number]["status"];
  reason?: string;
}

/** One line per category the packet was built from, counting what it holds and what it leaves out. */
export const categoryLines = (manifest: RecordsManifestSummary): CategoryLine[] =>
  manifest.categories.map((c) => {
    const items = manifest.items.filter((item) => item.resourceType === c.category);
    return {
      category: c.category,
      label: CATEGORY_LABEL[c.category] ?? c.category,
      included: items.filter((item) => item.disposition === "include").length,
      withheld: items.filter((item) => item.disposition === "withheld").length,
      unavailable: items.filter((item) => item.disposition === "unavailable").length,
      status: c.status,
      reason: c.reason,
    };
  });

/** Why items were left out, each reason once with how many it covers. Shown to staff only, never in the packet. */
export const leftOutReasons = (manifest: RecordsManifestSummary): Array<{ reason: string; count: number }> => {
  const counts = new Map<string, number>();
  for (const item of manifest.items) {
    if (item.disposition === "include") continue;
    const reason = item.dispositionReason ?? "not decided";
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  return [...counts].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count);
};
