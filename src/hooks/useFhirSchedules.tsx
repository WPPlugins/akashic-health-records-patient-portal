import { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from 'react';
import type { Bundle, Schedule } from 'fhir/r4';
import {
    useAuthServiceContext,
    useScheduleServiceContext,
    useStaffPermissionServiceContext,
} from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import { usePracticeUnlocked } from '../utils/practiceUnlocked';
import { onViewerChange, viewerEpoch } from '../utils/writeThroughHold';

interface UseFhirSchedulesOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
    /** The mount's read skips the held list, for a screen that books against the blocks as they are now. */
    refreshOnMount?: boolean;
    /** Use only a read made for the current practice, viewer and schedule access. */
    requireCurrentCoverage?: boolean;
}

interface UseFhirSchedulesReturn {
    /**
     * MAY THIS READER SEE STAFF SCHEDULES AT ALL? Separate from `restricted`, which answers whose.
     *
     * A stored profile of `{ schedules: level none, scope all }` is real - measured on Great River's
     * HR role - and read as scope alone it says "this reader sees everyone" about somebody who sees
     * nothing. The surface that words the empty state needs to tell those apart, because "no staff
     * schedules found for this period" is a claim about the PRACTICE and is false here.
     */
    maySeeSchedules: boolean;
    loading: boolean;
    error: string | undefined;
    /** `force` reads past the shared five-minute cache, as an explicit retry must. */
    loadSchedules: (force?: boolean) => Promise<void>;
    clearError: () => void;
    schedulesBundle: ReturnType<typeof useScheduleServiceContext>['schedulesBundle'];
    schedulesList: ReturnType<typeof useScheduleServiceContext>['schedulesList'];
    /**
 * - TRUE WHEN THIS LIST CANNOT ANSWER A QUESTION ABOUT ANYONE ELSE. The caller may only
 * see their OWN schedules, so what came back is NARROWED, not empty.
 *
 * A surface that ignores this reports *"this provider has no schedule"* about a colleague who is
 * working - a false claim about somebody's job, made with a 200 and nothing in the response to hint
 * at it.
 * `schedulesList` still returns what the caller CAN see: their own blocks are a true answer to a
 * narrower question, and emptying the list would be a second lie in the other direction.
 * It is NOT a gate. The server narrows regardless; this only decides what the screen SAYS.
 */
    restricted: boolean;
}

type ScheduleCoverage = { organizationId: string };
type CoveredRead = { coverage: ScheduleCoverage; bundle?: Bundle<Schedule>; error?: string };

export const useFhirSchedules = (options: UseFhirSchedulesOptions = {}): UseFhirSchedulesReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load schedules",
        forceReload = false,
        refreshOnMount = false,
        requireCurrentCoverage = false
    } = options;

    // `USER_ROLES` is deliberately gone from here: the fetch no longer branches on WHO IS LOOKING.
    // `userRole` remains only as an "is anyone signed in yet" guard.
    const { userRole, currentUser, currentOrganization, wpOrganization } = useAuthServiceContext();
    const organizationId = currentOrganization?.id ?? wpOrganization?.current?.id;
    const viewerId = currentUser?.fhir?.id;
    const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
    // - whose schedules this caller may see. The server narrows the search to their own roles
    // when this is `own`, and says so NOWHERE in the response.
    //
    // BOTH HALVES. The scope answers WHOSE, and it is meaningless until the reader may see any at all:
    // `{ schedules: level none, scope all }` is a real stored profile, and read as scope alone it says
    // "this reader sees everyone" about somebody who sees nothing. The server returns 200 and an empty
    // set either way, so this is the only thing that can tell the two apart.
    const { canView, schedulesScope } = useStaffPermissionServiceContext();
    const maySeeSchedules = canView('schedules');
    const {
        fetchSchedules,
        fetchSchedulesWithPolling,
        schedulesBundle,
        schedulesList
    } = useScheduleServiceContext();

    const [loading, setLoading] = useState(autoLoad && refreshOnMount);
    const [error, setError] = useState<string | undefined>();
    const [coveredRead, setCoveredRead] = useState<CoveredRead>();
    const coverage = useMemo(
        () => requireCurrentCoverage && maySeeSchedules && userRole && organizationId ? { organizationId } : undefined,
        [requireCurrentCoverage, maySeeSchedules, userRole, organizationId, schedulesScope, viewerId, viewer],
    );
    const currentCoverage = useRef(coverage);
    currentCoverage.current = coverage;
    const requestNumber = useRef(0);
    const currentRead = coverage && coveredRead?.coverage === coverage ? coveredRead : undefined;
    const coveredSchedules = useMemo(
        () => currentRead?.bundle?.entry?.flatMap(({ resource }) => resource?.resourceType === 'Schedule' ? [resource] : []) ?? [],
        [currentRead?.bundle],
    );

    const loadSchedules = useCallback(async (force = false) => {
        if (!userRole) {
            return;
        }

        if (requireCurrentCoverage) {
            if (!coverage || currentCoverage.current !== coverage) return;
            const request = ++requestNumber.current;
            const current = () => currentCoverage.current === coverage && requestNumber.current === request;
            setCoveredRead({ coverage });
            try {
                const bundle = await fetchSchedules(undefined, coverage.organizationId);
                if (current()) setCoveredRead({ coverage, bundle });
            } catch (err) {
                if (current()) setCoveredRead({ coverage, error: describeFetchFailure(err, errorMessage) });
            }
            return;
        }

        setLoading(true);
        setError(undefined);

        /*
 - ONE SCOPE OF FETCH, AND THE CLIENT NO LONGER NARROWS IT.

 This used to read: if the viewer's active workspace is Practitioner, fetch only THEIR schedules;
 otherwise fetch the organization's. That branches on WHO IS LOOKING, while every one of the
 eleven callers is asking about somebody ELSE - booking, the staff directory, a colleague's
 record. So a clinician who also holds `staff:manage` (the solo practitioner who is also the
 admin - the typical small practice this product is built for) opened a colleague's staff record
 and got a list containing only their own blocks. **Every colleague read as "no schedule."**

 AND IT WAS WORSE THAN PER-SCREEN, because the result is cached on the shared ScheduleService
 context for five minutes: whichever screen loaded FIRST fixed the scope for every screen after
 it, so switching to the Admin workspace did not widen a list that was already populated.
 An organization-wide request avoids a narrower workspace filter. It still inherits the reader's
 current schedule permissions. The coverage-sensitive path above reads separately when they change.

 It gives away nothing. The SERVER decides what this caller may see ( schedules
 scope), so an org-wide request from an `own`-scoped caller comes back narrowed anyway. The
 client-side narrowing only ever hid which question was being asked.
 */
        try {
            await fetchSchedulesWithPolling(undefined, force);
        } catch (err) {
            console.error('Failed to load schedules:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [userRole, requireCurrentCoverage, coverage, fetchSchedules, fetchSchedulesWithPolling, errorMessage]);

    // A read refused while the practice waited for its owner is asked again once it is unlocked.
    const readError = requireCurrentCoverage ? currentRead?.error : error;
    usePracticeUnlocked(() => {
        if (readError) void loadSchedules();
    });

    const clearError = useCallback(() => {
        setError(undefined);
        setCoveredRead((read) => read?.error ? { coverage: read.coverage } : read);
    }, []);

    const askedOnMount = useRef(false);
    const askedCoverage = useRef<ScheduleCoverage>();
    useEffect(() => {
        if (!autoLoad) return;
        if (!userRole) return;
        if (requireCurrentCoverage) {
            if (coverage && (forceReload || askedCoverage.current !== coverage)) {
                askedCoverage.current = coverage;
                void loadSchedules();
            }
            return;
        }

        const mountAsk = refreshOnMount && !askedOnMount.current;
        if (!schedulesBundle || forceReload || mountAsk) {
            askedOnMount.current = true;
            loadSchedules(mountAsk);
        }
    }, [autoLoad, userRole, requireCurrentCoverage, coverage, schedulesBundle, forceReload, refreshOnMount, loadSchedules]);

    return {
        loading: requireCurrentCoverage ? Boolean(coverage && !currentRead?.bundle && !readError) : loading,
        error: readError,
        loadSchedules,
        clearError,
        schedulesBundle: requireCurrentCoverage ? currentRead?.bundle ?? null : schedulesBundle,
        schedulesList: requireCurrentCoverage ? coveredSchedules : schedulesList,
        // TRUE FOR BOTH NARROWED CASES, because the consumer's question is "may I present this as
        // the practice's schedules?" and the answer is no in each. Which of the two it is travels in
        // `maySeeSchedules` for the surface that words it.
        restricted: !maySeeSchedules || schedulesScope === 'own',
        maySeeSchedules,
    };
};
