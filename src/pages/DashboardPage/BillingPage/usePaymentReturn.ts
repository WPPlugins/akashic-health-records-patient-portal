// Invoicing Phase 3, Slice B - the return-from-redirect poll for the patient portal invoices page.
//
// After Stripe's hosted page, the browser is redirected back to the portal invoices page with
// `session_id=` on the URL (see utils/paymentFlow.buildCheckoutUrls). On mount we read that id and poll
// GET /payment/session/{id} a few times until the payment is confirmed (`paid` / invoice `balanced`) or
// the tries run out - then strip the param so a refresh doesn't re-poll. The B2 webhook also broadcasts
// `invoice.updated`, so the row may already be flipping live; both paths converging is fine.
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { usePaymentServiceContext } from '../../../services/PaymentService';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { parseReturnSessionId, stripPaymentReturnParams } from '../../../utils/paymentFlow';
import { findCheckoutAttemptBySession, writeCheckoutAttempt } from '../../../utils/invoiceCheckoutAttempt';
import { onViewerChange, viewerEpoch, writeThroughViewer } from '../../../utils/writeThroughHold';
import { SaveRetiredError, type SaveTransport } from '../../../utils/saveOperation';

const MAX_TRIES = 5;
const POLL_INTERVAL_MS = 1500;

export const usePaymentReturn = (enabled: boolean, onPaid: () => void) => {
    const { getPaymentSessionStatus } = usePaymentServiceContext();
    const { currentOrganization } = useAuthServiceContext();
    const orgId = currentOrganization?.id ?? '';
    // The poll belongs to the viewer and practice it started for; a change of either retires it for good.
    const owner = `${writeThroughViewer() ?? ''}|${orgId}`;
    // Keep the latest onPaid without re-arming the effect (its identity churns with the parent's list state).
    const onPaidRef = useRef(onPaid);
    onPaidRef.current = onPaid;
    // Guard against React StrictMode's double-mount and against re-runs re-triggering a poll.
    const startedRef = useRef(false);

    useEffect(() => {
        if (!enabled || startedRef.current) return;
        const sessionId = parseReturnSessionId(window.location.href);
        if (!sessionId) return;
        startedRef.current = true;

        // Strip the param up-front so a manual refresh mid-poll doesn't restart the whole thing.
        try {
            window.history.replaceState(null, '', stripPaymentReturnParams(window.location.href));
        } catch {
            /* replaceState can throw in rare embedded contexts — non-fatal, keep polling. */
        }

        // The return redirect only carries the session id, never the invoice id - recover which stored
        // attempt (if any) this session belongs to, so the ORIGINAL bound operation is read back rather
        // than a bare session lookup with no operation identity at all.
        const viewer = writeThroughViewer() ?? '';
        const attempt = findCheckoutAttemptBySession(viewer, orgId, sessionId);
        const clearAttempt = () => { if (attempt) writeCheckoutAttempt(viewer, orgId, attempt.invoiceId, null); };

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const epoch = viewerEpoch();
        const controller = new AbortController();
        const alive = () => !cancelled && viewerEpoch() === epoch;
        const retire = () => {
            cancelled = true;
            controller.abort();
            if (timer) clearTimeout(timer);
        };
        // Retiring stops this tab asking and telling; the payment already sent stays owed on the server.
        const stopWatching = onViewerChange(retire);
        const transport: SaveTransport = {
            admit: () => { if (!alive()) throw new SaveRetiredError(); },
            signal: controller.signal,
        };

        const poll = async (pollAttempt: number): Promise<void> => {
            if (!alive()) return;
            try {
                const status = await getPaymentSessionStatus(sessionId, attempt?.operationId, transport);
                if (!alive()) return;
                // "Payment received" is said ONLY on confirmed settlement of THIS checkout - never on the
                // provider's own say-so (`paid`) and never just because the invoice balanced elsewhere.
                if (status.settled) {
                    toast.success('Payment received — thank you');
                    clearAttempt();
                    onPaidRef.current();
                    return;
                }
                if (status.invoicePaid) {
                    // Balanced by another payment: true, but it does not prove THIS checkout charged, and
                    // its own unresolved settlement (if any) is still owed - the stored id is kept.
                    toast('This invoice is now paid.');
                    onPaidRef.current();
                    return;
                }
                // An expired session will never be paid; waiting on it would read as a payment in progress.
                if (status.sessionStatus === 'expired') {
                    toast.error('That payment did not go through and nothing was charged. You can pay again from the invoice.');
                    clearAttempt();
                    return;
                }
            } catch (err) {
                // 404 session_not_found or a transient failure - keep trying until tries are exhausted;
                // the stored id (if any) is never cleared on an unknown outcome.
                console.error('Payment session poll failed:', err);
            }
            if (!alive()) return;
            if (pollAttempt + 1 >= MAX_TRIES) {
                // Not a failure - the webhook may still land shortly. Soft, reassuring copy, and the
                // invoice's own Check again (not a second Pay) picks this operation back up.
                toast("We're confirming your payment; it may take a moment. Check the invoice before paying again.");
                return;
            }
            timer = setTimeout(() => void poll(pollAttempt + 1), POLL_INTERVAL_MS);
        };

        void poll(0);

        return () => {
            retire();
            stopWatching();
        };
        // Runs once on the portal invoices page mount, and is retired when its owner changes (see refs above).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled, owner]);
};
