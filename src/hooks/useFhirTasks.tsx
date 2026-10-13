import { useEffect, useState, useCallback } from 'react';
import { usePatientServiceContext, useTaskServiceContext } from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';

interface UseFhirTasksOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirTasksReturn {
    loading: boolean;
    error: string | undefined;
    loadTasks: () => Promise<void>;
    clearError: () => void;
    /** This patient's read has answered, one way or the other. Until then an empty list is unknown. */
    answered: boolean;
    /** The read could be asked at all: there is a patient to ask about. */
    attempted: boolean;
    tasksBundle: ReturnType<typeof useTaskServiceContext>['tasksBundle'];
    tasksList: ReturnType<typeof useTaskServiceContext>['tasksList'];
}

export const useFhirTasks = (options: UseFhirTasksOptions = {}): UseFhirTasksReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load tasks",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchTasksWithPolling,
        tasksBundle,
        tasksList
    } = useTaskServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const loadTasks = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);

        try {
            await fetchTasksWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load tasks:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchTasksWithPolling, errorMessage]);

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
        if (!tasksBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadTasks();
        }
    }, [autoLoad, patientState, tasksBundle, cachedForPatientId, forceReload, loadTasks]);

    return {
        loading,
        error,
        loadTasks,
        clearError,
        answered: Boolean(error) || (Boolean(tasksBundle) && cachedForPatientId === patientState?.id),
        attempted: Boolean(patientState),
        tasksBundle,
        tasksList
    };
};
