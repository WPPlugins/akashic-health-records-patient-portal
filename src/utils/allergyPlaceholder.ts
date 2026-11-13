// Epic sends a placeholder allergy when nobody recorded any: text "Not on File", coded SNOMED 1631000175102 "Patient not
// asked". It says nothing about the patient's allergies, so it is never listed or counted as one. The record stays stored.
const SNOMED = 'http://snomed.info/sct';
const PATIENT_NOT_ASKED = '1631000175102';

type Concept = { text?: unknown; coding?: unknown };

/** "Not on File" as a record's own name, from any health system. */
export const isNotOnFileText = (text: unknown): boolean => typeof text === 'string' && /^not on file$/i.test(text.trim());

/** Whether an allergy record is the other system's "nothing recorded" placeholder, by its name or its coding. */
export const isAllergyPlaceholder = (allergy: { code?: Concept } | undefined): boolean => {
    const code = allergy?.code;
    if (isNotOnFileText(code?.text)) return true;
    const codings = Array.isArray(code?.coding) ? code.coding as Array<{ system?: unknown; code?: unknown }> : [];
    return codings.some(coding => coding?.system === SNOMED && coding?.code === PATIENT_NOT_ASKED);
};
