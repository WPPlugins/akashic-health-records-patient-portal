import { isAsOfIncomplete } from '../utils/searchTruncation';
import { useEffect, useState, useCallback } from 'react';
import { usePatientServiceContext, useDeviceRequestServiceContext } from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import { patientCacheGuard } from '../utils/cacheOwner';

interface UseFhirDeviceRequestsOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirDeviceRequestsReturn {
    /** Served as of a cutoff and not in full: what it left out is unknown, never none. */
    incomplete: boolean;
    loading: boolean;
    error: string | undefined;
    loadDeviceRequests: () => Promise<void>;
    clearError: () => void;
    deviceRequestsBundle: ReturnType<typeof useDeviceRequestServiceContext>['deviceRequestsBundle'];
    deviceRequestsList: ReturnType<typeof useDeviceRequestServiceContext>['deviceRequestsList'];
}

export const useFhirDeviceRequests = (options: UseFhirDeviceRequestsOptions = {}): UseFhirDeviceRequestsReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load device requests",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchDeviceRequestsWithPolling,
        deviceRequestsBundle,
        deviceRequestsList
    } = useDeviceRequestServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const loadDeviceRequests = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);

        try {
            await fetchDeviceRequestsWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load device requests:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchDeviceRequestsWithPolling, errorMessage]);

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
        if (!deviceRequestsBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadDeviceRequests();
        }
    }, [autoLoad, patientState, deviceRequestsBundle, cachedForPatientId, forceReload, loadDeviceRequests]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);

    return {
        loading: guard.loading(loading, Boolean(error)),
        error,
        loadDeviceRequests,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(deviceRequestsBundle, null)),
        deviceRequestsBundle: guard.bundle(deviceRequestsBundle, null),
        deviceRequestsList: guard.list(deviceRequestsList)
    };
};
