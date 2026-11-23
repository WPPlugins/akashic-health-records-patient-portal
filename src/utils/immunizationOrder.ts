import type { Immunization } from 'fhir/r4';
import { parseFhirDate } from './dateUtils';

const givenAt = (immunization: Immunization): number => {
    const at = parseFhirDate(immunization.occurrenceDateTime ?? '').getTime();
    return Number.isFinite(at) ? at : Number.MIN_SAFE_INTEGER;
};

export const immunizationsNewestFirst = (immunizations: readonly Immunization[]): Immunization[] =>
    [...immunizations].sort((left, right) => givenAt(right) - givenAt(left));
