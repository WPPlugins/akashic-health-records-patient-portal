import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import type { PractitionerRole } from 'fhir/r4';
import { HttpError, useHttpService } from './HttpService.tsx';

/**
 * INVITE-FIRST CLINICIANS (akashic-docs identity/invite-first-clinician-contract.md).
 *
 * The practice invites a work inbox; nothing is created for the person until they sign in and accept.
 * None of these calls assigns a clinician seat: that stays the staff record's explicit act once the
 * person holds a Practitioner role here.
 *
 * These routes answer on the org-authorization gateway, not the FHIR base one.
 */

const API_URL = environment.orgAuthorizationApi;

export type ClinicianInvitationStatus = 'pending' | 'expired' | 'accepted' | 'revoked';
export type ClinicianInvitationDelivery = 'queued' | 'failed' | 'not-sent' | 'draft';

export interface ClinicianInvitation {
    id: string;
    firstname: string;
    lastname: string;
    email: string;
    npi?: string;
    kind?: 'clinician' | 'staff';
    /** The role a staff invitation will bind on acceptance; absent for clinician invitations. */
    practitionerRole?: PractitionerRole;
    status: ClinicianInvitationStatus;
    delivery: ClinicianInvitationDelivery;
    attention?: 'identity-conflict';
    createdAt: string;
    sentAt?: string;
    expiresAt: string;
    acceptedAt?: string;
    practitionerId?: string;
    practitionerRoleId?: string;
    revokedAt?: string;
}

export interface NewClinicianInvitation {
    firstname: string;
    lastname: string;
    email: string;
    npi?: string;
    personalMobile?: string;
    kind?: 'clinician' | 'staff';
    practitionerRole?: PractitionerRole;
}

export interface InvitationPreview {
    organizationName: string;
    kind?: 'clinician' | 'staff';
    firstname: string;
    lastname: string;
    invitedEmail: string;
    signedInAsInvitedEmail: boolean;
    status: 'pending' | 'accepted';
}

export type AcceptOutcome =
    // signIn: the one-time staff sign-in secret an accept returns, so the invite page reaches the workspace
    // without a second emailed code. Null or absent: the page sends them to the staff sign-in.
    | { kind: 'accepted'; organizationId: string; practitionerId?: string; practitionerRoleId?: string; signIn?: { secret: string } | null }
    | { kind: 'code-required'; invitedEmail: string }
    | { kind: 'refused'; reason: string; message: string };

const reasonOf = (error: unknown): { reason?: string; message?: string; invitedEmail?: string } =>
    error instanceof HttpError && error.body && typeof error.body === 'object'
        ? error.body as { reason?: string; message?: string; invitedEmail?: string }
        : {};

export const useClinicianInvitationService = () => {
    const { get, post } = useHttpService();

    const listInvitations = useCallback(async (): Promise<ClinicianInvitation[]> => {
        const response = await get<{ invitations?: ClinicianInvitation[] }>(`${API_URL}/clinician-invitations`);
        return response?.invitations ?? [];
    }, [get]);

    /**
     * An open invitation to the same inbox comes back as `existing` and nothing is sent again.
     * `send: false` saves a draft; resend sends it later.
     */
    const createInvitation = useCallback(
        async (invitation: NewClinicianInvitation, options: { send?: boolean } = {}): Promise<{ invitation: ClinicianInvitation; existing: boolean }> => {
            const response = await post<{ invitation: ClinicianInvitation; existing?: boolean }>(
                `${API_URL}/clinician-invitations`,
                options.send === false ? { ...invitation, send: false } : invitation,
            );
            return { invitation: response.invitation, existing: Boolean(response.existing) };
        },
        [post],
    );

    const resendInvitation = useCallback(async (id: string): Promise<ClinicianInvitation> =>
        (await post<{ invitation: ClinicianInvitation }>(`${API_URL}/clinician-invitations/${id}/resend`, {})).invitation,
    [post]);

    const revokeInvitation = useCallback(async (id: string): Promise<ClinicianInvitation> =>
        (await post<{ invitation: ClinicianInvitation }>(`${API_URL}/clinician-invitations/${id}/revoke`, {})).invitation,
    [post]);

    const previewInvitation = useCallback(async (token: string): Promise<InvitationPreview> =>
        post<InvitationPreview>(`${API_URL}/clinician-invitations/preview`, { token }),
    [post]);

    /** The server's refusals are part of the flow (a code to enter, an expired link), so they are returned. */
    const acceptInvitation = useCallback(async (token: string, code?: string): Promise<AcceptOutcome> => {
        try {
            const response = await post<{ organizationId: string; practitionerId?: string; practitionerRoleId?: string }>(
                `${API_URL}/clinician-invitations/accept`,
                code ? { token, code } : { token },
            );
            return { kind: 'accepted', ...response };
        } catch (error) {
            const body = reasonOf(error);
            if (body.reason === 'email-verification-required') {
                return { kind: 'code-required', invitedEmail: body.invitedEmail ?? '' };
            }
            if (body.reason) {
                return { kind: 'refused', reason: body.reason, message: body.message ?? 'This invitation could not be accepted.' };
            }
            throw error;
        }
    }, [post]);

    /** "Make myself the first clinician": a Practitioner role for the signed-in administrator, no seat. */
    const addMyPractitionerRole = useCallback(async (npi?: string, practitionerRole?: PractitionerRole) =>
        post<{ practitionerId: string; practitionerRoleId: string; reused: boolean }>(
            `${API_URL}/my-practitioner-role`,
            { ...(npi && { npi }), ...(practitionerRole && { practitionerRole }) },
        ),
    [post]);

    return {
        listInvitations,
        createInvitation,
        resendInvitation,
        revokeInvitation,
        previewInvitation,
        acceptInvitation,
        addMyPractitionerRole,
    };
};
