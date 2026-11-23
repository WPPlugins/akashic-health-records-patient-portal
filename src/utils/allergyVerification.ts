import type { AllergyIntolerance } from 'fhir/r4';

// The allergy verification codes in plain words, so a ruled-out allergy never reads as a current one.
export const ALLERGY_VERIFICATION_WORDS: Record<string, string> = {
    refuted: 'Ruled out', unconfirmed: 'Not confirmed', presumed: 'Presumed', 'entered-in-error': 'Entered in error',
};

const VERIFICATION_SYSTEM = 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification';

/** The standard verification code, if any. A code from another system may mean something else, so it keeps its own words. */
export const standardVerificationCode = (allergy: Pick<AllergyIntolerance, 'verificationStatus'>): string | undefined =>
    allergy.verificationStatus?.coding?.find(coding => (!coding.system || coding.system === VERIFICATION_SYSTEM) && coding.code)?.code;

/** The verification code an allergy carries; confirmed is the unremarkable case and reads as none. */
export const allergyVerificationCode = (allergy: Pick<AllergyIntolerance, 'verificationStatus'>): string | undefined => {
    const code = standardVerificationCode(allergy);
    return code && code !== 'confirmed' ? code : undefined;
};
