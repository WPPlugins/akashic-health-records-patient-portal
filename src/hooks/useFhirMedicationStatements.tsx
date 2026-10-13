import { isServedAtCutoff } from '../utils/searchTruncation';
import { useChartRecordStanding, useFreshAfterReauthorization, type RecordAccessStanding, type RecordFreshness } from './useRecordAccessStanding';
import { useEffect, useState, useCallback } from 'react';
import { usePatientServiceContext, useMedicationStatementServiceContext } from '../services';

import { describeFetchFailure, isRefusedRead } from '../utils/fetchFailureMessage';

interface UseFhirMedicationStatementsOptions {
    /** The record standing to answer to; the open chart's when not given. */
    standing?: RecordAccessStanding;
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirMedicationStatementsReturn {
    /** After a reauthorization, whether this list has been read again under it. */
    freshness: RecordFreshness;
    loading: boolean;
    error: string | undefined;
    /** The last load was answered with a 403: refused, not lost. */
    refused: boolean;
    /** This patient's read has answered, one way or the other. Until then an empty list is unknown. */
    answered: boolean;
    loadMedicationStatements: () => Promise<void>;
    clearError: () => void;
    medicationStatementsBundle: ReturnType<typeof useMedicationStatementServiceContext>['medicationStatementsBundle'];
    medicationStatementsList: ReturnType<typeof useMedicationStatementServiceContext>['medicationStatementsList'];
}

export const useFhirMedicationStatements = (options: UseFhirMedicationStatementsOptions = {}): UseFhirMedicationStatementsReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load medication statements",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId,
        fetchMedicationStatementsWithPolling,
        listRead,
        medicationStatementsBundle,
        medicationStatementsList
    } = useMedicationStatementServiceContext();
    // After a reauthorization this list is read again past every cache; until then it is not taken for current.
    const chartStanding = useChartRecordStanding().standing;
    const freshness = useFreshAfterReauthorization(options.standing ?? chartStanding, () => (
        patientState ? fetchMedicationStatementsWithPolling(patientState, true) : Promise.reject(new Error('No patient to read.'))),
        { resource: 'MedicationStatement', patientId: patientState?.id, listRead, servedAtCutoff: isServedAtCutoff(medicationStatementsBundle) });

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [refused, setRefused] = useState(false);

    const loadMedicationStatements = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);
        setRefused(false);

        try {
            await fetchMedicationStatementsWithPolling(patientState);
        } catch (err) {
            console.error('Failed to load medication statements:', err);
            setError(describeFetchFailure(err, errorMessage));
            setRefused(isRefusedRead(err));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchMedicationStatementsWithPolling, errorMessage]);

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
        if (!medicationStatementsBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadMedicationStatements();
        }
    }, [autoLoad, patientState, medicationStatementsBundle, cachedForPatientId, forceReload, loadMedicationStatements]);

    return {
        freshness,
        loading,
        error,
        refused,
        answered: Boolean(error) || (Boolean(medicationStatementsBundle) && cachedForPatientId === patientState?.id),
        loadMedicationStatements,
        clearError,
        medicationStatementsBundle,
        medicationStatementsList
    };
};
