import { environment } from '../environments/environment';

export const STEDI_TEST_PAYER = 'UYORK';
export const FHIR_ID = /^[A-Za-z0-9.-]{1,64}$/;
declare const AKASHIC_STEDI_TEST_FIXTURE: {
    organizationId?: string;
    coverageId?: string;
    claim?: { invoiceId?: string; visitId?: string; lineIds?: string; primaryConditionId?: string };
} | undefined;

export function stediTestFixture(organizationId?: string) {
    if (!environment.stediTestStack || !organizationId) return undefined;
    const fixture = typeof AKASHIC_STEDI_TEST_FIXTURE === 'undefined' ? undefined : AKASHIC_STEDI_TEST_FIXTURE;
    if (fixture?.organizationId !== organizationId || !FHIR_ID.test(organizationId)
        || !fixture.coverageId || !FHIR_ID.test(fixture.coverageId)) return undefined;
    return { organizationId, coverageId: fixture.coverageId };
}

export type StediClaimFixture = { visitId: string; lineIds: string[]; primaryConditionId: string };

export function stediTestClaimFixture(organizationId: string, invoiceId: string): StediClaimFixture | undefined {
    if (!stediTestFixture(organizationId)) return undefined;
    const claim = AKASHIC_STEDI_TEST_FIXTURE?.claim;
    const { visitId, primaryConditionId } = claim ?? {};
    if (claim?.invoiceId !== invoiceId || !FHIR_ID.test(invoiceId) || !visitId || !FHIR_ID.test(visitId)
        || !primaryConditionId || !FHIR_ID.test(primaryConditionId)) return undefined;
    const lineIds = claim.lineIds?.split(',').map(id => id.trim()) ?? [];
    if (!lineIds.length || lineIds.length > 50 || new Set(lineIds).size !== lineIds.length
        || lineIds.some(id => !FHIR_ID.test(id))) return undefined;
    return { visitId, lineIds, primaryConditionId };
}
