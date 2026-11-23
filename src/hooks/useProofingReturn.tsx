// Phase 2 (full-proxy identity-proofing hard-gate), client Task 6 - the return-from-Stripe-Identity
// poll. Modeled on pages/DashboardPage/BillingPage/usePaymentReturn.ts, with one structural
// difference: that hook keys off a `session_id` the client's own successUrl carries and Stripe
// echoes back on redirect, then polls a SESSION-scoped endpoint (GET /payment/session/{id}).
// GET /proofing/status is CALLER-scoped (no id needed to poll it), so there is no session id to
// parse off the URL; the "marker" here is instead a plain boolean query param (`proofing_return=1`)
// that ProofingService's startVerification appends to its client-built `returnUrl` before sending
// the user off to Stripe, purely to distinguish "just landed back from verification" from an
// ordinary visit. The marker convention (build/detect/strip) lives in utils/proofingFlow.ts rather
// than here so services/ProofingService.tsx can build the same marker without a services<->hooks
// circular import.
import { useEffect, useRef } from 'react';
import { useProofingServiceContext } from '../services/ProofingService.tsx';
import { hasProofingReturnMarker, stripProofingReturnMarker } from '../utils/proofingFlow';

const MAX_TRIES = 5;
const POLL_INTERVAL_MS = 1500;

export const useProofingReturn = (onVerified: () => void): void => {
    const { getProofingStatus } = useProofingServiceContext();
    // Keep the latest onVerified without re-arming the effect.
    const onVerifiedRef = useRef(onVerified);
    onVerifiedRef.current = onVerified;
    // Guard against React StrictMode's double-mount and against re-runs re-triggering a poll.
    const startedRef = useRef(false);

    useEffect(() => {
        if (startedRef.current) return;
        if (!hasProofingReturnMarker(window.location.href)) return;
        startedRef.current = true;

        // Strip the marker up-front so a manual refresh mid-poll doesn't restart the whole thing.
        try {
            window.history.replaceState(null, '', stripProofingReturnMarker(window.location.href));
        } catch {
            /* replaceState can throw in rare embedded contexts — non-fatal, keep polling. */
        }

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const poll = async (attempt: number): Promise<void> => {
            if (cancelled) return;
            try {
                const { status } = await getProofingStatus();
                if (cancelled) return;
                if (status === 'verified') {
                    onVerifiedRef.current();
                    return;
                }
            } catch (err) {
                // Transient failure - keep trying until tries are exhausted.
                console.error('Proofing status poll failed:', err);
            }
            if (cancelled) return;
            if (attempt + 1 >= MAX_TRIES) return;
            timer = setTimeout(() => void poll(attempt + 1), POLL_INTERVAL_MS);
        };

        void poll(0);

        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
        // Runs once on mount; deps intentionally minimal (see refs above).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
};
