import type { OrderableRow } from "../../../../hooks/useDiagnosticCatalogue";
import type { ResultObservationInput } from "../../../../hooks/useRecordDiagnosticResult";
import type { DiagnosticOrderKind } from "../../../../utils/diagnosticOrderQueue";

const LOINC_SYSTEM = "http://loinc.org";

const fold = (value: string) => value.trim().toLowerCase().replace(/ae/g, "e");

const seed = (row: OrderableRow): ResultObservationInput[] | undefined => {
  const analytes = row.analytes?.filter((analyte) => analyte.name?.trim());
  if (!analytes?.length) return undefined;
  return analytes.map((analyte) => ({
    ...(analyte.code ? { code: analyte.code } : {}),
    name: analyte.name!.trim(),
    value: "",
    ...(analyte.unit ? { unit: analyte.unit } : {}),
  }));
};

/** One match seeds; several equally ranked matches are no match. */
const take = (candidates: OrderableRow[]): { done: true; rows: ResultObservationInput[] | undefined } | { done: false } => {
  if (candidates.length === 0) return { done: false };
  if (candidates.length > 1) return { done: true, rows: undefined };
  return { done: true, rows: seed(candidates[0]) };
};

export const measurementsFromCatalogue = (
  test: string | undefined,
  kind: DiagnosticOrderKind | undefined,
  orderables: OrderableRow[],
  testCode?: string,
  testCodeSystem?: string,
): ResultObservationInput[] | undefined => {
  if (kind === "imaging" || !test?.trim()) return undefined;
  const needle = fold(test);
  // A LOINC long name puts its qualifiers in brackets: "Potassium [Moles/volume] in Serum or Plasma".
  const core = needle.split(" [")[0].trim();
  const codeNeedle = testCode?.trim().toLowerCase();
  const labs = orderables.filter((orderable) => orderable.kind !== "imaging");
  const systemOf = (orderable: OrderableRow) => orderable.codeSystem?.trim() || LOINC_SYSTEM;

  // Exact code, in the same vocabulary. A CPT or local code that happens to spell a LOINC is not that LOINC.
  if (codeNeedle && testCodeSystem) {
    const coded = take(labs.filter((orderable) =>
      orderable.testCode?.trim().toLowerCase() === codeNeedle && systemOf(orderable) === testCodeSystem));
    if (coded.done) return coded.rows;
  }

  // A LOINC order is never matched by name to a test whose own LOINC says it is something else.
  const orderLoinc = testCodeSystem === LOINC_SYSTEM ? codeNeedle : undefined;
  const uncontradicted = labs.filter((orderable) => {
    const loinc = orderable.testCode?.trim().toLowerCase();
    return !orderLoinc || !loinc || systemOf(orderable) !== LOINC_SYSTEM || loinc === orderLoinc;
  });

  // Names are compared whole. A shorter name inside a longer one is a different test:
  // "Hemoglobin A1c" is not "Hemoglobin".
  const named = take(uncontradicted.filter((orderable) => {
    const name = orderable.name ? fold(orderable.name) : "";
    return Boolean(name) && (name === needle || name === core);
  }));
  if (named.done) return named.rows;

  const loincInDisplay = take(uncontradicted.filter((orderable) => {
    const loinc = orderable.testCode?.trim().toLowerCase();
    return loinc !== undefined && loinc !== "" && needle.includes(loinc);
  }));
  if (loincInDisplay.done) return loincInDisplay.rows;

  // A single-analyte test whose analyte is exactly what was ordered. A panel is not chosen because one result is named.
  const byAnalyte = take(uncontradicted.filter((orderable) => {
    const names = (orderable.analytes ?? []).map((analyte) => (analyte.name ? fold(analyte.name) : "")).filter(Boolean);
    return names.length === 1 && names[0] === core;
  }));
  if (byAnalyte.done) return byAnalyte.rows;
  return undefined;
};
