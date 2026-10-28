import type { Bundle, HealthcareService } from 'fhir/r4';
import { isSearchTruncated } from '../fetchAllPagesAsBundle';
import { mayMissRecentWrite } from '../recentWritesUnresolved';
import { isAsOfIncomplete } from '../searchTruncation';
import type { ScopeEvidence } from './serviceCatalogueEvidence';

/**
 * What the services a practice offers can be said to be: still being checked, not verifiable, or a whole current
 * catalogue. Only a whole one offers anything; a service owed a delete answer, or whose last known change no search
 * has yet agreed with, is held back from it and named.
 */
export type ServiceCatalogueBasis =
    | { state: 'checking'; services: HealthcareService[]; unconfirmed: string[] }
    | { state: 'unavailable'; services: HealthcareService[]; unconfirmed: string[] }
    | { state: 'complete'; services: HealthcareService[]; unconfirmed: string[] };

export const isWholeCatalogue = (bundle: Pick<Bundle, 'link'>): boolean =>
    !isSearchTruncated(bundle) && !isAsOfIncomplete(bundle) && !mayMissRecentWrite(bundle);

export const serviceCatalogueBasis = (input: {
    practiceId: string;
    services: HealthcareService[];
    bundle: Bundle<HealthcareService> | null | undefined;
    failed: boolean;
    evidence: ScopeEvidence | 'unavailable';
}): ServiceCatalogueBasis => {
    if (input.evidence === 'unavailable') return { state: 'unavailable', services: [], unconfirmed: [] };
    const known = input.evidence.services;
    const unconfirmed = Object.keys(known).filter((id) => known[id].attempts.length > 0).sort();
    if (input.failed) return { state: 'unavailable', services: [], unconfirmed };
    if (!input.bundle) return { state: 'checking', services: [], unconfirmed };
    if (!isWholeCatalogue(input.bundle)) return { state: 'unavailable', services: [], unconfirmed };
    const own = input.services.filter((each) => each.id && each.providedBy?.reference === `Organization/${input.practiceId}`);
    const unsettled = Object.keys(known).some((id) => known[id].observation);
    const offered = own.filter((each) => !known[each.id as string]);
    return { state: unsettled ? 'checking' : 'complete', services: offered, unconfirmed };
};
