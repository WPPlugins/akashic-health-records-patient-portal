// What a patient reads for a coded answer from a terminology value set. The value sets answer in their own case and
// words ("unmarried", "Interlocutory", "asked but unknown"); a patient reads sentence case, and an answer whose word
// says little is explained. Presentation only: the stored system, code and display are never replaced by these
// labels, and an answer not mapped here keeps the words it was recorded with.
//
// Keyed by system and code, never by display, so the same word in another code system is left alone. Distinct
// answers stay distinct: unmarried is not never married, unknown is not asked-but-unknown, and an interlocutory
// decree is not a final divorce or a legal separation.

interface Concept {
    system?: string;
    code?: string;
    display?: string;
}

// The current and the older address of each code system; a stored coding may carry either.
const MARITAL_SYSTEMS = ['http://terminology.hl7.org/CodeSystem/v3-MaritalStatus', 'http://hl7.org/fhir/v3/MaritalStatus'];
const DATA_ABSENT_SYSTEMS = ['http://terminology.hl7.org/CodeSystem/data-absent-reason'];
const NULL_FLAVOR_SYSTEMS = ['http://terminology.hl7.org/CodeSystem/v3-NullFlavor', 'http://hl7.org/fhir/v3/NullFlavor'];

// HL7 v3 MaritalStatus (terminology.hl7.org 7.0.0).
const MARITAL: Record<string, string> = {
    A: 'Annulled',
    C: 'Common law',
    D: 'Divorced',
    I: 'Divorce order not yet final',
    L: 'Legally separated',
    M: 'Married',
    P: 'Polygamous',
    S: 'Never married',
    T: 'Domestic partner',
    U: 'Unmarried',
    W: 'Widowed',
};

// HL7 v3 NullFlavor (terminology.hl7.org 7.0.1). Only the codes whose meaning is verified are mapped.
const NULL_FLAVOR: Record<string, string> = {
    UNK: 'Unknown',
    ASKU: 'Not sure',
};

// HL7 data-absent-reason, as a patient answers it. The race and ethnicity lists offer this beside UNK and ASKU.
const DATA_ABSENT: Record<string, string> = {
    'asked-declined': 'Prefer not to say',
};

// Own keys only, so a code such as "constructor" never reads a built-in instead of a label.
const named = (table: Record<string, string>, code: string): string | undefined =>
    Object.prototype.hasOwnProperty.call(table, code) ? table[code] : undefined;

export const codedAnswerLabel = (concept: Concept): string => {
    const code = concept.code ?? '';
    const mapped = MARITAL_SYSTEMS.includes(concept.system ?? '') ? named(MARITAL, code)
        : NULL_FLAVOR_SYSTEMS.includes(concept.system ?? '') ? named(NULL_FLAVOR, code)
        : DATA_ABSENT_SYSTEMS.includes(concept.system ?? '') ? named(DATA_ABSENT, code)
        : undefined;
    return mapped ?? concept.display ?? code;
};

/**
 * A saved marital status in words, never its bare code, and without waiting for the value set. A
 * standard code (HL7, or an older coding saved with no system) takes the loaded list's label or its
 * standard name; any other system keeps the words saved with it. A code nothing names in words reads
 * "Not recognized"; no answer at all is an empty string.
 */
export const maritalStatusWords = (
    status: { coding?: Concept[]; text?: string } | undefined,
    listedLabel?: string,
): string => {
    const coding = status?.coding?.[0];
    const code = coding?.code?.trim() ?? '';
    const system = coding?.system ?? '';
    const words = (label: string | undefined) => {
        const trimmed = label?.trim();
        return trimmed && trimmed !== code ? trimmed : undefined;
    };
    const standard = !system || MARITAL_SYSTEMS.includes(system)
        ? words(listedLabel) ?? named(MARITAL, code)
        : NULL_FLAVOR_SYSTEMS.includes(system) ? named(NULL_FLAVOR, code) : undefined;
    return standard ?? words(coding?.display) ?? words(status?.text) ?? (code ? 'Not recognized' : '');
};
