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
import { parseReturnSessionId, stripPaymentReturnParams } from '../../../utils/paymentFlow';

const MAX_TRIES = 5;
const POLL_INTERVAL_MS = 1500;

export const usePaymentReturn = (enabled: boolean, onPaid: () => void) => {
    const { getPaymentSessionStatus } = usePaymentServiceContext();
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

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;

        const poll = async (attempt: number): Promise<void> => {
            if (cancelled) return;
            try {
                const status = await getPaymentSessionStatus(sessionId);
                if (cancelled) return;
                if (status.paid || status.invoiceStatus === 'balanced') {
                    toast.success('Payment received — thank you');
                    onPaidRef.current();
                    return;
                }
                // An expired session will never be paid; waiting on it would read as a payment in progress.
                if (status.sessionStatus === 'expired') {
                    toast.error('That payment did not go through and nothing was charged. You can pay again from the invoice.');
                    return;
                }
            } catch (err) {
                // 404 session_not_found or a transient failure - keep trying until tries are exhausted.
                console.error('Payment session poll failed:', err);
            }
            if (cancelled) return;
            if (attempt + 1 >= MAX_TRIES) {
                // Not a failure - the webhook may still land shortly. Soft, reassuring copy only.
                toast("We're confirming your payment; it may take a moment. Check the invoice before paying again.");
                return;
            }
            timer = setTimeout(() => void poll(attempt + 1), POLL_INTERVAL_MS);
        };

        void poll(0);

        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
        // Runs once on the portal invoices page mount; deps intentionally minimal (see refs above).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [enabled]);
};
