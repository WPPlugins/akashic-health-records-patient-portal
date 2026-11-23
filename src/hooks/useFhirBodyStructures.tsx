import { isAsOfIncomplete } from '../utils/searchTruncation';
import { useEffect, useState, useCallback } from 'react';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import {
    usePatientServiceContext,
    useBodyStructureServiceContext
} from '../services';
import { patientCacheGuard } from '../utils/cacheOwner';

interface UseFhirBodyStructuresOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirBodyStructuresReturn {
    /** Served as of a cutoff and not in full: what it left out is unknown, never none. */
    incomplete: boolean;
    loading: boolean;
    error: string | undefined;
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
    loadBodyStructures: () => Promise<void>;
    clearError: () => void;
    bodyStructuresBundle: ReturnType<typeof useBodyStructureServiceContext>['bodyStructuresBundle'];
    bodyStructuresList: ReturnType<typeof useBodyStructureServiceContext>['bodyStructuresList'];
}

export const useFhirBodyStructures = (options: UseFhirBodyStructuresOptions = {}): UseFhirBodyStructuresReturn => {
    const {
        autoLoad = true,
        errorMessage = 'Failed to load body structures',
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchBodyStructuresWithPolling,
        bodyStructuresBundle,
        bodyStructuresList
    } = useBodyStructureServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const loadBodyStructures = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);

        try {
            await fetchBodyStructuresWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load body structures:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchBodyStructuresWithPolling, errorMessage]);

    const clearError = useCallback(() => {
        setError(undefined);
    }, []);

    useEffect(() => {
        if (!autoLoad) return;
        if (!patientState) return;

        // A bundle belonging to SOMEBODY ELSE is not a reason not to ask. This used to fire only when
        // there was no bundle at all, so moving between two charts left the previous patient's list in
        // place, with no request and nothing on screen to say it was not theirs.
        // NOT a refetch on every navigation: same patient, bundle loaded, no request.
        if (!bodyStructuresBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadBodyStructures();
        }
    }, [autoLoad, patientState, bodyStructuresBundle, cachedForPatientId, forceReload, loadBodyStructures]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);

    return {
        loading: guard.loading(loading, Boolean(error)),
        error,
        // Derived from the SAME condition the early returns above test, never tracked separately: a
        // hand-set flag goes stale the first time somebody adds a third reason to bail, and silently.
        attempted: Boolean(patientState),
        loadBodyStructures,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(bodyStructuresBundle, undefined)),
        bodyStructuresBundle: guard.bundle(bodyStructuresBundle, undefined),
        bodyStructuresList: guard.list(bodyStructuresList)
    };
};
