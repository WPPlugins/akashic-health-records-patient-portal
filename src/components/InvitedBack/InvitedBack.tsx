import { useCallback, useMemo, useState } from 'react';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import ClinicianInvitationNotice, { type InvitationCalls } from '../ClinicianInvitationNotice/ClinicianInvitationNotice';
import { myInvitationCallsFor, type MyInvitation } from '../../services/clinicianInvitationEntry';
import type { AcceptOutcome } from '../../services/ClinicianInvitationService';
import { signInWithOwnerSecret } from '../../services/ownerAccept';
import { forgetJustJoined, rememberJustJoined } from '../../utils/justJoinedHandoff';
import { environment } from '../../environments/environment';
import '../SandboxBanner/TenantGate.css';

// The dashboard's invitation notice, answered through the account's email instead of a link. Once joined, the
// accept's one-time staff secret opens a session that holds the new role, as the invitation page does.
export const InvitedBack = ({ invitation, organizationId, onDeclined, onOpened }: {
    invitation: MyInvitation; organizationId: string; onDeclined: (invitationId: string) => void; onOpened: () => void;
}) => {
    const { getValidToken, fetchUserInfo, admitSignIn, login } = useAuthServiceContext();
    const [openFailed, setOpenFailed] = useState(false);
    const calls = useMemo<InvitationCalls>(() => ({
        previewInvitation: async () => ({
            organizationName: invitation.organizationName, kind: invitation.kind, firstname: invitation.firstname,
            lastname: invitation.lastname, invitedEmail: invitation.invitedEmail, signedInAsInvitedEmail: true, status: 'pending',
        }),
        acceptInvitation: async (invitationId, _code, signal) => {
            const accessToken = await getValidToken();
            if (!accessToken) throw new Error('Your sign-in has ended. Sign out, then sign in again.');
            return myInvitationCallsFor({ accessToken }, organizationId).acceptMyInvitation(invitationId, signal);
        },
    }), [invitation, organizationId, getValidToken]);
    const onStage = useCallback((stage: string) => {
        if (stage === 'closed') onDeclined(invitation.id);
    }, [onDeclined, invitation.id]);

    const open = async (joined: Extract<AcceptOutcome, { kind: 'accepted' }>) => {
        try {
            const secret = joined.signIn?.secret;
            const email = secret ? (await fetchUserInfo()).email : undefined;
            if (!secret || !email) throw new Error('no staff sign-in');
            const ticket = await admitSignIn(undefined, environment.cognitoPractitionerClient);
            const tokens = await signInWithOwnerSecret(email, secret, joined.organizationId);
            if (!tokens) throw new Error('no staff sign-in');
            if (joined.practitionerId) rememberJustJoined(joined.organizationId, joined.practitionerId);
            await login(tokens, ticket);
            onOpened();
        } catch {
            forgetJustJoined();
            setOpenFailed(true);
        }
    };

    return (
        <>
            <ClinicianInvitationNotice answering={{
                token: invitation.id, calls, afterJoining: '', onJoined: (joined) => void open(joined), onStage,
                stillAddingMessage: 'We are still adding you to this practice. Come back to this page in a few minutes and choose Accept and join again.',
            }} />
            {openFailed && <p>Sign out, then sign in again to open it.</p>}
        </>
    );
};

// A member the practice removed and then invited back, whose session the practice refused: the invitation, with
// Accept and join, in place of being signed out.
export const InvitedBackGate = () => {
    const { invitedBack, logout } = useAuthServiceContext();
    const [declined, setDeclined] = useState(false);
    const decline = useCallback(() => setDeclined(true), []);
    if (!invitedBack) return null;
    return (
        <div className="sbx-unknown">
            {declined
                ? <p>You can accept it later from the invitation email.</p>
                : <InvitedBack invitation={invitedBack.invitation} organizationId={invitedBack.organizationId} onDeclined={decline} onOpened={() => undefined} />}
            <div className="sbx-actions">
                <button type="button" className="btn btn-blue-ghost" onClick={() => logout()}>Sign out</button>
            </div>
        </div>
    );
};

export default InvitedBackGate;
