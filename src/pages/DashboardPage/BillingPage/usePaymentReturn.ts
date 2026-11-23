// Invoicing Phase 3, Slice B - the return-from-redirect poll for the patient portal invoices page.
//
// After Stripe's hosted page, the browser is redirected back to the portal invoices page with
// `session_id=` on the URL (see utils/paymentFlow.buildCheckoutUrls). On mount we read that id and poll
// GET /payment/session/{id} a few times until the payment is confirmed (`paid` / invoice `balanced`) or
// the tries run out - then strip the param so a refresh doesn't re-poll. The B2 webhook also broadcasts
// `invoice.updated`, so the row may already be flipping live; both paths converging is fine.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { usePaymentServiceContext } from '../../../services/PaymentService';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { stripPaymentReturnParams } from '../../../utils/paymentFlow';
import { findCheckoutAttemptBySession, readCheckoutAttempt, writeCheckoutAttempt } from '../../../utils/invoiceCheckoutAttempt';
import { onViewerChange, viewerEpoch, writeThroughViewer, viewerScope } from '../../../utils/writeThroughHold';
import { capturePaymentReturnEntry, claimPaymentReturnEntry, isPaymentReturnEntryCurrent } from '../../../utils/paymentReturnEntry';
import { authSessionId } from '../../../services/authStorage';
import { SaveRetiredError, type SaveTransport } from '../../../utils/saveOperation';

const MAX_TRIES = 5;
const POLL_INTERVAL_MS = 1500;

export type PaymentReturnConfirmation = {
    invoiceId?: string; practiceId: string; settled: boolean; invoicePaid: boolean; epoch: number; entryId: string;
    phase: 'confirming' | 'settled' | 'invoice-paid' | 'expired' | 'unconfirmed';
};

export const usePaymentReturn = (enabled: boolean, onPaid: (confirmation: PaymentReturnConfirmation) => void) => {
    const { getPaymentSessionStatus } = usePaymentServiceContext();
    const { currentOrganization, currentUser, actingAs, credentialEpoch } = useAuthServiceContext();
    const orgId = currentOrganization?.id ?? '';
    // The poll belongs to the viewer and practice it started for; a change of either retires it for good.
    const viewerVersion = useSyncExternalStore(onViewerChange, viewerEpoch, () => 0);
    const viewer = writeThroughViewer();
    const expectedViewer = viewerScope(currentUser?.fhir?.id, actingAs?.relatedPersonId, orgId);
    // Keep the latest onPaid without re-arming the effect (its identity churns with the parent's list state).
    const onPaidRef = useRef(onPaid);
    onPaidRef.current = onPaid;
    // Survives a true page unmount, not just StrictMode's effect replay.
    const [entry] = useState(capturePaymentReturnEntry);
    // The patients host has no current practice; its return names the practice whose checkout it was.
    const practice = orgId || entry?.practiceId || '';
    const completed = useRef<number>();

    useEffect(() => {
        if (!enabled || !practice || !viewer || viewer !== expectedViewer || !entry || !credentialEpoch
            || viewerVersion !== viewerEpoch() || viewer !== writeThroughViewer()
            || authSessionId() !== credentialEpoch || completed.current === viewerVersion) return;
        const attempt = findCheckoutAttemptBySession(viewer, practice, entry.sessionId);
        const claimed = claimPaymentReturnEntry(entry, { epoch: credentialEpoch, viewer }, attempt);
        if (!claimed) return;
        const { sessionId, invoiceId, operationId } = claimed;

        // Strip the param up-front so a manual refresh mid-poll doesn't restart the whole thing.
        try {
            window.history.replaceState(null, '', stripPaymentReturnParams(window.location.href));
        } catch {
            /* replaceState can throw in rare embedded contexts — non-fatal, keep polling. */
        }

        // Recover the ORIGINAL bound operation and bill, including older checkout URLs without invoice=.
        // A URL's invoice parameter alone is not proof that this checkout paid that particular bill.
        const clearAttempt = () => {
            if (!invoiceId) return;
            try {
                const current = readCheckoutAttempt(viewer, practice, invoiceId);
                if (current && current.operationId === operationId && current.sessionId === sessionId) {
                    writeCheckoutAttempt(viewer, practice, invoiceId, null);
                }
            } catch { /* Keep recovery data if storage cannot be checked or cleared. Settlement is still confirmed. */ }
        };

        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const epoch = viewerEpoch();
        const controller = new AbortController();
        const alive = () => !cancelled && viewerEpoch() === epoch && authSessionId() === credentialEpoch
            && isPaymentReturnEntryCurrent(claimed);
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

        // Opening the bill must not wait for reconciliation or for a full invoice search.
        const notify = (phase: PaymentReturnConfirmation['phase'], settled = false, invoicePaid = false) =>
            onPaidRef.current({ invoiceId, practiceId: practice, settled, invoicePaid, epoch, phase, entryId: claimed.id });
        notify('confirming');

        const poll = async (pollAttempt: number): Promise<void> => {
            if (!alive()) return;
            try {
                const status = await getPaymentSessionStatus(sessionId, operationId, transport, ...(orgId ? [] : [practice]));
                if (!alive()) return;
                // "Payment received" is said ONLY on confirmed settlement of THIS checkout - never on the
                // provider's own say-so (`paid`) and never just because the invoice balanced elsewhere.
                if (status.settled) {
                    completed.current = epoch;
                    notify('settled', true, status.invoicePaid);
                    clearAttempt();
                    return;
                }
                if (status.invoicePaid) {
                    // Balanced by another payment: true, but it does not prove THIS checkout charged, and
                    // its own unresolved settlement (if any) is still owed - the stored id is kept.
                    completed.current = epoch;
                    toast('This invoice is now paid.');
                    notify('invoice-paid', false, true);
                    return;
                }
                // An expired session will never be paid; waiting on it would read as a payment in progress.
                if (status.sessionStatus === 'expired') {
                    completed.current = epoch;
                    notify('expired');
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
                notify('unconfirmed');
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
    }, [enabled, viewer, viewerVersion, expectedViewer, credentialEpoch, orgId, practice, entry]);
};
