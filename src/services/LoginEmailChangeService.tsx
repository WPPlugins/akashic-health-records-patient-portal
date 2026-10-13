import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';

// Patient-initiated change of the login (sign-in) email. Three sequential server steps:
// request -> a code is emailed to the CURRENT address (proves nothing yet; opens the change)
// verify-current -> that code proves control of the current credential (the security gate)
// verify-new -> a code emailed to the NEW address confirms it, then the server commits
// The server owns all verification and the Cognito write; this is a thin transport, like
// DuplicateMatchService. fhirBaseApi already ends in /R4, so paths are appended bare.
const API_URL = environment.fhirIdentityApi;

export interface LoginEmailChangeRequestResponse {
    pendingChangeId: string;
    maskedCurrentEmail: string;
}

export interface LoginEmailChangeVerifyCurrentResponse {
    maskedNewEmail: string;
}

export interface LoginEmailChangeVerifyNewResponse {
    status: 'changed';
    maskedNewEmail: string;
    // false => the sign-in email changed in Cognito but the Patient tag failed to re-sync.
    // The change still succeeded; surface a softer note rather than an error.
    tagSynced: boolean;
}

export interface LoginEmailChangeCancelResponse {
    status: 'cancelled' | 'none';
}

export interface LoginEmailChangeResendResponse {
    // Whichever address the server actually re-sent to - the current one while the change is still
    // proving control of it, the new one after that. The client is told, never asked.
    maskedEmail: string;
}

export const useLoginEmailChangeService = () => {
    const { post } = useHttpService();

    const requestChange = useCallback((newEmail: string): Promise<LoginEmailChangeRequestResponse> => {
        return post<LoginEmailChangeRequestResponse>(`${API_URL}/patient-login-email/request`, { newEmail });
    }, [post]);

    const verifyCurrent = useCallback((pendingChangeId: string, code: string): Promise<LoginEmailChangeVerifyCurrentResponse> => {
        return post<LoginEmailChangeVerifyCurrentResponse>(`${API_URL}/patient-login-email/verify-current`, { pendingChangeId, code });
    }, [post]);

    const verifyNew = useCallback((pendingChangeId: string, code: string): Promise<LoginEmailChangeVerifyNewResponse> => {
        return post<LoginEmailChangeVerifyNewResponse>(`${API_URL}/patient-login-email/verify-new`, { pendingChangeId, code });
    }, [post]);

    // Abandons whatever change is in flight for the caller. Idempotent - safe to call when nothing
    // is open. Lets "start over" work despite the one-change-per-patient guard.
    const cancelChange = useCallback((): Promise<LoginEmailChangeCancelResponse> => {
        return post<LoginEmailChangeCancelResponse>(`${API_URL}/patient-login-email/cancel`, {});
    }, [post]);

    // Another copy of the code for the change already in flight. NOT a step: the server re-issues
    // against the record's current status, so this never advances the flow, and the request carries no
    // address - which address to mail is the server's decision, not the caller's.
    const resendCode = useCallback((pendingChangeId: string): Promise<LoginEmailChangeResendResponse> => {
        return post<LoginEmailChangeResendResponse>(`${API_URL}/patient-login-email/resend`, { pendingChangeId });
    }, [post]);

    return {
        requestChange,
        verifyCurrent,
        verifyNew,
        cancelChange,
        resendCode,
    };
};
