import type { ImmunizationEvaluation } from "fhir/r4";

/**
 * A recorded check of whether a vaccine dose counts toward its series, in the patient's words:
 * "Dose 2 of 3, counts". Only what the check itself says; nothing is said when it says nothing.
 */
export const doseCheckWords = (evaluation: ImmunizationEvaluation): string | undefined => {
    const dose = evaluation.doseNumberPositiveInt ?? evaluation.doseNumberString?.trim();
    const series = evaluation.seriesDosesPositiveInt ?? evaluation.seriesDosesString?.trim();
    const status = evaluation.doseStatus?.coding?.find((coding) => coding.code)?.code?.toLowerCase();
    const counts = status === "valid" ? "counts" : status === "notvalid" ? "does not count" : undefined;
    const which = dose ? (series ? `Dose ${dose} of ${series}` : `Dose ${dose}`) : undefined;
    if (!which && !counts) return undefined;
    return which ? [which, counts].filter(Boolean).join(", ") : `This dose ${counts}`;
};

/** Plain names for the SNOMED CT codes in the FHIR vaccine target-disease list. */
const PLAIN_DISEASE_NAMES: Record<string, string> = {
    "1857005": "Rubella before birth",
    "397430003": "Diphtheria",
    "14189004": "Measles",
    "36989005": "Mumps",
    "36653000": "Rubella",
    "76902006": "Tetanus",
    "709410003": "Hib",
    "27836007": "Whooping cough",
    "398102009": "Polio",
};

/** The disease a check was for: the practice's own words, else the plain name for its code, else the code's display. */
const diseaseOf = (evaluation: ImmunizationEvaluation): string | undefined => {
    const disease = evaluation.targetDisease;
    const plain = disease?.coding
        ?.filter((coding) => !coding.system || coding.system === "http://snomed.info/sct")
        .map((coding) => PLAIN_DISEASE_NAMES[coding.code?.trim() ?? ""])
        .find(Boolean);
    return disease?.text?.trim()
        || plain
        || disease?.coding?.find((coding) => coding.display?.trim())?.display?.trim()
        || undefined;
};

/** What tells one unnamed disease from another: its recorded codes, never shown. */
const unnamedKey = (evaluation: ImmunizationEvaluation): string =>
    (evaluation.targetDisease?.coding ?? []).map((coding) => `${coding.system ?? ""}|${coding.code ?? ""}`).join(",");

/** When a check was recorded: its own date, else when the record was last saved. */
const recordedAt = (evaluation: ImmunizationEvaluation): string => evaluation.date ?? evaluation.meta?.lastUpdated ?? "";

/**
 * The checks recorded for one dose, oldest first. When a dose has more than one, each names its disease,
 * so "Tetanus: Dose 1 of 3, counts" and "Diphtheria: Dose 1, does not count" do not read as a contradiction.
 * A disease with no name says so, and different unnamed diseases are numbered apart: "Unnamed illness 1".
 */
export const doseChecksFor = (evaluations: readonly ImmunizationEvaluation[], immunizationId: string | undefined): string[] => {
    if (!immunizationId) return [];
    const checks = evaluations
        .filter((evaluation) => evaluation.status !== "entered-in-error"
            && evaluation.immunizationEvent?.reference?.split("/").pop() === immunizationId)
        .map((evaluation) => ({ evaluation, words: doseCheckWords(evaluation) }))
        .filter((check): check is { evaluation: ImmunizationEvaluation; words: string } => Boolean(check.words))
        .sort((a, b) => recordedAt(a.evaluation).localeCompare(recordedAt(b.evaluation)));
    if (checks.length < 2) return checks.map(({ words }) => words);
    const unnamed = [...new Set(checks.filter(({ evaluation }) => !diseaseOf(evaluation)).map(({ evaluation }) => unnamedKey(evaluation)))];
    return checks.map(({ evaluation, words }) => {
        const name = diseaseOf(evaluation)
            ?? (unnamed.length > 1 ? `Unnamed illness ${unnamed.indexOf(unnamedKey(evaluation)) + 1}` : "Unnamed illness");
        return `${name}: ${words}`;
    });
};
