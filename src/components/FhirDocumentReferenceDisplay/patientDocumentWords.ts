import type { CodeableConcept } from 'fhir/r4';

// What a patient reads for a document's coded fields. Known codes get their plain meaning; words a record
// already carries are kept; anything else is named as not recognised rather than guessed.

const RECORD_STATUS: Record<string, string> = {
    current: 'Current',
    superseded: 'Replaced by a newer version',
    'entered-in-error': 'Entered in error',
};

// Marking a document reviewed writes docStatus final, so final and amended read as reviewed.
const REVIEW_STATUS: Record<string, string> = {
    preliminary: 'Not reviewed yet',
    final: 'Reviewed by your care team',
    amended: 'Reviewed by your care team, then amended',
    'entered-in-error': 'Entered in error',
};

const CONFIDENTIALITY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality';
const CONFIDENTIALITY: Record<string, string> = {
    U: 'Unrestricted',
    L: 'Low',
    M: 'Moderate',
    N: 'Normal',
    R: 'Restricted',
    V: 'Very restricted',
};

const notRecognised = (code: string) => 'Not recognised (' + code + ')';

export const patientRecordStatus = (status?: string): string =>
    status ? RECORD_STATUS[status] ?? notRecognised(status) : '';

export const patientReviewStatus = (docStatus?: string): string =>
    docStatus ? REVIEW_STATUS[docStatus] ?? notRecognised(docStatus) : REVIEW_STATUS.preliminary;

const conceptWords = (concept: CodeableConcept): string => {
    if (concept.text) return concept.text;
    const coding = concept.coding?.find((c) => c.display) ?? concept.coding?.[0];
    if (!coding) return '';
    if (coding.display) return coding.display;
    if (coding.system === CONFIDENTIALITY_SYSTEM && coding.code && CONFIDENTIALITY[coding.code]) {
        return CONFIDENTIALITY[coding.code];
    }
    return coding.code ? notRecognised(coding.code) : '';
};

export const patientConceptWords = (concepts?: CodeableConcept[]): string =>
    (concepts ?? []).map(conceptWords).filter(Boolean).join(', ');
