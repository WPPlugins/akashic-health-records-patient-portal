import { isAsOfIncomplete } from '../utils/searchTruncation';
import { useEffect, useState, useCallback } from 'react';
import { usePatientServiceContext, useRiskAssessmentServiceContext } from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import { patientCacheGuard } from '../utils/cacheOwner';

interface UseFhirRiskAssessmentsOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirRiskAssessmentsReturn {
    /** Served as of a cutoff and not in full: what it left out is unknown, never none. */
    incomplete: boolean;
    loading: boolean;
    error: string | undefined;
    loadRiskAssessments: () => Promise<void>;
    clearError: () => void;
    riskAssessmentsBundle: ReturnType<typeof useRiskAssessmentServiceContext>['riskAssessmentsBundle'];
    riskAssessmentsList: ReturnType<typeof useRiskAssessmentServiceContext>['riskAssessmentsList'];
}

export const useFhirRiskAssessments = (options: UseFhirRiskAssessmentsOptions = {}): UseFhirRiskAssessmentsReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load risk assessments",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchRiskAssessmentsWithPolling,
        riskAssessmentsBundle,
        riskAssessmentsList
    } = useRiskAssessmentServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const loadRiskAssessments = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);

        try {
            await fetchRiskAssessmentsWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load risk assessments:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchRiskAssessmentsWithPolling, errorMessage]);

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
        if (!riskAssessmentsBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadRiskAssessments();
        }
    }, [autoLoad, patientState, riskAssessmentsBundle, cachedForPatientId, forceReload, loadRiskAssessments]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);

    return {
        loading: guard.loading(loading, Boolean(error)),
        error,
        loadRiskAssessments,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(riskAssessmentsBundle, null)),
        riskAssessmentsBundle: guard.bundle(riskAssessmentsBundle, null),
        riskAssessmentsList: guard.list(riskAssessmentsList)
    };
};
