import { HttpError } from '../services/HttpService';

export const productEligibilityPath = '/insurance-eligibility';
export const testEligibilityPath = '/insurance-eligibility-test';
export const billingPatientCoveragePath = '/billing-patient-coverage';

export const insuranceUnavailableStatuses: readonly number[] = [403, 404];

export function isInsuranceRouteUnavailable(error: unknown) {
    return error instanceof HttpError && insuranceUnavailableStatuses.includes(error.status);
}

export function hideUnconfirmedInsuranceRead(error: unknown, confirmed: boolean) {
    // Failed preflights give fetch no readable HTTP status, so an optional panel needs a confirmed reason to show an error.
    return isInsuranceRouteUnavailable(error) || (!confirmed && error instanceof TypeError);
}
