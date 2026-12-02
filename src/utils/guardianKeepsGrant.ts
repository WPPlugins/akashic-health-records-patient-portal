import type { RelatedPerson } from 'fhir/r4';

export const GUARDIAN_GRANT_PROTECTED_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/guardian-grant-protected';

export const GUARDIAN_KEEPS_GRANT_MESSAGE =
    'Your parent or guardian keeps this access until you turn 18. Only they or your practice can change it.';

// The server marks this on a minor's own read of a guardian link they may not change or remove.
export const guardianKeepsGrant = (person?: RelatedPerson | null): boolean =>
    Boolean(person?.extension?.some((ext) => ext.url === GUARDIAN_GRANT_PROTECTED_URL && ext.valueBoolean === true));

const AUTHORITY_STATE_URL = 'https://akashichealthrecords.com/fhir/extensions/related-person-authority-state';
const CO_GUARDIAN_DETAILS_READ_ONLY_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/co-guardian-details-read-only';

export const coGuardianDetailsReadOnly = (person?: RelatedPerson | null): boolean =>
    Boolean(person?.extension?.some((ext) => ext.url === CO_GUARDIAN_DETAILS_READ_ONLY_URL
        && (ext.valueBoolean === true || ext.valueCode === 'unknown')));

/** Used to identify a guardian row in the portal. The server still decides which edits are allowed. */
export const hasRecordedGuardianship = (person?: RelatedPerson | null): boolean =>
    Boolean(person?.extension?.some((ext) => ext.url === AUTHORITY_STATE_URL
        && ext.extension?.some((field) => field.url === 'guardianship'
            && /^Consent\/[A-Za-z0-9.-]{1,64}$/.test(field.valueReference?.reference ?? ''))));
