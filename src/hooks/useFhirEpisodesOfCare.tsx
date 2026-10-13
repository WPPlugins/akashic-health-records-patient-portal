import { isAsOfIncomplete } from '../utils/searchTruncation';
import { useEffect, useState, useCallback, useRef } from 'react';
import { usePatientServiceContext, useEpisodeOfCareServiceContext, useAuthServiceContext } from '../services';

import { describeFetchFailure, isRefusedRead } from '../utils/fetchFailureMessage';
import { patientCacheGuard } from '../utils/cacheOwner';

interface UseFhirEpisodesOfCareOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirEpisodesOfCareReturn {
    /** Served as of a cutoff and not in full: what it left out is unknown, never none. */
    incomplete: boolean;
    loading: boolean;
    error: string | undefined;
    /** The last load was answered with a 403: refused, not lost. */
    refused: boolean;
    /** The error and refusal are this patient's read, not an earlier patient's. */
    failureIsThisPatients: boolean;
    /** The service's list is this patient's. Anything else is another patient's, never this one's data. */
    listIsThisPatients: boolean;
    /**
 * - was the server actually asked?
 *
 * This hook early-returns while `patientState` is unresolved, so `setLoading(true)` never runs and
 * the effect never fires. The caller is then holding `loading: false` - `error: undefined` - an
 * empty list - **indistinguishable from a load that succeeded and found nothing** - and
 * `ResourceListStatus` says *"No X found."* about a question nobody asked.
 * Only the hook knows which of the two it is in, so it reports it.
 */
    attempted: boolean;
    loadEpisodesOfCare: () => Promise<void>;
    clearError: () => void;
    episodeOfCaresBundle: ReturnType<typeof useEpisodeOfCareServiceContext>['episodeOfCaresBundle'];
    episodesOfCareList: ReturnType<typeof useEpisodeOfCareServiceContext>['episodesOfCareList'];
}

export const useFhirEpisodesOfCare = (options: UseFhirEpisodesOfCareOptions = {}): UseFhirEpisodesOfCareReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load episodes of care",
        forceReload = false
    } = options;

    const { wpOrganization } = useAuthServiceContext();
    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchEpisodeOfCaresWithPolling,
        episodeOfCaresBundle,
        episodesOfCareList
    } = useEpisodeOfCareServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [refused, setRefused] = useState(false);
    const [failedFor, setFailedFor] = useState<string | undefined>();
    // The latest patient asked for; a slower read for an earlier patient must not write over it.
    const askingFor = useRef<string | undefined>(undefined);

    const loadEpisodesOfCare = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);
        setRefused(false);
        askingFor.current = patientState.id;

        try {
            await fetchEpisodeOfCaresWithPolling(patientState, wpOrganization.current ?? null);
        } catch (err) {
            if (askingFor.current !== patientState.id) return;
            console.error('Failed to load episodes of care:', err);
            setFailedFor(patientState.id);
            setRefused(isRefusedRead(err));
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            if (askingFor.current === patientState.id) setLoading(false);
        }
    }, [patientState, fetchEpisodeOfCaresWithPolling, errorMessage]);

    const clearError = useCallback(() => {
        setError(undefined);
        setRefused(false);
    }, []);

    useEffect(() => {
        if (!autoLoad) return;
        if (!patientState) return;

        // A bundle belonging to SOMEBODY ELSE is not a reason not to ask. This used to fire only when
        // there was no bundle at all, so moving between two charts left the previous patient's list in
        // place, with no request and nothing on screen to say it was not theirs.
        // NOT a refetch on every navigation: same patient, bundle loaded, no request.
        if (!episodeOfCaresBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadEpisodesOfCare();
        }
    }, [autoLoad, patientState, episodeOfCaresBundle, cachedForPatientId, forceReload, loadEpisodesOfCare]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);

    return {
        loading: guard.loading(loading, Boolean(error) || refused),
        error,
        refused,
        failureIsThisPatients: failedFor !== undefined && failedFor === patientState?.id,
        listIsThisPatients: cachedForPatientId !== undefined && cachedForPatientId === patientState?.id,
        // Derived from the SAME condition the early returns above test, never tracked separately: a
        // hand-set flag goes stale the first time somebody adds a third reason to bail, and silently.
        attempted: Boolean(patientState),
        loadEpisodesOfCare,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(episodeOfCaresBundle, null)),
        episodeOfCaresBundle: guard.bundle(episodeOfCaresBundle, null),
        episodesOfCareList: guard.list(episodesOfCareList)
    };
};
