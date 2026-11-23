import { useEffect, useState } from 'react';
import { environment } from '../../environments/environment';
import { useAuthServiceContext } from '../../services';
import { useHttpService } from '../../services/HttpService';
import type { StaffPractice } from './StaffPracticeLinks';

// The practices the signed-in staff member works at. A failed read lists none: the menu is a way to find a door, not a decision.
export const useMyStaffPractices = (enabled: boolean): StaffPractice[] => {
    const { get } = useHttpService();
    const { wpOrganization, currentUser } = useAuthServiceContext();
    const practiceId = wpOrganization.current?.id;
    const viewerId = currentUser?.fhir?.id;
    const [practices, setPractices] = useState<StaffPractice[]>([]);

    useEffect(() => {
        setPractices([]);
        if (!enabled || !practiceId || !viewerId) return;
        let live = true;
        get<{ practices?: StaffPractice[] }>(environment.orgAuthorizationApi + '/my-staff-practices')
            .then(answer => { if (live) setPractices(Array.isArray(answer?.practices) ? answer.practices : []); })
            .catch(() => { if (live) setPractices([]); });
        return () => { live = false; };
    }, [enabled, practiceId, viewerId, get]);

    return practices;
};
