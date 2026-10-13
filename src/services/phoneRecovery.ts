import { environment } from '../environments/environment';
import { akashicFetch } from '../config/clientManifest';

// Recovery by a patient-verified mobile, for someone who cannot sign in. Pre-session, so a plain fetch.
export type PhoneRecoveryOutcome<T> =
    | { kind: 'ok'; data: T }
    | { kind: 'refused'; message: string }
    | { kind: 'unreachable' };

const post = async <T>(step: string, body: unknown): Promise<PhoneRecoveryOutcome<T>> => {
    let response: Response;
    try {
        response = await akashicFetch(`${environment.fhirIdentityApi}/credential-recovery/${step}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
    } catch {
        return { kind: 'unreachable' };
    }
    const data = await response.json().catch(() => ({}));
    if (response.ok) return { kind: 'ok', data: data as T };
    const message = (data as { message?: unknown }).message;
    return { kind: 'refused', message: typeof message === 'string' && message ? message : 'That did not work. Try again.' };
};

export const requestPhoneRecovery = (email: string, newEmail: string) =>
    post<{ pendingChangeId: string; message: string }>('phone-request', { email, newEmail });

export const verifyPhoneRecovery = (pendingChangeId: string, code: string) =>
    post<{ maskedNewEmail: string }>('phone-verify', { pendingChangeId, code });

export const commitPhoneRecovery = (pendingChangeId: string, code: string) =>
    post<{ maskedNewEmail: string }>('phone-commit', { pendingChangeId, code });
