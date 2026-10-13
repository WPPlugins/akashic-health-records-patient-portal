import type { DiagnosticReport } from "fhir/r4";

/** Where the controls stood for one test. Unknown means the record could not be read, never that it passed. */
export interface QualityControlPosition {
  outcome: "pass" | "fail" | "none" | "unknown" | "outside";
  openFailure?: boolean;
  ranAt?: string;
  /** The laboratory that performed the test when it was not this bench. */
  performer?: string;
}

export const QUALITY_CONTROL_POSITION_EXTENSION_URL =
  "https://akashichealthrecords.com/fhir/StructureDefinition/quality-control-position";

const OUTCOMES = new Set(["pass", "fail", "none", "outside"]);

/** The position the server stamped on a released report; absent on a report released before it stamped one. */
export const readQualityControlPosition = (report: DiagnosticReport | undefined): QualityControlPosition | undefined => {
  const found = (report?.extension ?? []).find((extension) => extension.url === QUALITY_CONTROL_POSITION_EXTENSION_URL);
  if (!found) return undefined;
  const part = (url: string) => (found.extension ?? []).find((extension) => extension.url === url);
  const outcome = part("outcome")?.valueCode;
  return {
    outcome: outcome && OUTCOMES.has(outcome) ? outcome as QualityControlPosition["outcome"] : "unknown",
    ...(part("openFailure")?.valueBoolean !== undefined ? { openFailure: part("openFailure")?.valueBoolean } : {}),
    ...(part("ranAt")?.valueDateTime ? { ranAt: part("ranAt")?.valueDateTime } : {}),
    ...(part("performer")?.valueString ? { performer: part("performer")?.valueString } : {}),
  };
};

/** Quality control is attention, never a gate: shown beside the result, and unreadable is not passed. */
export const qualityControlNotice = (qc: QualityControlPosition | undefined, test?: string): string | undefined => {
  const named = test ?? "This test";
  if (qc?.outcome === "pass" && !qc.openFailure) return undefined;
  if (qc?.outcome === "outside") return undefined;
  if (!qc || qc.outcome === "unknown") {
    return `Quality control for ${named} could not be read. Unavailable quality control is not a pass.`;
  }
  return `${named} quality control needs attention. Review the control record before proceeding.`;
};
