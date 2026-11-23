import { useCallback, useEffect, useRef, useState } from "react";
import { useOptionalAuthServiceContext, usePractitionerServiceContext, type PractitionerWithRoles } from "../services";
import { viewerEpoch } from "../utils/writeThroughHold";
import { useFhirPractitioners } from "./useFhirPractitioners";

const NONE: PractitionerWithRoles[] = [];

interface Held {
    organizationId?: string;
    practitioners: PractitionerWithRoles[];
    failed?: boolean;
}

// One practice's people, read under that practice and held here rather than in the shared staff list,
// which only staff load. The server answers a patient with its public projection of each person.
export const usePracticeClinicians = (organizationId: string | undefined) => {
    const { fetchPractitioners } = usePractitionerServiceContext();
    const [held, setHeld] = useState<Held>({ practitioners: NONE });
    const attempt = useRef<object>({});

    const refresh = useCallback(async (): Promise<void> => {
        if (!organizationId) return;
        const mine = {};
        attempt.current = mine;
        const viewer = viewerEpoch();
        // A retry after a failed first read waits again; a list already read stays while it is read again.
        setHeld((current) => (current.failed ? { practitioners: NONE } : current));
        try {
            const bundle = await fetchPractitioners(organizationId);
            if (attempt.current !== mine || viewerEpoch() !== viewer) return;
            const practitioners = (bundle.entry ?? []).flatMap((entry) => (entry.resource ? [entry.resource] : []));
            setHeld({ organizationId, practitioners });
        } catch {
            // Keep the last list for this practice; a first read that fails is a failure, not an empty practice.
            if (attempt.current !== mine || viewerEpoch() !== viewer) return;
            setHeld((current) => (current.organizationId === organizationId && !current.failed ? current
                : { organizationId, practitioners: NONE, failed: true }));
        }
    }, [organizationId, fetchPractitioners]);

    useEffect(() => {
        void refresh();
    }, [refresh]);

    const current = !!organizationId && held.organizationId === organizationId;
    return {
        practitioners: current ? held.practitioners : NONE,
        loading: !!organizationId && !current,
        failed: current && held.failed === true,
        refresh,
    };
};

/** Only a staff identity loads the shared staff list. */
export const isStaffViewer = (fhir: { resourceType?: string } | undefined): boolean => fhir?.resourceType === 'Practitioner';

// The people a screen names: staff keep the shared list, anyone else reads the portal practice's people.
export const usePortalClinicians = (): PractitionerWithRoles[] => {
    const auth = useOptionalAuthServiceContext();
    const staff = isStaffViewer(auth?.currentUser?.fhir);
    const { practitionersList } = useFhirPractitioners();
    const portal = usePracticeClinicians(staff ? undefined : auth?.wpOrganization?.current?.id ?? undefined);
    return staff ? practitionersList : portal.practitioners;
};
