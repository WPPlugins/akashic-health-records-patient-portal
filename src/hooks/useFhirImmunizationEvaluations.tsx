import { isAsOfIncomplete } from '../utils/searchTruncation';
import { useEffect, useState, useCallback } from 'react';
import { usePatientServiceContext, useImmunizationEvaluationServiceContext } from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import { patientCacheGuard } from '../utils/cacheOwner';

interface UseFhirImmunizationEvaluationsOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirImmunizationEvaluationsReturn {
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
    loadImmunizationEvaluations: () => Promise<void>;
    clearError: () => void;
    immunizationEvaluationsBundle: ReturnType<typeof useImmunizationEvaluationServiceContext>['immunizationEvaluationsBundle'];
    immunizationEvaluationsList: ReturnType<typeof useImmunizationEvaluationServiceContext>['immunizationEvaluationsList'];
}

export const useFhirImmunizationEvaluations = (options: UseFhirImmunizationEvaluationsOptions = {}): UseFhirImmunizationEvaluationsReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load immunization evaluations",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchImmunizationEvaluationsWithPolling,
        immunizationEvaluationsBundle,
        immunizationEvaluationsList
    } = useImmunizationEvaluationServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const loadImmunizationEvaluations = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);

        try {
            await fetchImmunizationEvaluationsWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load immunization evaluations:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchImmunizationEvaluationsWithPolling, errorMessage]);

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
        if (!immunizationEvaluationsBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadImmunizationEvaluations();
        }
    }, [autoLoad, patientState, immunizationEvaluationsBundle, cachedForPatientId, forceReload, loadImmunizationEvaluations]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);

    return {
        loading: guard.loading(loading, Boolean(error)),
        error,
        // Derived from the SAME condition the early returns above test, never tracked separately: a
        // hand-set flag goes stale the first time somebody adds a third reason to bail, and silently.
        attempted: Boolean(patientState),
        loadImmunizationEvaluations,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(immunizationEvaluationsBundle, null)),
        immunizationEvaluationsBundle: guard.bundle(immunizationEvaluationsBundle, null),
        immunizationEvaluationsList: guard.list(immunizationEvaluationsList)
    };
};
