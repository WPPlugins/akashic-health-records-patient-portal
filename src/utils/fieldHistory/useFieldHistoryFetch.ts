import { useCallback } from 'react';
import type { Bundle, Provenance, Resource } from 'fhir/r4';
import { environment } from '../../environments/environment';
import { useHttpService } from '../../services';
import type { MyHistoryEvent } from '../history/collapseHistory';
import { provenanceApiBase } from '../provenanceApiBase';
import { isResourceDeleted } from '../isResourceDeleted';
import { isPermanentDenial } from '../fetchFailureMessage';
import type { DemographicHistoryRow } from './demographicTimeline';

export interface ResourceHistoryFetchResult {
    versions: Resource[];
    provenances: Provenance[];
    /**
     * The Provenance read was REFUSED, rather than coming back empty.
     *
     * AN EMPTY LIST AND A REFUSED ONE ARE DIFFERENT FACTS AND USED TO BE THE SAME ONE. Both left
     * every row reading "changed by unknown", which tells a patient the system does not know who
     * changed their date of birth when the truth is that they were not allowed to ask. The values
     * and timestamps are right in both cases; only the actor is missing, and only one of the two
     * reasons is about them.
     */
    provenanceRefused: boolean;
    /** The Provenance read failed, whether refused or broken. */
    provenanceUnreadable?: boolean;
    /**
     * Set when the raw history was refused and only this practice's verified demographic edits could
     * be read. An empty list then means no change could be verified, not that none happened.
     */
    demographicRows?: DemographicHistoryRow[];
}

/**
 * Resolves the FHIR gateway base URL for a resource's `_history`/`Provenance` reads.
 *
 * Single source of truth for the resourceType-to-gateway table; FhirHistory.tsx's
 * fetchHistory imports this rather than keeping its own copy.
 */
export function resolveHistoryBaseUrl(resourceType: string): string {
    switch (resourceType) {
        case 'DocumentReference':
        case 'Consent':
            return environment.fhirFoundationApi;
        // The four people resources moved to the identity gateway; the administrative
        // ones below stayed on base. They shared one arm until the split.
        case 'Patient':
        case 'Practitioner':
        case 'PractitionerRole':
        case 'RelatedPerson':
            return environment.fhirIdentityApi;
        case 'Appointment':
        case 'Organization':
        case 'Location':
        case 'HealthcareService':
        case 'Schedule':
        case 'Task':
        case 'Encounter':
        case 'EpisodeOfCare':
        case 'Device':
            return environment.fhirBaseApi;
        default:
            return environment.fhirClinicalApi;
    }
}

/**
 * Client fetch of the raw material the field-history diff engine (`buildFieldTimeline` +
 * `correlateProvenance`) needs for one resource: its `_history` version bodies and the
 * `Provenance` resources that document who changed it.
 *
 * `versions` is returned in the SAME order HealthLake's `_history` bundle returns them
 * (newest-first) -- `buildFieldTimeline` depends on that ordering and does no sorting of its own.
 *
 * - THE PROVENANCE QUERY DOES NOT FOLLOW ITS TARGET'S GATEWAY, AND ROUTING IT THAT WAY IS
 * WHY "who changed this" HAS ONLY EVER RESOLVED FOR `DocumentReference`. `GET /R4/Provenance` is
 * declared once, in `01-fhir-foundation.yaml`, so it exists on the FOUNDATION gateway alone. Every
 * other resource type sent the query to base or clinical, which do not declare the path - and a
 * gateway that does not declare a path answers the preflight with no CORS header, so it fails as
 * `net::ERR_FAILED` with no status. The catch below then degrades to `provenances: []`, which is
 * indistinguishable from a resource nobody has ever edited..
 *
 * The query stays deliberately scoped to THIS resource via `?target={resourceType}/{id}` --
 * `correlateProvenance` (Task 3) assumes every Provenance it's given belongs to the one resource being
 * correlated; an unscoped query would let another resource's Provenance timestamps win a false match.
 *
 * A Provenance-fetch failure is isolated and degrades to `provenances: []` (so "who" falls back to
 * "unknown" via `correlateProvenance` rather than failing the whole field-history view). A
 * `_history` failure propagates to the caller EXCEPT when the resource was hard-deleted (base read
 * returns 410) -- HealthLake 500s the `_history` LIST for a deleted resource, and the
 * meaningful degraded state there is "no field history for a deleted record", so that one case
 * returns empty rather than failing the whole view.
 */
export function useFieldHistoryFetch() {
    const { get } = useHttpService();

    const fetchResourceHistory = useCallback(
        async (resourceType: string, id: string): Promise<ResourceHistoryFetchResult> => {
            const base = resolveHistoryBaseUrl(resourceType);

            let historyBundle: Bundle<Resource>;
            try {
                historyBundle = await get<Bundle<Resource>>(
                    // Server merges all `_history` pages now; the old `count` param was proxy-dropped.
                    `${base}/${resourceType}/${id}/_history`
                );
            } catch (err) {
                // An affiliation-only desk is refused a patient's raw history (404) and may read the
                // narrow route instead. If that fails too, the original failure stands.
                if (resourceType === 'Patient' && (err as { status?: number } | null)?.status === 404) {
                    try {
                        const narrow = await get<{ rows?: DemographicHistoryRow[] }>(
                            `${base}/Patient/${id}/demographic-history`
                        );
                        return { versions: [], provenances: [], provenanceRefused: false, demographicRows: narrow.rows ?? [] };
                    } catch (narrowErr) {
                        console.error(`Failed to load verified demographic history for Patient/${id}:`, narrowErr);
                    }
                }
                // Hard-deleted resource: HealthLake 500s the `_history` LIST. That has a
                // meaningful degraded state -- no field history for a record that's gone -- so return
                // empty instead of failing the whole view. Any OTHER failure still propagates.
                if (await isResourceDeleted(get, base, resourceType, id)) {
                    // A hard-deleted record was never refused - nothing was asked for. Saying
                    // otherwise would blame permission for a record that is simply gone.
                    return { versions: [], provenances: [], provenanceRefused: false };
                }
                throw err;
            }

            const versions: Resource[] = (historyBundle.entry ?? [])
                .map((entry) => entry.resource)
                .filter((resource): resource is Resource => !!resource);

            let provenances: Provenance[] = [];
            let provenanceRefused = false;
            let provenanceUnreadable = false;

            try {
                // NOT `base` - see the header. Provenance lives on the foundation gateway whatever
                // gateway its target lives on.
                const provenanceBundle = await get<Bundle<Provenance>>(
                    `${provenanceApiBase()}/Provenance?target=${resourceType}/${id}`
                );

                provenances = (provenanceBundle.entry ?? [])
                    .map((entry) => entry.resource)
                    .filter((resource): resource is Provenance => !!resource);
            } catch (err) {
                // Isolated: the actor degrades rather than failing the whole field-history fetch
                // over a Provenance-only problem. That isolation is right and is unchanged.
                //
                // WHAT IS RECORDED NOW IS *WHY*. A 401/403 means the caller was refused, which is a
                // statement about permission; anything else is a fault, which is a statement about
                // the system. Collapsing both into an empty list made a refusal indistinguishable
                // from a change nobody recorded, and the product's standing rule is that a refusal
                // renders as a refusal and never as empty data.
                console.error(`Failed to load Provenance for ${resourceType}/${id}:`, err);
                provenances = [];
                provenanceUnreadable = true;
                provenanceRefused = isPermanentDenial(
                    (err as { status?: number } | null | undefined)?.status ?? 0,
                );
            }

            return { versions, provenances, provenanceRefused, provenanceUnreadable };
        },
        [get]
    );

    // Who changed a value, for callers refused the Provenance read. Patients are excluded from
    // GET /R4/Provenance by design and have my-history instead, so their field history reads the
    // actor from there.
    //
    // ONE request, filtered to the resource being explained. It used to page backwards looking for
    // rows about this resource among everything else; walked 2026-09-14, eight pages reached back
    // four hours on a busy record while the edits were months old. The server filters on the same
    // axis and pages for us.
    //
    // Returns empty on failure, so the overlay says what it said before rather than breaking.
    const fetchActorFallback = useCallback(
        async (resourceType: string, id: string): Promise<MyHistoryEvent[]> => {
            try {
                // Both narrowings, because either alone leaves the wrong question asked. The resource
        // filter still returns every ACCESS to that resource, and staff reads outnumber edits by
        // roughly fifty to one on a record they work in - one page reached back three hours while
        // the edits it had to explain were months old.
        const query = `?resource=${encodeURIComponent(`${resourceType}/${id}`)}&changes=true`;
                const response = await get<{ events: MyHistoryEvent[] }>(
                    `${environment.fhirGuardianshipApi}/my-history${query}`
                );
                return response.events ?? [];
            } catch (err) {
                console.error('Failed to load my-history for field-history attribution:', err);
                return [];
            }
        },
        [get],
    );

    return { fetchResourceHistory, fetchActorFallback };
}
