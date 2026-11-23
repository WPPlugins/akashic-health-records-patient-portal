const SNOMED = 'http://snomed.info/sct';
const PATIENT_NOT_ASKED = '1631000175102';

type Concept = { text?: unknown; coding?: unknown };
type Coding = { system?: unknown; code?: unknown; display?: unknown };
type AllergyEntry = { code?: Concept; reaction?: unknown; note?: unknown; criticality?: unknown };

/** "Not on File" as a record's own name, from any health system. */
export const isNotOnFileText = (text: unknown): boolean => typeof text === 'string' && /^not on file$/i.test(text.trim());

export const isAllergyMarkerText = (text: unknown): boolean => typeof text === 'string'
    && (isNotOnFileText(text) || text.trim() === PATIENT_NOT_ASKED
        || /^patient not asked(?:\s*\((?:contextual qualifier|qualifier value)\))*$/i.test(text.trim()));

const isMarkerCoding = (coding: Coding) => coding?.system === SNOMED && coding.code === PATIENT_NOT_ASKED;
const hasDetails = (value: unknown) => Array.isArray(value) ? value.length > 0 : Boolean(value);

const allergyMarker = (allergy: AllergyEntry | undefined) => {
    const code = allergy?.code;
    const codings = Array.isArray(code?.coding) ? code.coding as Coding[] : [];
    const codedMarker = codings.some(isMarkerCoding);
    if (!codedMarker && !isNotOnFileText(code?.text)) return undefined;

    const names = [...new Set([code?.text, ...codings.map(coding => coding?.display)]
        .filter((name): name is string => typeof name === 'string' && Boolean(name.trim()))
        .map(name => name.trim())
        .filter(name => !(codedMarker ? isAllergyMarkerText(name) : isNotOnFileText(name))))];
    const mixed = names.length > 0 || codings.some(coding => !isMarkerCoding(coding))
        || (hasDetails(code?.coding) && !Array.isArray(code?.coding)) || hasDetails(allergy?.reaction)
        || hasDetails(allergy?.note) || allergy?.criticality === 'high';
    return { names, mixed };
};

/** Hide a standalone source marker from the allergy list while keeping any mixed entry visible. */
export const isAllergyPlaceholder = (entry: AllergyEntry | undefined): boolean => allergyMarker(entry)?.mixed === false;

export const mixedAllergyName = (entry: AllergyEntry | undefined): string | undefined => {
    const marker = allergyMarker(entry);
    return marker?.mixed ? marker.names.join(' · ') || 'Allergy name unclear' : undefined;
};

/** Preserve the source text and all readable coding displays in source order. */
export const originalAllergyWording = (code: Concept | undefined): string[] => {
    const codings = Array.isArray(code?.coding) ? code.coding as Coding[] : [];
    const displays = codings.map(coding => {
        const display = typeof coding?.display === 'string' ? coding.display.trim() : '';
        return isMarkerCoding(coding) && (!display || display === PATIENT_NOT_ASKED) ? 'Patient not asked' : display;
    });
    const sourceText = typeof code?.text === 'string' ? code.text.trim() : '';
    return [...new Set([sourceText === PATIENT_NOT_ASKED ? 'Patient not asked' : sourceText, ...displays].filter(Boolean))];
};
