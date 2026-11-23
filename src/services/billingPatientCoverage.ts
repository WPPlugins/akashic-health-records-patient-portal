import type { Bundle, Coverage } from 'fhir/r4';
import { environment } from '../environments/environment';
import type { ReadOptions } from '../hooks/anchorView/readOptions';
import { fetchAllPagesAsBundle } from '../utils/fetchAllPagesAsBundle';
import { billingPatientCoveragePath } from '../utils/insuranceRouteAvailability';
import { searchPageSize } from '../utils/pageSizeOverride';
import type { SaveTransport } from '../utils/saveOperation';
import { viewerEpoch } from '../utils/writeThroughHold';
import type { useHttpService } from './HttpService';

export function readBillingPatientCoverages(
    get: ReturnType<typeof useHttpService>['get'],
    organizationId: string,
    patientId: string,
    options?: ReadOptions & Partial<SaveTransport>,
): Promise<Bundle<Coverage>> {
    const viewer = viewerEpoch();
    return fetchAllPagesAsBundle<Coverage>(pageParam => {
        const params = new URLSearchParams({ _count: searchPageSize('50'), beneficiary: patientId });
        // The paginator passes the encoded query value from the next link.
        const cursor = pageParam && new URLSearchParams(`page=${pageParam}`).get('page');
        if (cursor) params.set('page', cursor);
        return get<Bundle<Coverage>>(`${environment.fhirBaseApi}${billingPatientCoveragePath}?${params}`, {
            ...options, organizationId, cache: 'no-store', admit: phase => {
                if (viewerEpoch() !== viewer) throw new Error('Coverage viewer changed');
                options?.admit?.(phase);
            },
        });
    });
}
