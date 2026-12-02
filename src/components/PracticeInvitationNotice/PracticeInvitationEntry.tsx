import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { Organization } from 'fhir/r4';
import { useAuthServiceContext } from '../../services/AuthService';
import {
    endInvitationSession, sendSignInCode, signInWithCode, type CodeChallenge, type InvitationSession,
} from '../../services/clinicianInvitationEntry';
import { practiceInvitationsForSession } from '../../services/PracticeInvitationService';
import { rememberSignInEmail } from '../../utils/verifiedEmailHandoff';
import PracticeDoorCard from '../../pages/LoginPage/PracticeDoorCard';
import { InvitationOpening } from './PracticeInvitationNotice';

const accountIdOf = (session: InvitationSession): string | undefined => {
    try {
        // Used only to partition local recovery. The API verifies the bearer and takes its own subject.
        const [, payload] = session.accessToken.split('.');
        const { sub } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
        return typeof sub === 'string' && /^[A-Za-z0-9-]{1,128}$/.test(sub) ? sub : undefined;
    } catch {
        return undefined;
    }
};

const PracticeInvitationSignIn = ({ practice, practiceId }: { practice: Organization; practiceId: string }) => {
    const [email, setEmail] = useState('');
    const [code, setCode] = useState('');
    const [challenge, setChallenge] = useState<CodeChallenge>();
    const [signedIn, setSignedIn] = useState<{ session: InvitationSession; accountId: string }>();
    const [accepted, setAccepted] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const mounted = useRef(false);
    const active = useRef<InvitationSession>();
    const working = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            const session = active.current;
            active.current = undefined;
            if (session) void endInvitationSession(session);
        };
    }, []);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (working.current || active.current) return;
        working.current = true;
        setBusy(true);
        setError('');
        try {
            if (!challenge) {
                const sent = await sendSignInCode(email);
                if (mounted.current) setChallenge(sent);
                return;
            }

            const session = await signInWithCode(challenge, code);
            const accountId = accountIdOf(session);
            if (!mounted.current || !accountId) {
                void endInvitationSession(session);
                if (!accountId) throw new Error('The account could not be confirmed');
                return;
            }
            active.current = session;
            setSignedIn({ session, accountId });
            setCode('');
        } catch {
            if (mounted.current) setError(challenge
                ? 'We couldn’t sign you in with that code. Try again or request a new code.'
                : 'We couldn’t start sign-in. Check the address and try again.');
        } finally {
            working.current = false;
            if (mounted.current) setBusy(false);
        }
    };

    const api = useMemo(() => signedIn && practiceInvitationsForSession(signedIn.session), [signedIn]);
    const belongs = useCallback(() => mounted.current && active.current === signedIn?.session, [signedIn]);
    const complete = useCallback(() => setAccepted(true), []);
    const installation = JSON.stringify([window.location.origin, 'practice-invitations', practiceId]);
    return (
        <PracticeDoorCard organization={practice} sub="Practice administrator invitation">
            <div className="space-y-4">
                <h2 className="ak-page-title">Accept a practice invitation</h2>
                {accepted ? <>
                    <p>Your invitation was accepted. Sign in to the practice to review the Business Associate Agreement.</p>
                    <Link
                        to="/dashboard/organization/baa"
                        className="btn btn-blue"
                        onClick={() => rememberSignInEmail(challenge?.username ?? email)}
                    >
                        Continue to practice setup
                    </Link>
                    <p>After setup, open Referrals and choose Add referral with a code if a practice sent you one.</p>
                </> : signedIn && api ? (
                    <InvitationOpening
                        accountId={signedIn.accountId}
                        installation={installation}
                        practiceId={practiceId}
                        onAccepted={complete}
                        belongs={belongs}
                        {...api}
                    />
                ) : (
                    <form onSubmit={event => void submit(event)} className="space-y-3">
                        <p>Use the email address that received the invitation.</p>
                        {challenge ? <>
                            <label className="block" htmlFor="practice-invitation-code">Email code</label>
                            <input
                                id="practice-invitation-code" name="code" className="w-full rounded border border-border p-2"
                                autoComplete="one-time-code" inputMode="numeric" required
                                value={code} onChange={event => setCode(event.target.value)}
                            />
                        </> : <>
                            <label className="block" htmlFor="practice-invitation-email">Email address</label>
                            <input
                                id="practice-invitation-email" name="email" type="email" className="w-full rounded border border-border p-2"
                                autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)}
                            />
                        </>}
                        {error && <p role="alert">{error}</p>}
                        <button type="submit" className="btn btn-blue" disabled={busy}>
                            {challenge ? 'Sign in' : 'Send sign-in code'}
                        </button>
                        {challenge && <button type="button" className="btn btn-blue-ghost" disabled={busy}
                            onClick={() => { setChallenge(undefined); setCode(''); setError(''); }}>
                            Request a new code
                        </button>}
                    </form>
                )}
                {!accepted && <Link to="/login" className="ak-link">Back to staff sign-in</Link>}
            </div>
        </PracticeDoorCard>
    );
};

const PracticeInvitationEntry = () => {
    const { wpOrganization, isLoggedIn, logout } = useAuthServiceContext();
    const practice = wpOrganization.current;
    if (isLoggedIn) return (
        <PracticeDoorCard organization={practice} sub="Practice administrator invitation">
            <div className="space-y-4">
                <h2 className="ak-page-title">Sign out to accept a practice invitation</h2>
                <p>After signing out, choose <strong>Accept a practice administrator invitation</strong> on the staff sign-in page. Then enter the email address that received the invitation.</p>
                <button type="button" className="btn btn-blue" onClick={() => void logout()}>Sign out of this portal</button>
            </div>
        </PracticeDoorCard>
    );
    return practice?.id
        ? <PracticeInvitationSignIn key={practice.id} practice={practice} practiceId={practice.id} />
        : <p role="status">Checking the practice address…</p>;
};

export default PracticeInvitationEntry;
