import type { AllergyIntolerance } from 'fhir/r4';

// The allergy verification codes in plain words, so a ruled-out allergy never reads as a current one.
export const ALLERGY_VERIFICATION_WORDS: Record<string, string> = {
    refuted: 'Ruled out', unconfirmed: 'Not confirmed', presumed: 'Presumed', 'entered-in-error': 'Entered in error',
};

/** The verification code an allergy carries; confirmed is the unremarkable case and reads as none. */
export const allergyVerificationCode = (allergy: Pick<AllergyIntolerance, 'verificationStatus'>): string | undefined => {
    const code = allergy.verificationStatus?.coding?.find(coding => coding.code)?.code;
    return code && code !== 'confirmed' ? code : undefined;
};
