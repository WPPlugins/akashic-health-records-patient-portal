import { useChartRecordStanding, useFreshAfterReauthorization, type RecordAccessStanding, type RecordFreshness } from './useRecordAccessStanding';
import { isAsOfIncomplete, isServedAtCutoff } from '../utils/searchTruncation';
import { useEffect, useState, useCallback, useMemo } from 'react';
import { isAllergyPlaceholder } from '../utils/allergyPlaceholder';
import { usePatientServiceContext, useAllergyIntoleranceServiceContext } from '../services';

import { describeFetchFailure, isRefusedRead } from '../utils/fetchFailureMessage';
import { patientCacheGuard } from '../utils/cacheOwner';
import { useChartWriteRefresh } from './useChartWriteRefresh';

interface UseFhirAllergyIntolerancesOptions {
    /** The record standing to answer to; the open chart's when not given. */
    standing?: RecordAccessStanding;
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
}

interface UseFhirAllergyIntolerancesReturn {
    /** After a reauthorization, whether this list has been read again under it. */
    freshness: RecordFreshness;
    /** Served as of a cutoff and not in full: what it left out is unknown, never none. */
    incomplete: boolean;
    loading: boolean;
    error: string | undefined;
    /** The last load was answered with a 403: refused, not lost. */
    refused: boolean;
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
    /** The service's list is this patient's. Anything else is another patient's, never this one's data. */
    listIsThisPatients: boolean;
    loadAllergyIntolerances: () => Promise<void>;
    clearError: () => void;
    allergyIntolerancesBundle: ReturnType<typeof useAllergyIntoleranceServiceContext>['allergyIntolerancesBundle'];
    allergyIntolerancesList: ReturnType<typeof useAllergyIntoleranceServiceContext>['allergyIntolerancesList'];
}

export const useFhirAllergyIntolerances = (options: UseFhirAllergyIntolerancesOptions = {}): UseFhirAllergyIntolerancesReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load allergies and intolerances",
        forceReload = false
    } = options;

    const { patientState } = usePatientServiceContext();
    const {
        fetchAllergyIntolerancesWithPolling,
        listRead,
        allergyIntolerancesBundle,
        allergyIntolerancesList,
        cachedForPatientId
    } = useAllergyIntoleranceServiceContext();
    // After a reauthorization this list is read again past every cache; until then it is not taken for current.
    const chartStanding = useChartRecordStanding().standing;
    const freshness = useFreshAfterReauthorization(options.standing ?? chartStanding, () => (
        patientState ? fetchAllergyIntolerancesWithPolling(patientState, true) : Promise.reject(new Error('No patient to read.'))),
        { resource: 'AllergyIntolerance', patientId: patientState?.id, listRead, servedAtCutoff: isServedAtCutoff(allergyIntolerancesBundle) });

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [refused, setRefused] = useState(false);

    const loadAllergyIntolerances = useCallback(async (fresh = false) => {
        if (!patientState) {
            return;
        }

        setLoading(true);
        setError(undefined);
        setRefused(false);

        try {
            await fetchAllergyIntolerancesWithPolling(patientState, fresh);
        } catch (err) {
            console.error('Failed to load allergies and intolerances:', err);
            setError(describeFetchFailure(err, errorMessage));
            setRefused(isRefusedRead(err));
        } finally {
            setLoading(false);
        }
    }, [patientState, fetchAllergyIntolerancesWithPolling, errorMessage]);
    useChartWriteRefresh('AllergyIntolerance', Boolean(autoLoad && patientState && allergyIntolerancesBundle && cachedForPatientId === patientState.id), () => loadAllergyIntolerances(true));

    const clearError = useCallback(() => {
        setError(undefined);
    }, []);

    useEffect(() => {
        if (!autoLoad) return;
        if (!patientState) return;

        // A bundle belonging to SOMEBODY ELSE is not a reason not to ask. This used to fire only when
        // there was no bundle at all, so moving between two charts left the previous patient's allergy
        // list in place with no request and nothing on screen to say it was not theirs.
        // NOT a refetch on every navigation: same patient, bundle loaded, no request.
        if (!allergyIntolerancesBundle || cachedForPatientId !== patientState.id || forceReload) {
            loadAllergyIntolerances();
        }
    }, [autoLoad, patientState, allergyIntolerancesBundle, cachedForPatientId, forceReload, loadAllergyIntolerances]);

    // The cache outlives a change of patient: hand out only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);
    const ownList = guard.list(allergyIntolerancesList);
    // Every screen reading allergies through here (the list, Now, the chart header) leaves the placeholder out.
    const allergies = useMemo(() => ownList.filter(allergy => !isAllergyPlaceholder(allergy)), [ownList]);

    return {
        freshness,
        loading: guard.loading(loading, Boolean(error) || refused),
        error,
        refused,
        // Derived from the SAME condition the early returns above test, never tracked separately: a
        // hand-set flag goes stale the first time somebody adds a third reason to bail, and silently.
        attempted: Boolean(patientState),
        listIsThisPatients: cachedForPatientId !== undefined && cachedForPatientId === patientState?.id,
        loadAllergyIntolerances,
        clearError,
        // Served as of a cutoff and not in full: what it left out is unknown, never none.
        incomplete: isAsOfIncomplete(guard.bundle(allergyIntolerancesBundle, null)),
        allergyIntolerancesBundle: guard.bundle(allergyIntolerancesBundle, null),
        allergyIntolerancesList: allergies
    };
};
