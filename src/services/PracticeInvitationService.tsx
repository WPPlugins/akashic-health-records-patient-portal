import { useMemo } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import type { SaveTransport } from '../utils/saveOperation';
import { dpopHeaderFor } from '../utils/dpopRequestHeader';
import { akashicFetch } from '../config/clientManifest';
import type { InvitationSession } from './clinicianInvitationEntry';
import { decodePracticeInvitation, type PracticeInvitation } from '../utils/practiceInvitationRecovery';
export type { PracticeInvitation } from '../utils/practiceInvitationRecovery';
export type PracticeInvitationOutcome = PracticeInvitation;
const API_URL = environment.orgAuthorizationApi;
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

type InvitationTransport = (method: 'GET' | 'POST', url: string, transport?: SaveTransport, body?: unknown) => Promise<unknown>;

const practiceInvitationService = (request: InvitationTransport) => {
    const fetchMyPracticeInvitations = async (transport?: SaveTransport): Promise<PracticeInvitation[]> => {
        const invitations: PracticeInvitation[] = [];
        const cursors = new Set<string>();
        const identities = new Set<string>();
        let cursor: string | undefined;
        for (let page = 0; page < 8; page++) {
            transport?.admit();
            const response = await request('GET', `${API_URL}/my-practice-invitations${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, transport);
            transport?.admit();
            if (!object(response) || !Array.isArray(response.invitations)) throw new Error('Invitation discovery is unavailable');
            const legacy = response.version === undefined;
            if (!legacy && (response.version !== 1 || typeof response.complete !== 'boolean')) throw new Error('Invitation discovery proof is unavailable');
            if (!legacy && response.complete === true && response.cursor !== undefined) throw new Error('Invitation discovery has contradictory page proof');
            const decoded = response.invitations.map(value => decodePracticeInvitation(value, legacy));
            for (const invitation of decoded) {
                const key = invitation.organizationId + ':' + (invitation.instance ?? invitation.createdAt);
                if (identities.has(key)) throw new Error('Invitation discovery is inconsistent');
                identities.add(key); invitations.push(invitation);
            }
            transport?.admit();
            if (legacy || response.complete === true) return invitations;
            if (typeof response.cursor !== 'string' || !/^org#[A-Za-z0-9.-]{1,64}$/.test(response.cursor) || cursors.has(response.cursor)) throw new Error('Invitation discovery is incomplete');
            cursor = response.cursor; cursors.add(cursor);
        }
        throw new Error('Invitation discovery is incomplete');
    };
    const respondToPracticeInvitation = async (organizationId: string, decision: 'accept' | 'decline' | 'continue',
        original?: Pick<PracticeInvitation, 'instance' | 'operationId'>, transport?: SaveTransport): Promise<PracticeInvitationOutcome> => {
        if (!/^[A-Za-z0-9.-]{1,64}$/.test(organizationId) || decision === 'continue' && (!original?.instance || !original.operationId)) throw new Error('Original invitation is unavailable');
        transport?.admit();
        const response = await request('POST', `${API_URL}/my-practice-invitations/${organizationId}/respond`, transport,
            { decision, ...(original?.instance ? { instance: original.instance } : {}), ...(original?.operationId ? { operationId: original.operationId } : {}) });
        transport?.admit();
        const result = decodePracticeInvitation(response);
        if (result.organizationId !== organizationId || original?.instance !== undefined && result.instance !== original.instance
            || decision === 'continue' && result.operationId !== original?.operationId
            || decision === 'decline' && result.status !== 'declined'
            || decision !== 'decline' && (result.status !== 'accepted' || !result.operationId)) throw new Error('Original invitation answer is unconfirmed');
        transport?.admit();
        return result;
    };
    return { fetchMyPracticeInvitations, respondToPracticeInvitation };
};

export const usePracticeInvitationService = () => {
    const { get, post } = useHttpService();
    return useMemo(() => practiceInvitationService((method, url, transport, body) => {
        const options = { ...transport, bypassActingAs: true, bypassOrganization: true };
        return method === 'GET' ? get<unknown>(url, options) : post<unknown>(url, body, options);
    }), [get, post]);
};

export const practiceInvitationsForSession = (session: InvitationSession) =>
    practiceInvitationService(async (method, url, transport, body) => {
        const proof = await dpopHeaderFor(method, url);
        transport?.admit();
        transport?.onSend?.();
        const response = await akashicFetch(url, {
            method,
            signal: transport?.signal,
            credentials: 'omit',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json', ...proof },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        transport?.admit('answer');
        if (!response.ok) throw new Error('Practice invitation could not be checked');
        return response.json();
    });
