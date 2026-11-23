import type { Coverage } from 'fhir/r4';

export const isNoPayerType = (code?: string): boolean => code === 'SELF' || code === 'UNINSURED';

export function hasMixedPayerType(type: Coverage['type']): boolean {
    const codings = type?.coding ?? [];
    return codings.some(coding => isNoPayerType(coding.code))
        && codings.some(coding => Boolean(coding.code) && !isNoPayerType(coding.code));
}

// No health insurance at all.
export const isUninsuredCoverage = (coverage: Coverage): boolean =>
    coverage.type?.coding?.[0]?.code === 'UNINSURED';

// Has insurance but paying out-of-pocket for this service.
export const isSelfPayCoverage = (coverage: Coverage): boolean =>
    coverage.type?.coding?.[0]?.code === 'SELF';

// True for both - neither has an insuring payer organisation.
export const isNoPayerCoverage = (coverage: Coverage): boolean =>
    isUninsuredCoverage(coverage) || isSelfPayCoverage(coverage);
