// src/pages/DashboardPage/BillingPage/InvoiceDetail.tsx
// Phase 2 invoicing, Task 6: a read view of one invoice - invoice number, patient reference, status
// badge, line items, and the total - plus the status-only actions gated by `canManage` AND the invoice's
// current status:
// draft -> Edit (reopens the Task 5 InvoiceEditor), Issue, Void
// issued -> Mark as paid, Void
// balanced / cancelled / entered-in-error -> read-only, no actions
// Callers pass either `invoiceId` (this component fetches it via InvoiceService.fetchInvoice) or an
// already-loaded `invoice` (e.g. a row a list already has in hand) - the prop resource always wins so a
// realtime row replacement (Task 7's broadcast hook) is reflected immediately. Not yet wired into a page:
// Task 8 (BillingPage's list) and Task 9 (receptionist tab + patient portal) mount this.
import { useCallback, useEffect, useRef, useState } from 'react';
import { OverlayActions } from '../../../components/ui/overlay-actions';
import type { Invoice, PaymentReconciliation } from 'fhir/r4';
import { Checkbox } from '../../../components/ui/checkbox';
import { Input } from '../../../components/ui/input';
import { Printer } from 'lucide-react';
import { useInvoiceServiceContext, usePaymentServiceContext } from '../../../services';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOptionalBillingContext } from '../../../services/BillingContext';
import { buildCheckoutUrls, parsePartialPayAmount } from '../../../utils/paymentFlow';
import { getPaymentGatewayConfig } from '../../../utils/paymentGateway';
import { environment } from '../../../environments/environment';
import { Alert, AlertDescription, AlertTitle } from '../../../components/ui/alert';
import { SANDBOX_DISABLED_TITLE } from '../../../components/SandboxMode/SandboxDisabled';
import {
    readInvoiceAllowPartialPay,
    readInvoiceLines,
    invoiceSubtotalCents,
    invoiceTaxCents,
    invoiceTotalCents,
    lineAmountCents,
} from '../../../utils/invoiceTransform';
import { paidCents, remainingCents, isPartiallyPaid, paymentHistory, isIncompleteLedger } from '../../../utils/paymentModel';
import { formatMoney } from '../../../utils/money';
import { formatDate } from '../../../utils/dateUtils';
import InvoiceEditor from './InvoiceEditor';
import RecordPaymentModal from './RecordPaymentModal';
import { readPendingStaffPayment, writePendingStaffPayment } from './pendingStaffPayment';
import { paymentRefusal } from './staffPaymentRefusal';
import { HttpError } from '../../../services/HttpService.tsx';
import type { RecordedPayment } from '../../../services/InvoiceService.tsx';
import InvoiceStatusModal, { type InvoiceStatusAction, type InvoiceConfirmedStatus } from './InvoiceStatusModal';
import PrintableInvoice from './PrintableInvoice';

// Invoice-display helpers now live in invoiceDisplay.ts (React-free, shared with the print model);
// re-exported here so existing `from './InvoiceDetail'` importers (InvoiceList, PatientInvoiceList) are
// unchanged.
export { invoiceNumberOf, STATUS_LABEL, statusLabel, pastDue, invoicePatientLabel } from './invoiceDisplay';
import { invoiceNumberOf, pastDueWithRemaining, invoiceState } from './invoiceDisplay';
import { InvoiceStatusMark } from './InvoiceStatusMark';
import { PAY_FROM_PRACTICE_MESSAGE, PRACTICE_READ_DEADLINE_MS } from './usePatientBills';
import { ownedRead, type ReadRequest } from '../../../utils/ownedRead';
import { viewerEpoch, writeThroughViewer } from '../../../utils/writeThroughHold';

export type InvoiceDetailProps = {
    // Provide exactly one: an id to fetch, or an already-loaded resource. Both absent renders "not found".
    invoiceId?: string;
    invoice?: Invoice;
    onChanged: (invoice: Invoice) => void;
    canManage: boolean;
    // Whether to render the "Invoice {number}" heading in this body. Default false: the two dialog mounts
    // (Billing InvoiceList, patient-portal PatientInvoiceList) already show the number in their DialogTitle,
    // so an internal heading just duplicates it. The receptionist workspace shows the PATIENT name in its
    // shared header instead of the number, so it passes true to keep the number visible here.
    showInvoiceNumber?: boolean;
    // Patient-portal ONLY: renders the "Pay now" button on an issued invoice (Slice B). Defaults false so
    // the receptionist/staff mount never shows it - the staff "Take payment" door is Slice C2, deferred.
    patientPay?: boolean;
    /** The patient's own words for the status, as the list shows them ("Due", "Cancelled"). */
    patientView?: boolean;
    /** The caller's dialog header already shows the status beside the number, so the body does not. */
    statusInHeader?: boolean;
    /**
     * The patients host, which names no practice: the practice that owns this bill. Every read of the bill and its
     * payments names it, and none is made without it. Online payment is not offered from that host at all yet.
     */
    practiceId?: string;
    /** Opened on the patients host: never an implicit-practice read, and never Pay, whether or not an owner is known. */
    patientsHost?: boolean;
};

type StatusModalState = { action: InvoiceStatusAction } | null;

const InvoiceDetail = ({ invoiceId, invoice: invoiceProp, onChanged, canManage, showInvoiceNumber = false, patientPay = false, patientView = false, statusInHeader = false, practiceId, patientsHost = false }: InvoiceDetailProps) => {
    const { fetchInvoice, setInvoiceStatus, setInvoicePartialPay, fetchInvoicePayments, recordPayment, fetchInvoiceAtPractice, fetchInvoicePaymentsAtPractice } = useInvoiceServiceContext();
    // On the patients host every read goes through the bill's owning practice, bounded and cancelled with the effect
    // that started it; with no owner known there is nothing to read. A ledger that stopped short is not a balance.
    const hostRead = <T,>(work: (request: ReadRequest) => Promise<T>, track: Set<AbortController>) => {
        if (!practiceId) return Promise.reject(new Error('BILL_OWNER_UNKNOWN'));
        return ownedRead(work, { deadlineMs: PRACTICE_READ_DEADLINE_MS, track });
    };
    const readInvoice = (id: string, fresh = false, track = new Set<AbortController>()) => (patientsHost
        ? hostRead((request) => fetchInvoiceAtPractice(id, practiceId as string, request), track)
        : fetchInvoice(id, fresh));
    const readPayments = async (id: string, track: Set<AbortController>) => {
        if (!patientsHost) return fetchInvoicePayments(id);
        const ledger = await hostRead((request) => fetchInvoicePaymentsAtPractice(id, practiceId as string, request), track);
        if (ledger.truncated) throw new Error('LEDGER_INCOMPLETE');
        return ledger.payments;
    };
    const { createCheckout } = usePaymentServiceContext();
    const { currentOrganization } = useAuthServiceContext();
    const orgId = currentOrganization?.id ?? '';
    const billing = useOptionalBillingContext();

    const [invoice, setInvoice] = useState<Invoice | undefined>(invoiceProp);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | undefined>();

    // Task 8: the invoice's payment ledger, fetched separately from the invoice resource itself (Task 7's
    // GET /R4/PaymentReconciliation?invoice=<id>). Powers the paid/remaining/partially-paid summary and
    // history below - see the effect further down.
    const [payments, setPayments] = useState<PaymentReconciliation[]>([]);
    // What has been paid is unknown until the ledger read answers, so nothing is owed or offered before then.
    const [paymentsRead, setPaymentsRead] = useState<'loading' | 'ready' | 'failed' | 'incomplete'>('loading');
    // Which invoice the ledger above was read for, so the printed bill never carries another bill's payments.
    const [paymentsFor, setPaymentsFor] = useState<string>();
    const [paymentsAttempt, setPaymentsAttempt] = useState(0);

    const [editorOpen, setEditorOpen] = useState(false);
    const [statusModal, setStatusModal] = useState<StatusModalState>(null);
    const [actionSubmitting, setActionSubmitting] = useState(false);
    const [actionError, setActionError] = useState<string | undefined>();
    const [recordOpen, setRecordOpen] = useState(false);
    const [recordSubmitting, setRecordSubmitting] = useState(false);
    const [recordError, setRecordError] = useState<string | undefined>();
    // Set while a pending payment's outcome is unknown: its retry must send the same amount under the same key.
    const [lockedCents, setLockedCents] = useState<number | undefined>();

    // Patient-portal "Pay now" state (Slice B). paySubmitting spans the checkout call up to the redirect;
    // payAtDesk is the soft no_payment_gateway fallback; payError is any other checkout failure (never a wall).
    const [paySubmitting, setPaySubmitting] = useState(false);
    // Paying online was refused: said once, and not offered again for the same viewer, practice and invoice.
    const [refusedFor, setRefusedFor] = useState<string | undefined>();
    const [payAtDesk, setPayAtDesk] = useState(false);
    const [payError, setPayError] = useState<string | undefined>();
    // Who is paying what, where. Every change of opening - viewer, practice or invoice - and unmounting retires
    // the checkouts started before it for good, so returning to an earlier opening does not revive them; the
    // viewer's epoch is also read live, for a sign-in change that has not re-rendered this page yet.
    const scope = `${writeThroughViewer() ?? ''}|${orgId}|${invoiceId ?? invoiceProp?.id ?? ''}`;
    const opening = useRef({ scope, generation: 0 });
    if (opening.current.scope !== scope) opening.current = { scope, generation: opening.current.generation + 1 };
    const payRefused = refusedFor === scope;
    useEffect(() => {
        setPaySubmitting(false);
        setPayAtDesk(false);
        setPayError(undefined);
    }, [scope]);
    useEffect(() => () => { opening.current = { scope: '', generation: opening.current.generation + 1 }; }, []);
    // The "Payment amount:" text as typed; null until edited, so it shows the remaining balance.
    // Reset per invoice so a reused dialog never carries a stale amount forward.
    const [partialAmountText, setPartialAmountText] = useState<string | null>(null);
    useEffect(() => {
        setPartialAmountText(null);
    }, [invoice?.id]);

    // Retroactive allow-partial-pay toggle (Task 6) - billing:manage staff flipping the policy flag on an
    // ALREADY-ISSUED (or otherwise non-draft) invoice, via the narrow PUT /R4/invoice-partial-pay/{id}
    // sibling endpoint rather than the status/edit flows above.
    const [partialPaySubmitting, setPartialPaySubmitting] = useState(false);
    const [partialPayError, setPartialPayError] = useState<string | undefined>();

    // A prop resource always wins over fetching - it's the freshest copy the caller has (e.g. right after
    // this same component's own onChanged, or a live broadcast replacing the row). Only fetch when the
    // caller instead hands us just an id. fetchInvoice/setInvoiceStatus are deliberately left out of the
    // dependency array (InvoiceService's identity churns whenever its shared invoiceList cache changes) -
    // this effect keys purely on invoice identity, matching InvoiceEditor's own reset-effect precedent.
    useEffect(() => {
        if (invoiceProp) {
            setInvoice(invoiceProp);
            setLoadError(undefined);
            return;
        }
        if (!invoiceId) return;
        let active = true;
        const track = new Set<AbortController>();
        setLoading(true);
        setLoadError(undefined);
        readInvoice(invoiceId, false, track)
            .then((fetched) => { if (active) setInvoice(fetched); })
            .catch((fetchError) => {
                console.error('Failed to load invoice:', fetchError);
                if (active) setLoadError('Could not load the invoice. Try again.');
            })
            .finally(() => { if (active) setLoading(false); });
        return () => {
            active = false;
            track.forEach((controller) => controller.abort());
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoiceProp, invoiceId, practiceId, patientsHost]);

    // Fetch the payment ledger whenever we have an invoice to show one for - on mount, when the caller
    // swaps in a fresh `invoice` prop (e.g. a live broadcast replacing the row one level up), and after any
    // local status-change action below re-sets `invoice` via applyUpdate. Guarded on `invoice?.id`: a
    // not-yet-loaded (fetch-by-id) invoice has nothing to look up yet. A failed fetch leaves what was paid
    // unknown: the rest of the detail still renders, but no remaining amount is stated or offered.
    useEffect(() => {
        if (!invoice?.id) {
            setPayments([]);
            setPaymentsRead('ready');
            return;
        }
        let active = true;
        const track = new Set<AbortController>();
        setPaymentsRead('loading');
        readPayments(invoice.id, track)
            .then((recs) => {
                if (!active) return;
                setPayments(recs);
                setPaymentsRead('ready');
                setPaymentsFor(invoice.id);
            })
            .catch((paymentsError) => {
                console.error('Failed to load invoice payments:', paymentsError);
                if (!active) return;
                setPayments([]);
                setPaymentsRead(isIncompleteLedger(paymentsError) ? 'incomplete' : 'failed');
                setPaymentsFor(invoice.id);
            });
        return () => {
            active = false;
            track.forEach((controller) => controller.abort());
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice, paymentsAttempt, practiceId, patientsHost]);

    const applyUpdate = useCallback((updated: Invoice) => {
        setInvoice(updated);
        onChanged(updated);
    }, [onChanged]);

    // Issue is a direct status-only PUT with no confirm - only Mark-as-paid and Void confirm first (per
    // Task 6's brief), matching the Task 5 editor's own "Issue" button.
    const handleIssue = async () => {
        if (!invoice) return;
        setActionSubmitting(true);
        setActionError(undefined);
        try {
            applyUpdate(await setInvoiceStatus(invoice, 'issued'));
        } catch (issueError) {
            console.error('Failed to issue invoice:', issueError);
            setActionError('Failed to issue the invoice. Please try again.');
        } finally {
            setActionSubmitting(false);
        }
    };

    // Void is a status write. Paid is not: Mark as Paid records the remaining balance as a payment.
    const handleConfirmStatus = async (status: InvoiceConfirmedStatus) => {
        if (!invoice) return;
        if (status === 'balanced') {
            await handleMarkPaid();
            return;
        }
        setActionSubmitting(true);
        setActionError(undefined);
        try {
            applyUpdate(await setInvoiceStatus(invoice, status));
            setStatusModal(null);
        } catch (statusError) {
            console.error('Failed to update invoice status:', statusError);
            setActionError('Failed to update the invoice. Please try again.');
        } finally {
            setActionSubmitting(false);
        }
    };

    const clearPending = (id: string) => {
        writePendingStaffPayment(orgId, id, null);
        setLockedCents(undefined);
    };

    const openRecordPayment = () => {
        const pending = invoice?.id ? readPendingStaffPayment(orgId, invoice.id) : null;
        setLockedCents(pending?.cents);
        setRecordError(pending
            ? `A payment of ${formatMoney(pending.cents)} was not confirmed. Record it again to confirm it; it will not be recorded twice.`
            : undefined);
        setRecordOpen(true);
    };

    // An unconfirmed payment stays pending after close; re-reading the ledger shows it if it did land.
    const closeRecordPayment = () => {
        if (invoice?.id && readPendingStaffPayment(orgId, invoice.id)) setPaymentsAttempt((n) => n + 1);
        setRecordOpen(false);
    };

    const refreshInvoice = async (id: string) => {
        setPaymentsAttempt((n) => n + 1);
        try {
            applyUpdate(await readInvoice(id, true));
        } catch (readFailure) {
            console.error('Failed to re-read invoice:', readFailure);
        }
    };

    // Record payment and Mark as Paid share one path: one key per amount, kept until the server confirms it.
    // Only a confirmed record or an explicit refusal clears the key; every other answer keeps it for a replay.
    const recordStaffPayment = async (id: string, amountCents: number): Promise<'recorded' | 'refused' | 'uncertain'> => {
        const attempt = readPendingStaffPayment(orgId, id) ?? { key: crypto.randomUUID(), cents: amountCents };
        writePendingStaffPayment(orgId, id, attempt);
        let result: RecordedPayment | undefined;
        try {
            result = await recordPayment(id, attempt.cents, attempt.key);
        } catch (recordFailure) {
            console.error('Failed to record payment:', recordFailure);
            const refusal = recordFailure instanceof HttpError ? paymentRefusal(recordFailure.body) : undefined;
            if (refusal) {
                clearPending(id);
                setActionError(refusal);
                await refreshInvoice(id);
                return 'refused';
            }
        }
        if (result?.outcome !== 'confirmed') {
            setLockedCents(attempt.cents);
            return 'uncertain';
        }
        // Confirmed: a failed re-read afterwards must not look like an unconfirmed payment.
        clearPending(id);
        if (!result.paid && result.invoiceStatus && result.invoiceStatus !== 'issued') {
            setActionError('The payment was recorded. This invoice is no longer open, so it was not marked paid.');
        }
        await refreshInvoice(id);
        return 'recorded';
    };

    // Replays an unconfirmed payment exactly as it was sent, whatever the invoice shows now.
    const confirmPendingPayment = async () => {
        if (!invoice?.id) return;
        const pending = readPendingStaffPayment(orgId, invoice.id);
        if (!pending) return;
        setActionSubmitting(true);
        setActionError(undefined);
        const outcome = await recordStaffPayment(invoice.id, pending.cents);
        setActionSubmitting(false);
        if (outcome === 'uncertain') {
            setActionError('We still could not confirm that payment. Try again; it will not be recorded twice.');
        }
    };

    const handleRecordPayment = async (amountCents: number) => {
        if (!invoice?.id) return;
        setRecordSubmitting(true);
        setRecordError(undefined);
        const outcome = await recordStaffPayment(invoice.id, amountCents);
        if (outcome === 'uncertain') {
            setRecordError('We could not confirm the payment was recorded. Try again to confirm it; the amount stays the same until then.');
        } else {
            setRecordOpen(false);
        }
        setRecordSubmitting(false);
    };

    // An unconfirmed payment is settled first, through Record payment, so its amount is never replaced.
    const handleMarkPaid = async () => {
        if (!invoice?.id) return;
        const id = invoice.id;
        if (readPendingStaffPayment(orgId, id)) {
            setStatusModal(null);
            openRecordPayment();
            return;
        }
        setActionSubmitting(true);
        setActionError(undefined);
        const outcome = await recordStaffPayment(id, remainingCents(invoice, payments));
        setActionSubmitting(false);
        setStatusModal(null);
        if (outcome === 'uncertain') openRecordPayment();
    };
    // Patient-portal "Pay now": open a hosted checkout session and redirect the browser to it. successUrl /
    // cancelUrl are same-origin portal URLs carrying the current HashRouter route (so the return lands back
    // on the invoices page) and NO session_id - the server appends session_id={CHECKOUT_SESSION_ID} and
    // validates the host. A no_payment_gateway result is a soft pay-at-desk message, never an error wall.
    // `amountCents` is optional (Task 9, partial pay): omitted charges the full REMAINING balance (never
    // the raw invoice total - critical after an earlier partial payment); when provided it's the patient's
    // chosen partial amount, already client-validated by parsePartialPayAmount at the call site - the
    // server independently re-validates it regardless (client validation is UX only).
    const handlePayNow = async (amountCents?: number) => {
        if (!invoice?.id || environment.inSandboxMode) return;
        const startedFor = scope;
        const generation = opening.current.generation;
        const epoch = viewerEpoch();
        const current = () => opening.current.generation === generation && viewerEpoch() === epoch;
        setPaySubmitting(true);
        setPayAtDesk(false);
        setPayError(undefined);
        const { successUrl, cancelUrl } = buildCheckoutUrls(
            window.location.origin,
            window.location.pathname,
            window.location.hash,
        );
        try {
            const result = await createCheckout(invoice.id, successUrl, cancelUrl, amountCents);
            // An answer for another viewer, practice or invoice than the one now shown neither redirects nor speaks.
            if (!current()) return;
            if (result.ok) {
                window.location.assign(result.url); // leaving the SPA for Stripe's hosted page
                return; // keep the spinner up through navigation
            }
            if (result.reason === 'no_payment_gateway') {
                setPayAtDesk(true);
            } else if (result.reason === 'invoice_not_payable') {
                setPayError('This invoice can no longer be paid online. Please contact the practice.');
            } else if (result.reason === 'payment_in_progress') {
                setPayError('A payment for this invoice is already under way. Finish it where it was opened, or try again in about half an hour.');
            } else if (result.reason === 'payments_unavailable') {
                setPayError('This practice cannot take online payments right now. Please pay at the desk or contact the practice.');
            } else if (result.reason === 'not_permitted') {
                setRefusedFor(startedFor);
                setPayError('You don’t have permission to pay this invoice online. It can still be paid at the desk.');
            } else if (result.reason === 'invalid_redirect_url') {
                // The server accepts a return address only on the practice's registered portal host, so a
                // retry from this page is refused the same way.
                setPayError(
                    "This practice can't take online payment from this page yet. Please pay at the desk or contact the practice.",
                );
            } else {
                setPayError('We could not start the payment. Please try again, or pay at the desk.');
            }
        } catch (checkoutError) {
            console.error('Failed to start checkout:', checkoutError);
            if (current()) setPayError('We could not start the payment. Please try again, or pay at the desk.');
        } finally {
            if (current()) setPaySubmitting(false);
        }
    };

    // Retroactive toggle: allowPartialPay is policy, not frozen financial content, so this works even on
    // an issued invoice - the server's own narrow endpoint (not Invoice/put.ts) enforces that boundary.
    const handleTogglePartialPay = async (next: boolean) => {
        if (!invoice?.id || invoice.status !== 'issued') return;
        setPartialPaySubmitting(true);
        setPartialPayError(undefined);
        try {
            applyUpdate(await setInvoicePartialPay(invoice.id, next));
        } catch (toggleError) {
            console.error('Failed to update allow-partial-pay:', toggleError);
            const refused = toggleError instanceof HttpError && toggleError.status === 409
                ? (toggleError.body as { message?: string } | undefined)?.message
                : undefined;
            if (refused === 'invoice_not_open') {
                setPartialPayError('This invoice is no longer open, so part payment was not changed.');
                await refreshInvoice(invoice.id);
            } else if (refused === 'invoice_changed') {
                setPartialPayError('This invoice changed while saving. Nothing was changed; try again.');
                await refreshInvoice(invoice.id);
            } else {
                setPartialPayError('Failed to update the partial payment setting. Please try again.');
            }
        } finally {
            setPartialPaySubmitting(false);
        }
    };

    if (loading) {
        return <p className="ak-status-line">Loading invoice…</p>;
    }
    if (loadError || !invoice) {
        return <p className="ak-status-line ak-status-line--error">{loadError ?? 'Invoice not found.'}</p>;
    }

    const lines = readInvoiceLines(invoice);
    // FROZEN readers - the tax stamped on THIS invoice at save time, never re-derived from the org's
    // current live tax rate (a rate change after issue must not silently reprice a past invoice).
    const subtotalCents = invoiceSubtotalCents(invoice);
    const taxCents = invoiceTaxCents(invoice);
    const totalCents = invoiceTotalCents(invoice);
    const invoiceNumber = invoiceNumberOf(invoice);

    // Task 8: partial-payment state derived from the fetched ledger (Task 7's paymentModel). When the
    // ledger fetch failed/hasn't resolved, `payments` is [] and these safely derive to paid=0,
    // remaining=totalCents, partiallyPaid=false - the summary block below just doesn't render.
    const paid = paidCents(payments);
    const remaining = remainingCents(invoice, payments);
    const partiallyPaid = isPartiallyPaid(invoice, payments);
    const history = paymentHistory(payments);
    // Past-due keys off the REMAINING balance, not just the due date: a partially-paid overdue invoice is
    // still past due (on what's left); a fully-paid-but-late one is not.
    const overdue = pastDueWithRemaining(invoice, remaining);

    const canEdit = canManage && invoice.status === 'draft';
    const canIssue = canManage && invoice.status === 'draft';
    // Only against a ledger that was read, so the amount offered is what is really still owed.
    const canRecordPayment = canManage && invoice.status === 'issued' && paymentsRead === 'ready' && remaining > 0;
    // Mark as Paid records exactly that remaining amount, so it needs the same read ledger.
    const canMarkPaid = canRecordPayment;
    const canVoid = canManage && (invoice.status === 'draft' || invoice.status === 'issued');
    // Shown whatever the invoice's state or ledger read: a payment sent but never confirmed needs its answer.
    const pendingPayment = canManage && invoice.id ? readPendingStaffPayment(orgId, invoice.id) : null;
    // Patient-portal only, and only for an invoice the patient can actually pay (issued, with something
    // still owed - a fully-paid-but-not-yet-`balanced` invoice, e.g. mid-webhook, shows no pay area).
    // Checkout refuses a practice with no processor keys. Only the signed-in read of the practice
    // (it carries meta.versionId) holds the gateway, so the anonymous copy decides nothing.
    // Checkout also refuses when the Direct Patient Payments add-on is off; only a read answer says so.
    const addOnOff = !billing?.entitlementsUnavailable
        && billing?.entitlements?.directPatientPaymentsEnabled === false;
    const onlinePaymentOff = addOnOff || (!!currentOrganization?.meta?.versionId
        && !getPaymentGatewayConfig(currentOrganization).configured);
    const payOffline = patientPay && invoice.status === 'issued' && onlinePaymentOff;
    // Staff see the same payments-off answer the patient gets.
    const staffPayOffline = canManage && !patientPay && invoice.status === 'issued' && onlinePaymentOff;
    // From the patients host the checkout cannot come back to this page yet, so it is not offered there at all.
    const payFromPractice = patientPay && patientsHost && invoice.status === 'issued';
    const canPay = patientPay && !patientsHost && invoice.status === 'issued' && paymentsRead === 'ready' && remaining > 0
        && !onlinePaymentOff;
    // Task 9: the "Pay a different amount" control is opt-in per invoice - only when the invoice's own
    // allowPartialPay policy flag is set. `canPay` already implies remaining > 0.
    const canPayPartial = canPay && readInvoiceAllowPartialPay(invoice);
    const amountText = partialAmountText ?? (remaining / 100).toFixed(2);
    const partialValidation = parsePartialPayAmount(amountText, remaining);
    const partialTouched = partialAmountText !== null;
    // One Pay button (Spencer 09-03): the typed amount when part pay is allowed, else the whole remainder.
    // The full remainder is sent without an amount so it is charged as the balance.
    const payAmountCents = canPayPartial && partialValidation.ok && partialValidation.cents < remaining
        ? partialValidation.cents
        : undefined;
    // The sandbox shows what the patient would owe but never opens a checkout; the server refuses too.
    const sandboxPay = canPay && environment.inSandboxMode;
    const payDisabled = sandboxPay || paySubmitting || payRefused || (canPayPartial && !partialValidation.ok);
    // The retroactive control (Task 6): billing:manage staff on any NON-draft invoice - a draft invoice's
    // allowPartialPay is already editable via the Edit -> InvoiceEditor toggle above, so this is the
    // "already issued (or beyond)" path. Never shown to non-managers or on the patient-portal view.
    // Only an open bill can still take part payments; a paid or voided one has nothing left to split.
    const canTogglePartialPay = canManage && invoice.status === 'issued';
    // The patient bill dialog keeps its own ruled skin (PatientInvoiceList.css); staff take the shared classes.
    const ui = (staff: string, patient: string) => (patientView ? patient : staff) || undefined;

    return (
        <div className="invoice-detail space-y-4">
            {!statusInHeader && (
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    {showInvoiceNumber && (
                        <p className="ak-section-title">Invoice {invoiceNumber ?? invoice.id}</p>
                    )}
                </div>
                {/* Status is coloured text, never a pill; an overdue bill reads Past due in place of Sent. */}
                <InvoiceStatusMark
                    state={invoiceState(invoice, overdue)}
                    audience={patientView ? 'patient' : 'staff'}
                />
            </div>
            )}

            {actionError && (
                <div className="ak-notice ak-notice--error">
                    {actionError}
                </div>
            )}

            {pendingPayment && !recordOpen && (
                <div role="alert" data-testid="pending-staff-payment" className="ak-notice ak-notice--error flex flex-col items-start gap-2">
                    <span>A payment of {formatMoney(pendingPayment.cents)} was not confirmed. Confirm it before recording anything else; it will not be recorded twice.</span>
                    <button
                        type="button"
                        className="btn btn-blue-ghost-sm"
                        disabled={actionSubmitting}
                        onClick={() => void confirmPendingPayment()}
                    >
                        Confirm payment
                    </button>
                </div>
            )}

            {/* Retroactive control: works on an already-issued invoice (allowPartialPay is payment
                policy, not frozen financial content) — hidden entirely for non-managers/the patient view. */}
            {canTogglePartialPay && (
                <div className="flex items-center gap-2">
                    <Checkbox
                        id="invoice-detail-allow-partial-pay"
                        checked={readInvoiceAllowPartialPay(invoice)}
                        disabled={partialPaySubmitting}
                        onCheckedChange={(checked) => void handleTogglePartialPay(checked === true)}
                    />
                    <label htmlFor="invoice-detail-allow-partial-pay" className="ak-label">
                        Allow partial payment
                    </label>
                </div>
            )}
            {partialPayError && (
                <div className="ak-notice ak-notice--error">
                    {partialPayError}
                </div>
            )}

            {/* The lines and their totals are one block, as the deck groups them. */}
            <div className="invoice-detail-lines space-y-4">
            <div className="space-y-2">
                <span className={ui('invoice-detail-label ak-caption', 'invoice-detail-label text-sm font-medium')}>Line items</span>
                {lines.length === 0 ? (
                    <p className={ui('ak-empty ak-empty--compact', 'text-sm text-muted-foreground')}>No line items.</p>
                ) : (
                    <div className={ui('invoice-detail-box', 'invoice-detail-box divide-y rounded border')}>
                        {lines.map((line, index) => (
                            <div key={index} className={ui('invoice-detail-line ak-row justify-between', 'invoice-detail-line flex items-center justify-between px-3 py-2 text-sm')}>
                                <span className={ui('ak-row__name', '')}>{line.description || 'Untitled line'}</span>
                                <span className={ui('ak-row__time', '')}>{formatMoney(lineAmountCents(line))}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            <div className="invoice-detail-totals space-y-1 border-t pt-3">
                {taxCents > 0 ? (
                    <>
                        <div className={ui('invoice-detail-sum ak-row justify-between', 'invoice-detail-sum flex items-center justify-between text-sm text-muted-foreground')}>
                            <span className={ui('ak-row__detail', '')}>Subtotal</span>
                            <span className={ui('ak-row__time', '')}>{formatMoney(subtotalCents)}</span>
                        </div>
                        <div className={ui('invoice-detail-sum ak-row justify-between', 'invoice-detail-sum flex items-center justify-between text-sm text-muted-foreground')}>
                            <span className={ui('ak-row__detail', '')}>Tax</span>
                            <span className={ui('ak-row__time', '')}>{formatMoney(taxCents)}</span>
                        </div>
                        <div className={ui('invoice-detail-total ak-row justify-between', 'invoice-detail-total flex items-center justify-between')}>
                            <span className={ui('ak-row__name', 'text-sm font-medium')}>Total</span>
                            <span className={ui('ak-metric__value', 'text-lg font-semibold')}>{formatMoney(totalCents)}</span>
                        </div>
                    </>
                ) : (
                    <div className={ui('invoice-detail-total ak-row justify-between', 'invoice-detail-total flex items-center justify-between')}>
                        <span className={ui('ak-row__name', 'text-sm font-medium')}>Total</span>
                        <span className={ui('ak-metric__value', 'text-lg font-semibold')}>{formatMoney(totalCents)}</span>
                    </div>
                )}
            </div>
            </div>

            {/* Task 8: paid/remaining summary + payment history — only when at least one payment has
                landed (paid > 0). A failed/empty ledger fetch leaves `paid` at 0, so this simply omits
                itself rather than showing a misleading "$0 of $X paid" line. */}
            {(paymentsRead === 'failed' || paymentsRead === 'incomplete') && (
                <div role="alert" className="ak-notice ak-notice--error flex flex-col items-start gap-2">
                    <span>
                        {paymentsRead === 'incomplete'
                            ? 'Payments on this invoice could not be read in full, so the amount still owed is not shown.'
                            : 'Payments on this invoice could not be loaded, so the amount still owed is not shown.'}
                    </span>
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setPaymentsAttempt((n) => n + 1)}>
                        Try again
                    </button>
                </div>
            )}

            {paid > 0 && (
                <div className="invoice-detail-paid space-y-2 border-t pt-3">
                    <div className={ui('invoice-detail-paid-sum ak-status-line flex-wrap', 'invoice-detail-paid-sum flex flex-wrap items-center gap-2 text-sm')}>
                        <span>
                            Paid {formatMoney(paid)} of {formatMoney(totalCents)} · {formatMoney(remaining)} remaining
                        </span>
                        {partiallyPaid && <InvoiceStatusMark state="part-paid" />}
                        {remaining === 0 && <InvoiceStatusMark state="paid" />}
                    </div>
                    {history.length > 0 && (
                        <div className={ui('invoice-detail-box', 'invoice-detail-box divide-y rounded border')}>
                            {/* Oldest first on the patient's bill, as the deck lists them. */}
                            {(patientView ? [...history].reverse() : history).map((entry, index) => (
                                <div
                                    key={index}
                                    className={ui('invoice-detail-payment ak-row justify-between', 'invoice-detail-payment flex items-center justify-between px-3 py-2 text-sm text-muted-foreground')}
                                >
                                    <span className={ui('ak-row__detail', '')}>{formatDate(entry.dateISO)}</span>
                                    <span className={ui('ak-row__time', '')}>{formatMoney(entry.amountCents)}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* Patient-portal "Pay now" feedback: pay-at-desk is a soft info note (not an error), payError
                is a recoverable failure — neither is an error wall. */}
            {payFromPractice && (
                <div className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground" data-testid="pay-from-practice">
                    {PAY_FROM_PRACTICE_MESSAGE}
                </div>
            )}
            {(payAtDesk || payOffline) && !payFromPractice && (
                <div className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    This practice has not enabled online payment. Pay at the desk or contact the practice.
                </div>
            )}
            {staffPayOffline && (
                <div className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    Patients cannot pay this invoice online yet. Record an offline payment here, or connect
                    payments in Billing &gt; Payments setup.
                </div>
            )}
            {sandboxPay && (
                <Alert>
                    <AlertTitle>{SANDBOX_DISABLED_TITLE}</AlertTitle>
                    <AlertDescription>Payments can&apos;t be made from the sandbox. You can still view this invoice.</AlertDescription>
                </Alert>
            )}
            {payError && (
                <div className="rounded bg-destructive/10 px-3 py-2 text-sm text-destructive">{payError}</div>
            )}

            {/* Opt-in per invoice (allowPartialPay). Validation is UX only; the server re-validates. */}
            {canPayPartial && (
                <div className="invoice-detail-amount flex flex-wrap items-center gap-2 rounded border px-3 py-2">
                    <label htmlFor="invoice-detail-partial-pay-amount" className="invoice-detail-amount-label text-sm text-muted-foreground">
                        Payment amount:
                    </label>
                    <div className="invoice-detail-amount-field relative w-28 shrink-0">
                        <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                            $
                        </span>
                        <Input
                            id="invoice-detail-partial-pay-amount"
                            className="pl-5"
                            value={amountText}
                            inputMode="decimal"
                            placeholder="0.00"
                            aria-invalid={partialTouched && !partialValidation.ok}
                            disabled={paySubmitting || sandboxPay}
                            onChange={(event) => setPartialAmountText(event.target.value)}
                        />
                    </div>
                    {partialTouched && !partialValidation.ok && (
                        <span className="ak-field-error">{partialValidation.error}</span>
                    )}
                </div>
            )}

            {/* Print is always available (not a mutation, not canManage-gated), so this row always
                renders; the status-only actions stay gated by canManage + the invoice's status. */}
            <OverlayActions className="invoice-detail-foot flex flex-wrap justify-end gap-2 pt-2">
                {/* The patient's bill prints from an icon, as the deck draws it; staff keep the word. */}
                {patientView ? (
                    <button type="button" className="btn btn-blue-ghost-sm" aria-label="Print" title="Print" onClick={() => window.print()}>
                        <Printer className="size-[17px]" aria-hidden="true" />
                    </button>
                ) : (
                    <button type="button" className="btn btn-blue-ghost" onClick={() => window.print()}>
                        Print
                    </button>
                )}
                {/* Paying is a commit, so it is green, as the patient-portal deck paints it. */}
                {canPay && (
                    <button
                        type="button"
                        className={patientView ? 'btn btn-green-sm' : 'btn btn-green'}
                        disabled={payDisabled}
                        onClick={() => void handlePayNow(payAmountCents)}
                    >
                        {paySubmitting ? 'Starting…' : 'Pay'}
                    </button>
                )}
                {canEdit && (
                    <button type="button" className="btn btn-blue-ghost" onClick={() => setEditorOpen(true)}>
                        Edit
                    </button>
                )}
                {canIssue && (
                    <button
                        type="button"
                        className="btn btn-blue"
                        disabled={actionSubmitting}
                        onClick={() => void handleIssue()}
                    >
                        {actionSubmitting ? 'Issuing…' : 'Issue'}
                    </button>
                )}
                {canRecordPayment && (
                    <button type="button" className="btn btn-blue-ghost" onClick={openRecordPayment}>
                        Record payment
                    </button>
                )}
                {canMarkPaid && (
                    <button
                        type="button"
                        className="btn btn-green"
                        onClick={() => setStatusModal({ action: 'paid' })}
                    >
                        Mark as Paid
                    </button>
                )}
                {canVoid && (
                    <button
                        type="button"
                        className="btn btn-red-ghost"
                        onClick={() => setStatusModal({ action: 'void' })}
                    >
                        Void
                    </button>
                )}
            </OverlayActions>

            <InvoiceEditor
                open={editorOpen}
                onOpenChange={setEditorOpen}
                invoice={invoice}
                onSaved={(saved) => {
                    applyUpdate(saved);
                    setEditorOpen(false);
                }}
            />

            <InvoiceStatusModal
                open={statusModal !== null}
                onOpenChange={(open) => {
                    if (!open) {
                        setStatusModal(null);
                        setActionError(undefined);
                    }
                }}
                action={statusModal?.action ?? 'void'}
                submitting={actionSubmitting}
                error={actionError}
                paidAmount={formatMoney(remaining)}
                onConfirm={(status) => void handleConfirmStatus(status)}
            />

            <RecordPaymentModal
                open={recordOpen}
                onOpenChange={(open) => {
                    if (recordSubmitting) return;
                    if (open) setRecordOpen(true);
                    else closeRecordPayment();
                }}
                remainingCents={remaining}
                lockedCents={lockedCents}
                allowPartialPay={readInvoiceAllowPartialPay(invoice)}
                submitting={recordSubmitting}
                error={recordError}
                onConfirm={(cents) => void handleRecordPayment(cents)}
            />

            {/* Hidden on screen; revealed only under @media print (index.css .printable-invoice). */}
            <PrintableInvoice
                invoice={invoice}
                ledger={paymentsFor === invoice.id ? { read: paymentsRead, payments } : { read: 'loading', payments: [] }}
            />
        </div>
    );
};

export default InvoiceDetail;
