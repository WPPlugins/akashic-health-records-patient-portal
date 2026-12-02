import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '../ui/alert-dialog';
import { useProofingServiceContext } from '../../services/ProofingService.tsx';
import { useProofingReturn } from '../../hooks/useProofingReturn.tsx';
import { relayServerFailure } from '../../utils/fetchFailureMessage';

// Phase 2 (full-proxy identity-proofing hard-gate), client Task 7 - the related-person
// verify-now surface. Mounted on both related-person-facing surfaces: the "helping {Patient}"
// acting view (DashboardPage's global shell) and the related person's own ProfilePage
// self-view.
//
// GATING (resolved by grep - see task-7-p2-report.md): there is no client-readable signal for
// "this related person holds a full-proxy grant." RelatedPersonAuthorityService's
// GET/PUT /related-person-authority is self-scoped to the caller-PATIENT only (server route:
// allowedRoles: [PATIENTS] - infra routes.ts), not something a related person can read about
// themselves. So this gates on proofingStatus !== 'verified' alone, with copy that stays honest
// about the condition rather than asserting a tier we can't actually see. A follow-up to gate
// strictly on the grant (once a self-read of the caller's own tier exists) is a small fast-follow,
// not this task.
/** One key, named for what it means: the PROMPT is dismissed, not the verification. */
const PROOFING_PROMPT_DISMISSED = 'akashic.proofing.promptDismissed';

const useVerificationStart = (startVerification: () => Promise<void>) => {
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) setStarting(false);
        };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, []);

    const handleVerify = async () => {
        setStarting(true);
        setError(null);
        try {
            await startVerification();
        } catch (err) {
            console.error('Failed to start identity verification:', err);
            setError(relayServerFailure(err, 'We could not open identity verification. Try again.'));
        } finally {
            setStarting(false);
        }
    };

    return { starting, error, handleVerify };
};

export const CaregiverVerifyAction = () => {
    const { getProofingStatus, startVerification, lastResult } = useProofingServiceContext();
    const { starting, error, handleVerify } = useVerificationStart(startVerification);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let currentRead = 0;
        const refresh = async () => {
            const read = ++currentRead;
            try {
                const { status } = await getProofingStatus();
                if (read === currentRead) setFailed(status === 'failed');
            } catch {
                if (read === currentRead) setFailed(false);
            }
        };
        const onPageShow = (event: PageTransitionEvent) => {
            if (event.persisted) void refresh();
        };
        setFailed(lastResult === 'failed');
        if (!lastResult) void refresh();
        window.addEventListener('pageshow', onPageShow);
        return () => {
            currentRead++;
            window.removeEventListener('pageshow', onPageShow);
        };
    }, [getProofingStatus, lastResult]);

    return (
        <div>
            {failed && <p className="ahr-family-note">Your identity check did not go through. Try again.</p>}
            <Button type="button" size="sm" onClick={() => void handleVerify()} disabled={starting}>
                {starting ? 'Verifying…' : 'Verify now'}
            </Button>
            {error && <p role="alert" className="text-destructive text-xs">{error}</p>}
        </div>
    );
};

const ProofingBanner = ({ selfCheck = false }: { selfCheck?: boolean }) => {
    const { getProofingStatus, startVerification, lastResult } = useProofingServiceContext();

    // 'loading' is a local sentinel (not a ProofingStatusValue) so we render nothing during the
    // initial fetch instead of flashing the prompt before we know the real status.
    const [status, setStatus] = useState<'loading' | 'pending' | 'verified' | 'failed' | 'expired' | 'none'>('loading');
    const { starting, error, handleVerify } = useVerificationStart(startVerification);

    /**
     * THE WAY OUT OF A PROMPT THAT OTHERWISE HAS NONE.
     *
     * Spencer, 2026-09-10: *"Identity verification should have an escape hatch if they don't want
     * to start it again. So should have a Cancel button there and a confirmation should display saying
     * what the consequence of not finishing the verification is when they click it."*
     *
     * DISMISSING IS NOT DECLINING, and the difference is the whole reason for the confirmation.
     * Nothing here writes to the server: there is no cancel route, the stored Stripe session stays
     * `pending`, and the caregiver's grant is exactly what it was a second earlier. What changes is
     * that this card stops asking. The copy must not imply anything was given up, and the door must
     * stay open - which is why the profile page keeps the same prompt.
     *
     * Per browser, per person, and deliberately not per session: a banner that comes back on the
     * next page load is not an escape hatch, it is a delay. `localStorage` can throw in a private
     * window, so every access is guarded and a failure simply leaves the banner showing - the safe
     * direction, since the prompt is the thing that protects access.
     */
    const [dismissed, setDismissed] = useState<boolean>(() => {
        try {
            return localStorage.getItem(PROOFING_PROMPT_DISMISSED) === '1';
        } catch {
            return false;
        }
    });
    const [confirmingDismiss, setConfirmingDismiss] = useState(false);

    const dismiss = () => {
        try {
            localStorage.setItem(PROOFING_PROMPT_DISMISSED, '1');
        } catch {
            // A browser that refuses storage still gets the dismissal for this render; it returns on
            // the next load. Better than refusing the gesture outright.
        }
        setConfirmingDismiss(false);
        setDismissed(true);
    };

    const refresh = useCallback(() => {
        let cancelled = false;
        (async () => {
            try {
                const { status: fetched } = await getProofingStatus();
                if (!cancelled) setStatus(fetched);
            } catch (err) {
                // Fail toward SHOWING the prompt rather than silently hiding it - a transient
                // status-fetch failure shouldn't leave a not-yet-verified caregiver believing
                // their access is active when it isn't.
                console.error('Failed to load proofing status:', err);
                if (!cancelled) setStatus('none');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [getProofingStatus]);

    useEffect(() => refresh(), [refresh, lastResult]);

    // Refresh status on return from Stripe Identity (Task 6's hook detects the return marker
    // itself and no-ops otherwise).
    useProofingReturn(useCallback(() => setStatus('verified'), []));

    if (status === 'loading' || status === 'verified') {
        return null;
    }

    // Stop asking ends the prompt, not the way back: the one action stays, quietly, where the dialog says it is.
    if (dismissed) {
        return (
            <p className="ak-field-help" data-testid="proofing-banner-quiet">
                {status === 'pending' ? 'You have not finished verifying your identity.' : 'You can verify your identity here.'}{' '}
                <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void handleVerify()} disabled={starting}>
                    {starting ? 'Verifying…' : status === 'pending' ? 'Start again' : 'Verify now'}
                </button>
                {error && <span className="text-destructive text-xs block">{error}</span>}
            </p>
        );
    }

    if (status === 'pending') {
        return (
            <Card className="border border-amber-300 bg-amber-50 px-1 py-2 gap-2" data-testid="proofing-banner">
                <CardHeader className="px-2 gap-0 mb-1">
                    <CardTitle className="flex items-center gap-2">
                        <ShieldAlert size={18} className="text-amber-600" />
                        Identity verification
                    </CardTitle>
                </CardHeader>
                <CardContent className="px-2">
                    {/*
                     * 🔻 2026-09-08 - THIS STATE WAS A DEAD END, and that is why it "just always
                     * loads". Spencer: "Why is verifying just always loading now? I've noticed that
                     * happening now for several days."
                     *
                     * `pending` is not a request in flight - it is the stored status of a Stripe
                     * Identity session that was started and never came back. Two things make it
                     * permanent. Nothing on the server ever writes `expired`: the record type
                     * reserves `expiresAt` and says in its own comment that it is "unused in v1 (no
                     * expiry)", so only a webhook can move a record off `pending`. And this branch
                     * offered no action at all, so somebody who closed the Stripe tab had no way
                     * back - the screen span forever and the button that starts a session was on
                     * the OTHER branch, unreachable.
                     *
                     * The spinner goes. A spinner is a promise that something is happening, and
                     * after the tab is closed nothing is. The words say what is actually true and
                     * the door is open again.
                     */}
                    <CardDescription className="space-y-2">
                        <p>
                            You started verifying your identity and it hasn&apos;t finished. If you
                            closed the window before the end, start again.
                        </p>
                        {/* `btn btn-green`, not <Button>: the shadcn component rendered as bare
                            text here because CardDescription's own type rules beat it, so the one
                            action on this card did not look like an action at all. */}
                        <span className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                className="btn btn-green"
                                onClick={() => void handleVerify()}
                                disabled={starting}
                            >
                                {starting ? 'Verifying…' : 'Start again'}
                            </button>
                            {/* ⚖️ A SECOND CONTROL HERE IS NOT A CANCEL IN A MODAL - this is a card on a
                                page, and the rule against a Cancel button governs dialogs. Without it the
                                only way past this card was to finish a verification the person may not
                                want to do, on a prompt that never expires. */}
                            <button
                                type="button"
                                className="btn btn-amber"
                                onClick={() => setConfirmingDismiss(true)}
                                disabled={starting}
                            >
                                Not now
                            </button>
                        </span>
                        {error && <p className="text-destructive text-xs">{error}</p>}

                        <AlertDialog open={confirmingDismiss} onOpenChange={setConfirmingDismiss}>
                            <AlertDialogContent>
                                <AlertDialogHeader>
                                    <AlertDialogTitle>Stop asking about verification?</AlertDialogTitle>
                                    {/* WHAT IT COSTS, IN THE ONLY TERMS THAT MATTER TO THE READER, and no
                                        more than is true. Verification is what turns a full-proxy
                                        caregiver grant on; until it is done that access stays off, and
                                        that is the whole of the consequence. Nothing is withdrawn and
                                        nothing expires, so the copy says neither. */}
                                    <AlertDialogDescription>
                                        {selfCheck ? 'Your identity check will stay unfinished.' : <>
                                            Until you finish verifying who you are, full caregiver access that is waiting on
                                            this check stays view-only. Anything else they allowed, such as messages or
                                            bills, still works, and nobody loses anything they have already given you.
                                        </>}
                                        <br />
                                        <br />
                                        A short link to verify stays on this page, so you can start any time.
                                    </AlertDialogDescription>
                                </AlertDialogHeader>
                                <AlertDialogFooter>
                                    <AlertDialogCancel>Keep verifying</AlertDialogCancel>
                                    <AlertDialogAction onClick={dismiss}>Stop asking</AlertDialogAction>
                                </AlertDialogFooter>
                            </AlertDialogContent>
                        </AlertDialog>
                    </CardDescription>
                </CardContent>
            </Card>
        );
    }

    // failed / expired / none
    return (
        <Card className="border border-amber-300 bg-amber-50 px-1 py-2 gap-2" data-testid="proofing-banner">
            <CardHeader className="px-2 gap-0 mb-1">
                <CardTitle className="flex items-center gap-2">
                    <ShieldAlert size={18} className="text-amber-600" />
                    Identity verification
                </CardTitle>
            </CardHeader>
            <CardContent className="px-2">
                <CardDescription className="space-y-2">
                    {status === 'failed' && <p>Your identity check did not go through. Try again.</p>}
                    <p>
                        {selfCheck ? 'Verify your identity to confirm who you are.' : <>
                            If someone has given you full caregiver access, verify your identity to
                            turn it on. Full access lets you act on their record, so we confirm who you are first.
                        </>}
                    </p>
                    <Button size="sm" onClick={() => void handleVerify()} disabled={starting}>
                        {starting ? 'Verifying…' : 'Verify now'}
                    </Button>
                    {error && <p className="text-destructive text-xs">{error}</p>}
                </CardDescription>
            </CardContent>
        </Card>
    );
};

export default ProofingBanner;
