import { useEffect, useRef, useState, useCallback } from 'react';
import { useAuthServiceContext, usePractitionerServiceContext } from '../services';

import { describeFetchFailure, isRetryableFailure } from '../utils/fetchFailureMessage';
import { usePracticeUnlocked } from '../utils/practiceUnlocked';

interface UseFhirPractitionersOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
    /** The mount's read skips the held list, for a screen whose doors depend on who is on staff now. */
    refreshOnMount?: boolean;
}

const noPractitioners: UseFhirPractitionersReturn['practitionersList'] = [];

interface UseFhirPractitionersReturn {
    loading: boolean;
    error: string | undefined;
    /**
 * WAS THAT A BOUNDARY OR A FAULT - as a fact, not as a sentence.
 *
 * Added for: the staff Schedules page explains a permission limit gracefully twice and then
 * rendered *"Failed to load practitioners. You do not have access to this information."* about the SAME
 * denial, as a red error. One screen said both *"this is how it works"* and *"something went wrong."*
 *
 * THE PAGE MUST NOT ANSWER THIS BY READING THE MESSAGE. `describeFetchFailure` gives a denial a
 * distinctive suffix, so string-matching it would work - and it is the exact coupling that made a copy
 * edit a silent regression once already.
 * The retryability of a response is a property of the RESPONSE; it is carried here rather than reverse
 * engineered from prose.
 *
 * Additive: every existing consumer keeps `error` unchanged and can ignore this.
 */
    errorIsPermissionDenial: boolean;
    loadPractitioners: (force?: boolean) => Promise<void>;
    readCurrentPractitioners: ReturnType<typeof usePractitionerServiceContext>['readCurrentPractitioners'];
    clearError: () => void;
    practitionersBundle: ReturnType<typeof usePractitionerServiceContext>['practitionersBundle'];
    practitionersList: ReturnType<typeof usePractitionerServiceContext>['practitionersList'];
}

export const useFhirPractitioners = (options: UseFhirPractitionersOptions = {}): UseFhirPractitionersReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load practitioners",
        forceReload = false,
        refreshOnMount = false
    } = options;

    const { fetchPractitionersWithPolling, readCurrentPractitioners: readStaff, practitionersBundle, practitionersList } = usePractitionerServiceContext();
    const { currentUser } = useAuthServiceContext();
    const staffId = currentUser?.fhir?.resourceType === 'Practitioner' ? currentUser.fhir.id : undefined;
    const viewer = useRef(staffId);
    viewer.current = staffId;

    // Loading from the first render, so nothing decides on the held list before the fresh one arrives.
    const [loading, setLoading] = useState(!!staffId && autoLoad && refreshOnMount);
    const [error, setError] = useState<string | undefined>();
    const [errorIsPermissionDenial, setErrorIsPermissionDenial] = useState(false);

    const loadPractitioners = useCallback(async (force = false) => {
        if (!staffId) return;
        setLoading(true);
        setError(undefined);
        setErrorIsPermissionDenial(false);

        try {
            await fetchPractitionersWithPolling(force || forceReload);
        } catch (err) {
            if (viewer.current !== staffId) return;
            console.error('Failed to load practitioners:', err);
            setError(describeFetchFailure(err, errorMessage));
            // The same question `describeFetchFailure` just answered, kept as a fact so a caller does not
            // have to read the sentence back to find out.
            setErrorIsPermissionDenial(!isRetryableFailure(err));
        } finally {
            if (viewer.current === staffId) setLoading(false);
        }
    }, [fetchPractitionersWithPolling, errorMessage, forceReload, staffId]);

    const readCurrentPractitioners = useCallback(async () => {
        if (!staffId) return { list: noPractitioners, complete: false };
        const result = await readStaff();
        return viewer.current === staffId ? result : { list: noPractitioners, complete: false };
    }, [staffId, readStaff]);

    // A read refused while the practice waited for its owner is asked again once it is unlocked.
    usePracticeUnlocked(() => {
        if (error) void loadPractitioners(true);
    });

    const clearError = useCallback(() => {
        setError(undefined);
        setErrorIsPermissionDenial(false);
    }, []);

    // Each mount asks once even when a list is held: the service answers from it only while it is fresh,
    // so someone who joined the practice since is not missing until a full reload.
    const askedOnMount = useRef(false);
    useEffect(() => {
        askedOnMount.current = false;
        setLoading(false);
        clearError();
    }, [staffId, clearError]);
    useEffect(() => {
        if (!autoLoad || !staffId) return;

        if (!practitionersBundle || forceReload || !askedOnMount.current) {
            const mountAsk = !askedOnMount.current;
            askedOnMount.current = true;
            loadPractitioners(mountAsk && refreshOnMount);
        }
    }, [autoLoad, staffId, practitionersBundle, forceReload, loadPractitioners]);

    return {
        loading: !!staffId && loading,
        error: staffId ? error : undefined,
        errorIsPermissionDenial: !!staffId && errorIsPermissionDenial,
        loadPractitioners,
        readCurrentPractitioners,
        clearError,
        practitionersBundle: staffId ? practitionersBundle : null,
        practitionersList: staffId ? practitionersList : noPractitioners
    };
};
