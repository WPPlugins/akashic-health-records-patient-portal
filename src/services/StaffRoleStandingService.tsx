import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import { parseRoleStanding, type RoleStandingAnswer } from '../utils/staff/staffSignInStanding';

// Answers on the org-authorization gateway, beside the invitations (handlers/StaffRoleStanding/get.ts).
const API_URL = environment.orgAuthorizationApi;

/** The answer is not one for this person, or not readable: never "everyone can sign in". */
export class RoleStandingUnreadable extends Error {
    constructor() { super('The role standing answer could not be read.'); this.name = 'RoleStandingUnreadable'; }
}

export const useStaffRoleStandingService = () => {
    const { get } = useHttpService();

    /** Which of one person's roles at this practice count, by the authorizer's own grant read. */
    const readStanding = useCallback(async (practitionerId: string, signal?: AbortSignal): Promise<RoleStandingAnswer> => {
        const body = await get<unknown>(`${API_URL}/staff-role-standing?practitioner=${encodeURIComponent(practitionerId)}`, signal ? { signal } : {});
        const answer = parseRoleStanding(body, practitionerId);
        if (!answer) throw new RoleStandingUnreadable();
        return answer;
    }, [get]);

    return { readStanding };
};
