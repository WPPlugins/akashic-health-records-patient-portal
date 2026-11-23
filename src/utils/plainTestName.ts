import type { RecordEvent } from "./patientRecordStream";
import { namesLine } from "./readingDay";

// Everyday names for common tests, keyed by the catalogue name once its brackets, blood specimen and method are gone.
const EVERYDAY: Record<string, string> = {
  "thyrotropin": "TSH (thyroid test)",
  "thyroxine (t4) free": "Free T4 (thyroid test)",
  "glucose": "Blood sugar (glucose)",
  "leukocytes": "White blood cells",
  "erythrocytes": "Red blood cells",
  "cholesterol": "Total cholesterol",
  "cholesterol in hdl": "HDL cholesterol",
  "cholesterol in ldl": "LDL cholesterol",
  "cholesterol.total/cholesterol in hdl ratio": "Total cholesterol to HDL ratio",
  "cholesterol in hdl/cholesterol.total ratio": "HDL to total cholesterol ratio",
  "triglyceride": "Triglycerides",
  "urea nitrogen": "Urea nitrogen (BUN)",
  "alanine aminotransferase": "ALT (liver test)",
  "aspartate aminotransferase": "AST (liver test)",
  "prostate specific ag": "PSA (prostate test)",
  "cbc panel": "Complete blood count (CBC)",
  "cbc w auto differential panel": "Complete blood count (CBC)",
  "comprehensive metabolic 2000 panel": "Comprehensive metabolic panel",
  "basic metabolic 2000 panel": "Basic metabolic panel",
  "lipid panel": "Cholesterol panel",
  "lipid panel with direct ldl": "Cholesterol panel",
};

const SPECIMEN = /\s+in\s+(?:Serum|Plasma|Blood|Venous blood|Arterial blood|Capillary blood|Urine|Stool|Saliva)\b[^,]*/i;

const tidy = (name: string): string => {
  // A ratio keeps both of its parts and says it is a ratio.
  const ratio = name.includes("/") && /\[[^\]]*ratio[^\]]*\]/i.test(name);
  const plain = name
    .replace(/\s*\[[^\]]*\]/g, ratio ? " ratio" : "")
    // A method ends at a comma, so whatever follows it, such as a body site, stays.
    .replace(/\s+by\s+[^,]+/i, "")
    // Blood is what a patient assumes; any other specimen stays in the name.
    .replace(/\s+(?:in|-)\s+(?:Serum, Plasma or Blood|Serum or Plasma|Serum|Plasma|Blood|Venous blood|Arterial blood|Capillary blood)$/i, "")
    // LOINC 4548-4 is a share of all hemoglobin, known everywhere as "Hemoglobin A1c".
    .replace(/^Hemoglobin A1c\/Hemoglobin\.total\b/i, "Hemoglobin A1c")
    .replace(/\s+in\s+(Urine|Stool|Saliva)\b/, (_, specimen: string) => ` in ${specimen.toLowerCase()}`)
    .replace(/\s{2,}/g, " ")
    .trim();
  return EVERYDAY[plain.toLowerCase()] ?? (plain || name);
};

// A body site is added after the catalogue name, so it can only start after the brackets or the specimen.
const siteStart = (name: string): number => {
  const bracket = name.lastIndexOf("]");
  const specimen = SPECIMEN.exec(name);
  const end = bracket >= 0 ? bracket + 1 : specimen ? specimen.index + specimen[0].length : -1;
  return end < 0 ? -1 : name.indexOf(", ", end);
};

/** A lab catalogue name ("Glucose [Mass/volume] in Serum or Plasma") as a patient knows it ("Blood sugar (glucose)"). A body site after it is kept. */
export const plainTestName = (name: string): string => {
  const at = siteStart(name);
  return at < 0 ? tidy(name) : `${tidy(name.slice(0, at))}${name.slice(at)}`;
};

/** A result row with its test names as a patient knows them. */
export const withPlainTestNames = (event: RecordEvent): RecordEvent => {
  if (event.kind === "results") return event.lead ? { ...event, lead: plainTestName(event.lead) } : event;
  if (event.kind !== "readings" || !event.members?.length) return event;
  const names = [...new Set(event.members.map((member) => member.name && (member.laboratory ? plainTestName(member.name) : member.name))
    .filter((name): name is string => Boolean(name)))];
  return { ...event, detail: namesLine(names) };
};
