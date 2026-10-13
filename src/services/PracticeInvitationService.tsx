import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';

// - the practices waiting on THIS person's account.
//
// Spencer, 2026-08-21: *"nobody should be able to attach your account to their organization by typing
// your address."* Founding a practice with an email that already has an account used to attach that
// account as the new practice's administrator, with every workspace granted and nothing mailed. Now it
// leaves an invitation, and this is how the account holder answers it.
//
// `environment.orgAuthorizationApi`, NOT `apiUrl` and NOT `fhirBaseApi`. Which gateway a route answers
// on is decided by WHICH SAM TEMPLATE DECLARES THE LAMBDA, never by how the endpoint reads - these two
// are in `04-org-authorization.yaml` because `02-fhir-base` is the stack that hit the 500-resource cap,
// alongside `my-organizations` which is on the same host for the same reason. Getting this wrong is a
// SILENT 404, not an error anyone can read.

const API_URL = environment.orgAuthorizationApi;

export interface PracticeInvitation {
    organizationId: string;
    organizationName: string;
    status: 'pending' | 'accepted' | 'declined';
    createdAt: string;
}

export interface PracticeInvitationOutcome {
    status: 'accepted' | 'declined';
    organizationId?: string;
    practitionerId?: string;
    practitionerRoleId?: string;
}

export const usePracticeInvitationService = () => {
    const { get, post } = useHttpService();

    /**
 * THE SERVER RETURNS ONLY WHAT IS STILL PENDING, and the client does not re-filter. Showing a
 * declined invitation back to the person who declined it re-asks a question they have already closed.
 *
 * AN EMPTY LIST IS THE NORMAL ANSWER for almost every caller, so this must never be treated as a
 * failure or rendered as an empty state - the notice simply does not appear.
 */
    const fetchMyPracticeInvitations = useCallback(
        async (): Promise<PracticeInvitation[]> => {
            const response = await get<{ invitations?: PracticeInvitation[] }>(
                `${API_URL}/my-practice-invitations`,
            );
            return response?.invitations ?? [];
        },
        [get],
    );

    /**
 * THE ORGANIZATION IS THE ONLY THING SENT, and there is deliberately no way to name a person. The
 * server keys the row on the CALLER's own subject off their verified token, so naming a practice they
 * were not invited to misses rather than reaching anything. Do not add an invitee parameter here
 * "for symmetry" - the absence is what makes the route safe.
 */
    const respondToPracticeInvitation = useCallback(
        async (organizationId: string, decision: 'accept' | 'decline'): Promise<PracticeInvitationOutcome> =>
            post<PracticeInvitationOutcome>(
                `${API_URL}/my-practice-invitations/${organizationId}/respond`,
                { decision },
            ),
        [post],
    );

    return { fetchMyPracticeInvitations, respondToPracticeInvitation };
};
