import { retainPaymentReturn, paymentReturnSubject } from '../../../utils/paymentReturnSession';
// src/pages/DashboardPage/BillingPage/InvoiceDetail.tsx
// Phase 2 invoicing, Task 6: a read view of one invoice - invoice number, patient reference, status
// badge, line items, and the total - plus the status-only actions gated by `canManage` AND the invoice's
// current status:
// draft -> Edit (reopens the Task 5 InvoiceEditor), Issue, Void
// issued -> Mark as paid, Void
// balanced / cancelled / entered-in-error -> read-only, no actions
// Callers pass either `invoiceId` (this component fetches it via InvoiceService.fetchInvoice) or an
// already-loaded `invoice`. A current by-id read checks a cached row; newer broadcasts still win.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { OverlayActions } from '../../../components/ui/overlay-actions';
import type { Invoice, PaymentReconciliation } from 'fhir/r4';
import { Checkbox } from '../../../components/ui/checkbox';
import { Input } from '../../../components/ui/input';
import { Printer } from 'lucide-react';
import { useInvoiceServiceContext, usePaymentServiceContext } from '../../../services';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOptionalBillingContext } from '../../../services/BillingContext';
import { useRereadWhileSeen } from '../../../hooks/useRereadWhileSeen';
import { buildCheckoutUrls, parsePartialPayAmount } from '../../../utils/paymentFlow';
import { formatPhoneNumber } from '../../../utils/phoneNumber';
import {
    buildCheckoutRequestBody,
    legacyCheckoutHeld,
    readCheckoutAttempt,
    writeCheckoutAttempt,
    type CheckoutAttempt,
    type CheckoutOutcome,
    type CheckoutRequestBody,
    type CheckoutIntent,
} from '../../../utils/invoiceCheckoutAttempt';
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
import { paidCents, remainingCents, isPartiallyPaid, paymentHistory, isIncompleteLedger, stripeCheckoutSessions, type StaffPaymentMethod } from '../../../utils/paymentModel';
import { useInvoiceRefunds } from './useInvoiceRefunds';
import { invoiceRefundSummary } from './invoicePrintModel';
import { formatMoney } from '../../../utils/money';
import { formatDate } from '../../../utils/dateUtils';
import InvoiceEditor from './InvoiceEditor';
import { InvoiceClaimCharges } from './InvoiceClaimCharges';
import { productInvoiceClaimPath } from './ProductInvoiceClaim';
import { insuranceClearinghousePath } from './useInsuranceClearinghouseAccess';
import { billingPatientCoveragePath } from '../../../utils/insuranceRouteAvailability';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';
import { FHIR_ID, stediTestClaimFixture } from '../../../utils/stediTestFixture';
import RecordPaymentModal from './RecordPaymentModal';
import {
    beginStaffPaymentSave, clearResolvedStaffPayment, legacyStaffPaymentHeld, readPendingStaffPayment,
    settleStaffPaymentReceipt, staffPaymentSaveOwner, staffPaymentSaveResult, subscribeToStaffPaymentSaves,
    writePendingStaffPayment, type StaffPaymentReceipt,
} from './pendingStaffPayment';
import { LEGACY_HOLD_MESSAGE } from '../../../utils/stackScopedStorage';
import { paymentRefusal } from './staffPaymentRefusal';
import { HttpError } from '../../../services/HttpService.tsx';
import { useInvoicePayLinkService } from '../../../services/InvoicePayLinkService.tsx';
import { PAY_LINK_ENDED, PAY_LINK_END_FAILED, payLinkSentMessage } from './payLinkCopy';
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
import { compareVersions, holdWrite, newestById, startWrite, viewerEpoch, writeThroughViewer } from '../../../utils/writeThroughHold';
import { owningPracticeOf } from '../../../utils/billOwner';
import { createdAtOrganization } from '../../../utils/createdAtOrganization';
import { useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';

export type InvoiceDetailProps = {
    // Provide exactly one: an id to fetch, or an already-loaded resource. Both absent renders "not found".
    invoiceId?: string;
    invoice?: Invoice;
    /** Re-read this bill directly after its background payment confirmation changes. */
    refreshVersion?: number;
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
    practiceName?: string;
    /** Opened on the patients host: never an implicit-practice read, and never Pay, whether or not an owner is known. */
    patientsHost?: boolean;
};

type StatusModalState = { action: InvoiceStatusAction } | null;

// Practices whose checkout answered that they take no online payment. Kept for the page load, so a bill opened
// again does not offer Pay a second time; the public settings can say a gateway is connected when checkout knows better.
const InvoiceDetail = ({ invoiceId, invoice: invoiceProp, refreshVersion, onChanged, canManage, showInvoiceNumber = false, patientPay = false, patientView = false, statusInHeader = false, practiceId, practiceName, patientsHost = false }: InvoiceDetailProps) => {
    const readId = invoiceId ?? invoiceProp?.id;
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
    const { createCheckout, getPaymentSessionStatus, getPaymentRefundStatus, getPaymentReadiness } = usePaymentServiceContext();
    const { currentOrganization, credentialEpoch, actingAs, wpOrganization, selectedWorkspace, userRole } = useAuthServiceContext();
    const { mayCall, organizationId: capabilityPractice } = useCapabilityServiceContext();
    const orgId = currentOrganization?.id ?? '';
    // Payment runs through the bill's own practice: the signed-in one, or on the patients host the one that issued it.
    const payPractice = patientsHost ? practiceId ?? '' : orgId;
    const currentPracticeName = orgId === payPractice ? currentOrganization?.name?.trim() || undefined : undefined;
    const hostPractice = patientsHost ? payPractice : undefined;
    const billing = useOptionalBillingContext();

    const [invoice, setInvoice] = useState<Invoice | undefined>(invoiceProp);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | undefined>();
    const invoiceRef = useRef(invoice);
    invoiceRef.current = invoice;
    const changedRef = useRef(onChanged);
    changedRef.current = onChanged;
    const [readAttempt, setReadAttempt] = useState(0);
    const [refundAttempt, setRefundAttempt] = useState(0);

    // Task 8: the invoice's payment ledger, fetched separately from the invoice resource itself (Task 7's
    // GET /R4/PaymentReconciliation?invoice=<id>). Powers the paid/remaining/partially-paid summary and
    // history below - see the effect further down.
    const [indexedPayments, setPayments] = useState<PaymentReconciliation[]>([]);
    // What has been paid is unknown until the ledger read answers, so nothing is owed or offered before then.
    const [indexedRead, setPaymentsRead] = useState<'loading' | 'ready' | 'failed' | 'incomplete'>('loading');
    // Which invoice the ledger above was read for, so the printed bill never carries another bill's payments.
    const [paymentsAttempt, setPaymentsAttempt] = useState(0);

    const [editorOpen, setEditorOpen] = useState(false);
    const [claimChargesFor, setClaimChargesFor] = useState<string>();
    const [statusModal, setStatusModal] = useState<StatusModalState>(null);
    // The confirm keeps its last action while it animates closed, so a payment never flashes the Void copy.
    const shownStatusAction = useRef<InvoiceStatusAction>('void');
    if (statusModal) shownStatusAction.current = statusModal.action;
    const [actionSubmitting, setActionSubmitting] = useState(false);
    const [actionError, setActionError] = useState<string | undefined>();
    const { sendPayLink, endPayLinks } = useInvoicePayLinkService();
    const [payLinkNotice, setPayLinkNotice] = useState<{ ok: boolean; text: string } | undefined>();
    const [payLinkBusy, setPayLinkBusy] = useState(false);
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
    const [paymentReadiness, setPaymentReadiness] = useState<{
        opening: { scope: string; generation: number }; status: 'available' | 'offline';
    }>();
    const [payError, setPayError] = useState<string | undefined>();
    // The original attempt's outcome is still unknown (202/503, a lost response, a network failure):
    // offer "Check again" on the SAME operation id, never a fresh Pay.
    const [payPending, setPayPending] = useState(false);
    // The server's own remaining balance differs from what was shown when Pay was pressed; a confirmed
    // retry (if the patient chooses to continue) starts a brand-new operation id.
    const [payChanged, setPayChanged] = useState<{ remainingCents: number; currency: string; allowPartial: boolean } | undefined>();
    // An earlier attempt is still open at the provider while another amount was pressed: offered as itself.
    const [payOpen, setPayOpen] = useState<{
        url: string; amountCents: number; successUrl: string; cancelUrl: string;
        merchantName?: string; earlier: boolean; scope: string; epoch: number;
    }>();
    // Who is paying what, where. Every change of opening - viewer, practice or invoice - and unmounting retires
    // the checkouts started before it for good, so returning to an earlier opening does not revive them; the
    // viewer's epoch is also read live, for a sign-in change that has not re-rendered this page yet.
    const scope = `${writeThroughViewer() ?? ''}|${payPractice}|${invoiceId ?? invoiceProp?.id ?? ''}`;
    const opening = useRef({ scope, generation: 0 });
    if (opening.current.scope !== scope) opening.current = { scope, generation: opening.current.generation + 1 };
    const staffPaymentSaving = useSyncExternalStore(subscribeToStaffPaymentSaves,
        () => Boolean(canManage && readId && staffPaymentSaveOwner(orgId, readId)));
    const paymentResult = useSyncExternalStore(subscribeToStaffPaymentSaves,
        () => canManage && !patientsHost && orgId && readId ? staffPaymentSaveResult(orgId, readId) : undefined);
    const paymentViewer = viewerEpoch();
    const [paymentsFor, setPaymentsFor] = useState<typeof opening.current>();
    const observedInvoice = useRef<{ opening: typeof opening.current; invoice: Invoice }>();
    const handledReceipt = useRef<{ opening: typeof opening.current; receipt: StaffPaymentReceipt }>();
    const handledRefusal = useRef<{ opening: typeof opening.current; refusal: { message: string } }>();
    const confirmation = invoice?.id === readId ? paymentResult?.receipt : undefined;
    const useIndexedPayments = paymentsFor === opening.current;
    const payments = useIndexedPayments ? indexedPayments : [];
    const unindexedPayments = confirmation?.payments.filter((confirmed) =>
        !payments.some((indexed) => indexed.id === confirmed.id)) ?? [];
    const visiblePayments = unindexedPayments.length ? [...payments, ...unindexedPayments] : payments;
    let paymentsRead = useIndexedPayments ? indexedRead : 'loading';
    if (invoice && confirmation?.payments.length && (unindexedPayments.length || paymentsRead !== 'ready')) {
        if (remainingCents(invoice, visiblePayments) <= confirmation.remainingCents) paymentsRead = 'ready';
        else if (paymentsRead === 'ready') paymentsRead = 'incomplete';
    }
    const refundStatus = useInvoiceRefunds(
        paymentsRead === 'ready' ? stripeCheckoutSessions(visiblePayments) : [],
        (invoice?.totalGross?.currency ?? 'USD').toLowerCase(), scope,
        readAttempt + refundAttempt, getPaymentRefundStatus, hostPractice,
    );
    const payRefused = refusedFor === scope;
    const remaining = invoice ? remainingCents(invoice, visiblePayments) : 0;
    // The local billing answer belongs to the active practice. Other bills use their own practice’s checkout.
    const paysThroughBillPractice = patientsHost && Boolean(practiceId) && payPractice !== orgId;
    const paymentEntitlements = !paysThroughBillPractice && !billing?.entitlementsUnavailable
        ? billing?.entitlements : undefined;
    const directPayments = paymentEntitlements?.directPatientPaymentsEnabled;
    const gatewayOff = paymentEntitlements?.onlinePaymentReady === false
        || (paymentEntitlements?.onlinePaymentReady === undefined && !paysThroughBillPractice && !!currentOrganization?.meta?.versionId
            && !getPaymentGatewayConfig(currentOrganization).configured);
    const onlinePaymentAvailable = directPayments === true && !gatewayOff;
    const observedReadiness = paymentReadiness?.opening === opening.current ? paymentReadiness.status : undefined;
    const onlinePaymentOff = observedReadiness === 'offline' || (observedReadiness === undefined && (directPayments === false || gatewayOff));
    const invoicePaymentAvailable = observedReadiness === 'available'
        || (observedReadiness === undefined && (onlinePaymentAvailable || paysThroughBillPractice));
    const refreshPaymentReadiness = Boolean(payPractice && patientPay
        && invoice?.status === 'issued' && remaining > 0 && !environment.inSandboxMode);
    const readinessReads = useSaveScope(refreshPaymentReadiness ? scope : undefined);
    useRereadWhileSeen(refreshPaymentReadiness, async (signal) => {
        const owner = opening.current;
        const operation = readinessReads.start(PRACTICE_READ_DEADLINE_MS);
        const stop = () => operation.retire();
        signal.addEventListener('abort', stop, { once: true });
        try {
            const answer = await operation.step(() => getPaymentReadiness(payPractice, operation.transport));
            if (answer.directPatientPaymentsEnabled === false || answer.onlinePaymentReady === false) {
                setPaymentReadiness({ opening: owner, status: 'offline' });
            } else if (answer.directPatientPaymentsEnabled === true && answer.onlinePaymentReady === true) {
                setPaymentReadiness({ opening: owner, status: 'available' });
            }
        } finally {
            signal.removeEventListener('abort', stop);
            operation.retire();
        }
    });
    const canPay = patientPay && (!patientsHost || Boolean(practiceId)) && invoice?.status === 'issued'
        && paymentsRead === 'ready' && remaining > 0 && invoicePaymentAvailable;
    const payOwner = canPay && !environment.inSandboxMode && !payRefused ? scope : undefined;
    const livePayOwner = useRef(payOwner);
    livePayOwner.current = payOwner;
    const checkoutHandoff = payOwner && payOpen?.scope === payOwner && payOpen.epoch === viewerEpoch()
        ? payOpen : undefined;
    const liveHandoff = useRef(checkoutHandoff);
    liveHandoff.current = checkoutHandoff;
    const payScope = useSaveScope(payOwner, () => {
        setPayOpen(undefined);
        setPaySubmitting(false);
    });
    useEffect(() => {
        setPaySubmitting(false);
        setPayError(undefined);
        setPayPending(false);
        setPayChanged(undefined);
        setPayOpen(undefined);
        setActionSubmitting(false);
        setActionError(undefined);
        setStatusModal(null);
        setRecordSubmitting(false);
        setRecordOpen(false);
        setRecordError(undefined);
        setLockedCents(undefined);
    }, [scope]);
    useEffect(() => {
        if (opening.current.scope !== scope) opening.current = { scope, generation: opening.current.generation + 1 };
        return () => {
            if (opening.current.scope === scope) opening.current = { scope: '', generation: opening.current.generation + 1 };
        };
    }, [scope]);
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

    useRereadOnReturn(() => setReadAttempt(attempt => attempt + 1), !editorOpen && !recordOpen && !statusModal && !actionSubmitting);

    // A list or broadcast can supply a newer copy while the by-id read is still in flight.
    useEffect(() => {
        if (invoiceProp) {
            setInvoice(current => current && current.id === invoiceProp.id && compareVersions(invoiceProp, current) === -1 ? current : invoiceProp);
            setLoadError(undefined);
        }
    }, [invoiceProp]);

    useEffect(() => {
        const id = readId;
        if (!id) return;
        let active = true;
        const startedOpening = opening.current;
        const epoch = viewerEpoch();
        const started = startWrite();
        const track = new Set<AbortController>();
        setLoading(true);
        setLoadError(undefined);
        readInvoice(id, true, track)
            .then((fetched) => {
                if (!active || viewerEpoch() !== epoch || fetched.id !== id) return;
                observedInvoice.current = { opening: startedOpening, invoice: fetched };
                const current = invoiceRef.current;
                if (current?.id === id && compareVersions(fetched, current) === -1) return;
                // Keep an observed newer version while the search index catches up.
                if (current?.id === id && compareVersions(fetched, current) === 1) holdWrite(fetched, Date.now(), started);
                invoiceRef.current = fetched;
                setInvoice(fetched);
                changedRef.current(fetched);
            })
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
    }, [readId, practiceId, patientsHost, scope, readAttempt, refreshVersion]);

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
        const started = opening.current;
        const track = new Set<AbortController>();
        setPaymentsRead('loading');
        readPayments(invoice.id, track)
            .then((recs) => {
                if (!active || opening.current !== started) return;
                setPayments(recs);
                setPaymentsRead('ready');
                setPaymentsFor(started);
            })
            .catch((paymentsError) => {
                console.error('Failed to load invoice payments:', paymentsError);
                if (!active || opening.current !== started) return;
                setPayments([]);
                setPaymentsRead(isIncompleteLedger(paymentsError) ? 'incomplete' : 'failed');
                setPaymentsFor(started);
            });
        return () => {
            active = false;
            track.forEach((controller) => controller.abort());
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [invoice, paymentsAttempt, practiceId, patientsHost, scope]);

    const applyUpdate = useCallback((updated: Invoice) => {
        invoiceRef.current = updated;
        setInvoice(updated);
        changedRef.current(updated);
    }, []);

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
            setActionError('We could not issue the invoice. Try again.');
        } finally {
            setActionSubmitting(false);
        }
    };

    // Void is a status write. Paid is not: Record full payment records the remaining balance as a payment.
    const handleConfirmStatus = async (status: InvoiceConfirmedStatus, method?: StaffPaymentMethod) => {
        if (!invoice) return;
        if (status === 'balanced') {
            await handleMarkPaid(method);
            return;
        }
        setActionSubmitting(true);
        setActionError(undefined);
        try {
            applyUpdate(await setInvoiceStatus(invoice, status));
            setStatusModal(null);
        } catch (statusError) {
            console.error('Failed to update invoice status:', statusError);
            setActionError('We could not update the invoice. Try again.');
        } finally {
            setActionSubmitting(false);
        }
    };

    const openRecordPayment = () => {
        const id = invoice?.id;
        if (!id || staffPaymentSaveOwner(orgId, id)) return;
        const pending = readPendingStaffPayment(orgId, id);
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
        const started = opening.current;
        const epoch = viewerEpoch();
        setPaymentsAttempt((n) => n + 1);
        try {
            const updated = await readInvoice(id, true);
            const current = invoiceRef.current;
            if (opening.current !== started || viewerEpoch() !== epoch || updated.id !== id) return;
            observedInvoice.current = { opening: started, invoice: updated };
            if (!current || current.id === id && compareVersions(updated, current) !== -1) applyUpdate(updated);
        } catch (readFailure) {
            console.error('Failed to re-read invoice:', readFailure);
        }
    };

    const refusal = paymentResult?.refusal;
    useEffect(() => {
        if (!refusal || !readId || invoice?.id !== readId || viewerEpoch() !== paymentViewer
            || (handledRefusal.current?.opening === opening.current && handledRefusal.current.refusal === refusal)) return;
        handledRefusal.current = { opening: opening.current, refusal };
        setActionError(undefined);
        setLockedCents(undefined);
        setRecordOpen(false);
        setStatusModal(current => current?.action === 'paid' ? null : current);
        void refreshInvoice(readId);
    }, [refusal, readId, invoice?.id, refreshInvoice, paymentViewer]);

    useEffect(() => {
        const current = invoiceRef.current;
        if (!confirmation || !readId || current?.id !== readId || viewerEpoch() !== paymentViewer
            || (handledReceipt.current?.opening === opening.current && handledReceipt.current.receipt === confirmation)) return;
        handledReceipt.current = { opening: opening.current, receipt: confirmation };
        setLockedCents(undefined);
        setRecordOpen(false);
        setStatusModal(modal => modal?.action === 'paid' ? null : modal);
        if (!confirmation.paid && confirmation.invoiceStatus && confirmation.invoiceStatus !== 'issued') {
            setActionError('The payment was recorded. This invoice is no longer open, so it was not marked paid.');
        }
        const { invoice: snapshot, before } = confirmation;
        const sameObservedVersion = current === before || (before && current.status === before.status && compareVersions(current, before) === 0);
        if (snapshot) {
            const order = compareVersions(snapshot, current);
            if (order === 1 || (order !== -1 && sameObservedVersion)) {
                holdWrite(snapshot, Date.now(), confirmation.write);
                applyUpdate(snapshot);
            }
        } else if (sameObservedVersion && current.status === 'issued' && confirmation.paid && confirmation.invoiceStatus === 'balanced') {
            applyUpdate({ ...current, status: 'balanced' });
        } else {
            void refreshInvoice(readId);
            return;
        }
        setPaymentsAttempt(n => n + 1);
    }, [confirmation, readId, applyUpdate, refreshInvoice, paymentViewer]);

    useEffect(() => {
        const observed = observedInvoice.current;
        const snapshot = confirmation?.invoice;
        if (!confirmation || !readId || !observed || observed.opening !== opening.current
            || !useIndexedPayments || indexedRead !== 'ready' || unindexedPayments.length) return;
        const order = snapshot && compareVersions(observed.invoice, snapshot);
        if (order === 0 || order === 1 || (!snapshot && observed.invoice.status === confirmation.invoiceStatus)) {
            settleStaffPaymentReceipt(orgId, readId, confirmation);
        }
    }, [confirmation, readId, invoice, loading, useIndexedPayments, indexedRead, unindexedPayments.length, orgId]);

    // Both staff payment actions keep their attempt key until a definitive answer arrives.
    const recordStaffPayment = async (id: string, amountCents: number, method?: StaffPaymentMethod) => {
        const started = opening.current;
        const epoch = viewerEpoch();
        const before = invoiceRef.current;
        const write = startWrite();
        const finish = beginStaffPaymentSave(orgId, id, started);
        if (!finish) return 'saving';
        let completion: Parameters<typeof finish>[0];
        try {
            const pending = readPendingStaffPayment(orgId, id);
            if (!pending && legacyStaffPaymentHeld(orgId, id)) {
                setActionError(LEGACY_HOLD_MESSAGE);
                return 'refused';
            }
            const attempt = pending ?? { key: crypto.randomUUID(), cents: amountCents, method };
            writePendingStaffPayment(orgId, id, attempt);
            let result: RecordedPayment | undefined;
            try {
                result = await recordPayment(id, attempt.cents, attempt.key, attempt.method);
            } catch (recordFailure) {
                console.error('Failed to record payment:', recordFailure);
                const message = recordFailure instanceof HttpError ? paymentRefusal(recordFailure.body) : undefined;
                if (message) {
                    clearResolvedStaffPayment(orgId, id, attempt.key);
                    completion = { refusal: { message } };
                    return 'refused';
                }
            }
            if (result?.outcome !== 'confirmed') {
                if (opening.current === started && viewerEpoch() === epoch) setLockedCents(attempt.cents);
                return 'uncertain';
            }

            clearResolvedStaffPayment(orgId, id, attempt.key);
            const snapshot = result.invoice;
            const payment = result.payment;
            completion = { receipt: {
                before, write, paid: result.paid, invoiceStatus: result.invoiceStatus, remainingCents: result.remainingCents,
                invoice: snapshot?.id === id && snapshot.resourceType === 'Invoice' && owningPracticeOf(snapshot) === orgId ? snapshot : undefined,
                payments: newestById([...(payment?.id ? [payment] : []), ...visiblePayments].filter(entry => entry.id)),
            } };
            return 'recorded';
        } finally {
            finish(completion);
        }
    };

    // Replays an unconfirmed payment exactly as it was sent, whatever the invoice shows now.
    const confirmPendingPayment = async () => {
        if (!invoice?.id) return;
        if (staffPaymentSaveOwner(orgId, invoice.id)) return;
        const pending = readPendingStaffPayment(orgId, invoice.id);
        if (!pending) return;
        const started = opening.current;
        setActionSubmitting(true);
        setActionError(undefined);
        const outcome = await recordStaffPayment(invoice.id, pending.cents);
        if (opening.current !== started) return;
        setActionSubmitting(false);
        if (outcome === 'uncertain') {
            setActionError('We still could not confirm that payment. Try again; it will not be recorded twice.');
        }
    };

    const handleRecordPayment = async (amountCents: number, method?: StaffPaymentMethod) => {
        if (!invoice?.id) return;
        if (staffPaymentSaveOwner(orgId, invoice.id)) return;
        const started = opening.current;
        setRecordSubmitting(true);
        setRecordError(undefined);
        setActionError(undefined);
        const outcome = await recordStaffPayment(invoice.id, amountCents, method);
        if (opening.current !== started) return;
        if (outcome === 'uncertain') {
            setRecordError('We could not confirm the payment was recorded. Try again to confirm it; the amount stays the same until then.');
        } else if (outcome !== 'saving') {
            setRecordOpen(false);
        }
        setRecordSubmitting(false);
    };

    // An unconfirmed payment is settled first, through Record payment, so its amount is never replaced.
    const handleMarkPaid = async (method?: StaffPaymentMethod) => {
        if (!invoice?.id) return;
        const id = invoice.id;
        if (staffPaymentSaveOwner(orgId, id)) return;
        const started = opening.current;
        if (readPendingStaffPayment(orgId, id)) {
            setStatusModal(null);
            openRecordPayment();
            return;
        }
        setActionSubmitting(true);
        setActionError(undefined);
        const outcome = await recordStaffPayment(id, remainingCents(invoice, visiblePayments), method);
        if (opening.current !== started) return;
        setActionSubmitting(false);
        if (outcome === 'saving') return;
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
    // The viewer+practice+invoice key the pending-attempt store is scoped by (opening.current.scope
    // already carries exactly this, generation aside).
    const checkoutScope = () => ({ viewer: writeThroughViewer() ?? '', practiceId: payPractice, invoiceId: invoice?.id ?? '' });

    // A stored attempt with no stored request: read by its session when it has one, never created or replayed. Paid and
    // settled, or ended unpaid, disposes of it; anything else leaves it unresolved, said so, with Check again.
    const checkUnreplayable = async (
        attempt: CheckoutAttempt, viewer: string, practiceId: string, id: string, operation: SaveOperation, current: () => boolean,
    ) => {
        const unresolved = () => {
            setPayPending(true);
            setPayError(attempt.sessionId
                ? 'We have not been able to confirm an earlier payment for this invoice yet. Check again in a moment.'
                : 'An earlier payment for this invoice cannot be checked from this page. It may have gone through, so please contact the practice before paying again.');
        };
        try {
            if (!attempt.sessionId) {
                unresolved();
                return;
            }
            const status = await getPaymentSessionStatus(attempt.sessionId, attempt.operationId, operation.transport, hostPractice);
            if (!current()) return;
            if (status.settled) {
                writeCheckoutAttempt(viewer, practiceId, id, null);
                setPayPending(false);
                await refreshInvoice(id);
                return;
            }
            if (status.sessionStatus === 'expired' && !status.paid) {
                writeCheckoutAttempt(viewer, practiceId, id, null);
                setPayPending(false);
                setPayError('That payment did not go through and nothing was charged. You can pay again.');
                return;
            }
            unresolved();
        } catch (checkError) {
            if (!current()) return;
            console.error('Could not check the earlier payment:', checkError);
            unresolved();
        } finally {
            const still = current();
            operation.retire();
            if (still) setPaySubmitting(false);
        }
    };

    const handlePayNow = async (amountCents?: number, recheck = false) => {
        if (!invoice?.id || !payOwner || livePayOwner.current !== payOwner) return;
        const id = invoice.id;
        const startedFor = scope;
        const generation = opening.current.generation;
        const epoch = viewerEpoch();
        const operation = payScope.start();
        const current = () => operation.belongs() && opening.current.generation === generation && viewerEpoch() === epoch;
        const { viewer, practiceId } = checkoutScope();
        const intent: CheckoutIntent = amountCents !== undefined ? 'partial' : 'full';

        setPaySubmitting(true);
        setPayError(undefined);
        setPayChanged(undefined);
        setPayOpen(undefined);
        const storageFailed = (storageError: unknown) => {
            console.error('Could not keep the checkout attempt:', storageError);
            if (current()) {
                setPaySubmitting(false);
                setPayError('We could not start the payment. Try again, or pay at the desk.');
            }
        };

        // An unresolved attempt is settled first, by sending exactly what it first sent; a new amount or a new
        // balance becomes a new operation only once that one has an answer that disposes of it.
        let existing: CheckoutAttempt | null;
        try {
            existing = readCheckoutAttempt(viewer, practiceId, id);
        } catch (storageError) {
            storageFailed(storageError);
            operation.retire();
            return;
        }
        if (!existing && legacyCheckoutHeld(viewer, practiceId, id)) {
            setActionError(LEGACY_HOLD_MESSAGE);
            setPaySubmitting(false);
            operation.retire();
            return;
        }
        const reconciling = Boolean(existing);
        // An attempt kept before its request was stored cannot be sent again as first sent: rebuilt from today's policy
        // and addresses it would be another request under its id. It is only ever checked, and stays unresolved until a
        // check settles it.
        if (existing && !existing.request) {
            await checkUnreplayable(existing, viewer, practiceId, id, operation, current);
            return;
        }
        let request: CheckoutRequestBody;
        if (existing) {
            request = existing.request as CheckoutRequestBody;
        } else {
            request = buildCheckoutRequestBody({
                invoiceId: id,
                operationId: crypto.randomUUID(),
                intent,
                amountCents,
                expected: {
                    remainingCents: remainingCents(invoice, visiblePayments),
                    currency: (invoice.totalGross?.currency ?? 'USD').toLowerCase(),
                    allowPartial: readInvoiceAllowPartialPay(invoice),
                },
                ...buildCheckoutUrls(window.location.origin, window.location.pathname, window.location.hash, id, window.location.search, hostPractice),
            });
        }
        // What was pressed is what is stored: a press of another amount only checks the stored one.
        const asPressed = recheck || !existing || (request.intent === intent && request.amountCents === amountCents);
        const attempt: CheckoutAttempt = existing ?? {
            operationId: request.operationId, invoiceId: id, intent: request.intent, amountCents: request.amountCents,
            currency: request.expected.currency, expectedRemainingCents: request.expected.remainingCents, createdAt: Date.now(), request,
        };
        try {
            writeCheckoutAttempt(viewer, practiceId, id, { ...attempt, request });
        } catch (storageError) {
            storageFailed(storageError);
            operation.retire();
            return;
        }
        const clear = () => writeCheckoutAttempt(viewer, practiceId, id, null);

        try {
            const answered = await createCheckout(request, operation.transport, hostPractice);
            // An answer for another viewer, practice or invoice than the one now shown neither redirects nor speaks.
            if (!current()) return;
            setPayPending(false);
            // An answer counts only for the operation it was asked about; one naming another leaves this one unknown.
            const bound = answered.operationId === undefined
                ? answered.kind === 'refused' || answered.kind === 'pending'
                : answered.operationId === request.operationId;
            const outcome: CheckoutOutcome = bound ? answered : { kind: 'pending' };
            if (outcome.kind === 'ready') {
                writeCheckoutAttempt(viewer, practiceId, id, { ...attempt, request, currency: outcome.currency, sessionId: outcome.sessionId });
                const merchantName = outcome.merchantName?.trim();
                const merchantDiffers = merchantName && merchantName.toLowerCase() !== currentPracticeName?.toLowerCase();
                if (!asPressed || merchantDiffers) {
                    setPayOpen({
                        url: outcome.url, amountCents: outcome.amountCents, successUrl: request.successUrl, cancelUrl: request.cancelUrl,
                        merchantName, earlier: !asPressed, scope: startedFor, epoch,
                    });
                    return;
                }
                retainPaymentReturn(request.successUrl, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId));
                retainPaymentReturn(request.cancelUrl, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId));
                window.location.assign(outcome.url); // leaving the SPA for Stripe's hosted page
                return; // keep the spinner up through navigation
            }
            if (outcome.kind === 'pending') {
                // Outcome unknown: keep the stored id and offer Check again, never a fresh Pay.
                setPayPending(true);
                setPayError(asPressed
                    ? 'We have not been able to confirm this payment yet. Check again in a moment.'
                    : 'An earlier payment for this invoice is still being confirmed. Check again before paying another amount.');
                return;
            }
            if (outcome.kind === 'paid') {
                clear();
                await refreshInvoice(id);
                return;
            }
            if (outcome.kind === 'expired') {
                clear();
                setPayError('That payment did not go through and nothing was charged. You can pay again.');
                return;
            }
            if (outcome.kind === 'changed') {
                // No operation was stored under this id, so nothing of it is owed. A confirmed retry, if the
                // patient continues, starts a brand-new operation id from the refreshed figure.
                clear();
                setPayChanged({ remainingCents: outcome.remainingCents, currency: outcome.currency, allowPartial: outcome.allowPartial });
                setPayError('The amount owed has changed. Review it below and pay again to continue.');
                await refreshInvoice(id);
                return;
            }
            // A refusal disposes of a retried operation only when it was read from that operation; one about the
            // retry alone (a reused id, an old handler's bare error) leaves the earlier send unknown. A first send
            // has nothing earlier, so its refusal ends it - except payment-in-progress, a hold that may be live.
            if (outcome.code === 'payment_in_progress') {
                setPayPending(true);
                setPayError('A payment for this invoice is already under way. Finish it where it was opened, or try again in about half an hour.');
                return;
            }
            if (outcome.code === 'no_payment_gateway') {
                const keepEarlier = reconciling && outcome.scope !== 'operation';
                if (!keepEarlier) clear();
                setPayPending(keepEarlier);
                // A read already in flight was asked before this refusal. Only a later read can reopen Pay.
                readinessReads.renew();
                setPaymentReadiness({ opening: opening.current, status: 'offline' });
                return;
            }
            if (reconciling && outcome.scope !== 'operation') {
                setPayPending(true);
                setPayError('We have not been able to confirm the earlier payment yet. Check again in a moment.');
                return;
            }
            clear();
            if (outcome.code === 'invoice_not_payable') {
                setPayError('This invoice can no longer be paid online. Please contact the practice.');
            } else if (outcome.code === 'payments_unavailable') {
                setPayError('This practice cannot take online payments right now. Please pay at the desk or contact the practice.');
            } else if (outcome.code === 'forbidden') {
                setRefusedFor(startedFor);
                setPayError('You don’t have permission to pay this invoice online. It can still be paid at the desk.');
            } else if (outcome.code === 'invalid_redirect_url') {
                // The server accepts a return address only on the practice's registered portal host, so a
                // retry from this page is refused the same way.
                setPayError(
                    "This practice can't take online payment from this page yet. Please pay at the desk or contact the practice.",
                );
            } else if (outcome.code === 'amount_exceeds_balance' || outcome.code === 'invalid_amount' || outcome.code === 'partial_pay_not_allowed') {
                setPayError('That amount is no longer valid for this invoice. Refresh the page and try again.');
                await refreshInvoice(id);
            } else {
                setPayError('We could not start the payment. Please try again, or pay at the desk.');
            }
        } catch (checkoutError) {
            // Never reached in practice - PaymentService.createCheckout never throws - but a defensive
            // fallback keeps the stored id rather than guessing this is a refusal.
            console.error('Failed to start checkout:', checkoutError);
            if (current()) {
                setPayPending(true);
                setPayError('We could not confirm whether this payment started. Check again in a moment.');
            }
        } finally {
            const still = current();
            operation.retire();
            if (still) setPaySubmitting(false);
        }
    };

    // Replays the stored request unchanged - never a fresh one - while its outcome is still unknown.
    const handleCheckAgain = () => {
        void handlePayNow(undefined, true);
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
                setPartialPayError('We could not update the partial payment setting. Try again.');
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
    const paid = paidCents(visiblePayments);
    const { cents: refunded, state: refundState, label: refundLabel, unconfirmed: refundsUnconfirmed } =
        invoiceRefundSummary(paid, refundStatus);
    const showRefundState = refunded > 0 || (refundsUnconfirmed && (patientView || invoice.status === 'balanced'));
    const refundNote = refundState === 'checking' ? 'Checking for refunds…'
        : refunded > 0 ? 'We could not check refunds for all card payments.' : 'We could not check for refunds. Try again.';
    const partiallyPaid = isPartiallyPaid(invoice, visiblePayments);
    const history = paymentHistory(visiblePayments);
    // Past-due keys off the REMAINING balance, not just the due date: a partially-paid overdue invoice is
    // still past due (on what's left); a fully-paid-but-late one is not.
    const overdue = pastDueWithRemaining(invoice, remaining);

    const canEdit = canManage && invoice.status === 'draft';
    const canIssue = canManage && invoice.status === 'draft';
    const claimInvoiceId = invoice.id === readId && FHIR_ID.test(invoice.id ?? '') ? invoice.id : undefined;
    const claimPatientId = invoice.subject?.reference?.match(/^Patient\/([A-Za-z0-9.-]{1,64})$/)?.[1];
    const claimWorkspace = selectedWorkspace ?? userRole;
    const claimScope = claimInvoiceId && canManage && !patientView && !patientPay && !patientsHost && !actingAs
        && (claimWorkspace === STAFF_WORKSPACES.ADMIN || claimWorkspace === STAFF_WORKSPACES.BILLING)
        && capabilityPractice === orgId && owningPracticeOf(invoice) === orgId
        && billing?.billingOwner?.practiceId === orgId && !billing.billingOwner.actingAsId
        && !billing.entitlementsUnavailable && billing.entitlements?.insuranceBillingEnabled === true
        && claimPatientId
        && (invoice.status === 'draft' || invoice.status === 'issued' || invoice.status === 'balanced')
        && mayCall('GET', '/invoice-claim-charges/*') === true && mayCall('PUT', '/invoice-claim-charges/*') === true
        ? `${scope}|${viewerEpoch()}` : undefined;
    const claimFixture = claimScope && claimInvoiceId ? stediTestClaimFixture(orgId, claimInvoiceId) : undefined;
    const testClaim = mayCall('GET', '/invoice-stedi-test-claim/*') === true ? claimFixture : undefined;
    const productClaim = claimScope && claimPatientId && !claimFixture && !environment.inSandboxMode
        && mayCall('GET', productInvoiceClaimPath + '/*') === true ? {
            patientId: claimPatientId,
            canSubmit: mayCall('POST', productInvoiceClaimPath + '/*') === true
                && mayCall('GET', insuranceClearinghousePath) === true && mayCall('GET', billingPatientCoveragePath) === true,
        } : undefined;
    // Only against a ledger that was read, so the amount offered is what is really still owed.
    const canRecordPayment = canManage && invoice.status === 'issued' && paymentsRead === 'ready' && remaining > 0;
    // Record full payment records exactly that remaining amount, so it needs the same read ledger.
    const canMarkPaid = canRecordPayment;
    const canVoid = canManage && (invoice.status === 'draft' || invoice.status === 'issued');
    // Shown whatever the invoice's state or ledger read: a payment sent but never confirmed needs its answer.
    const pendingPayment = canManage && invoice.id ? readPendingStaffPayment(orgId, invoice.id) : null;
    const payOffline = patientPay && invoice.status === 'issued' && onlinePaymentOff;
    const issuedAt = createdAtOrganization(invoice);
    const checkoutPracticeName = (patientsHost && practiceId ? practiceName?.trim() || undefined : undefined)
        ?? (issuedAt.id === payPractice ? issuedAt.name : undefined)
        ?? currentPracticeName
        ?? (invoice.issuer?.reference === 'Organization/' + payPractice ? invoice.issuer.display?.trim() || undefined : undefined);
    const checkoutMerchant = checkoutHandoff?.merchantName;
    const showCheckoutMerchant = checkoutMerchant && checkoutMerchant.toLowerCase() !== checkoutPracticeName?.toLowerCase();

    const contactPracticeId = practiceId || (!patientsHost ? orgId || wpOrganization.current?.id : undefined);
    const contactPhone = orgId && (patientsHost ? practiceId === orgId : !practiceId || practiceId === orgId)
        ? currentOrganization?.telecom?.find(item => item.system === 'phone')?.value : undefined;
    // Staff see the same payments-off answer the patient gets.
    const staffPayOffline = canManage && !patientPay && invoice.status === 'issued' && onlinePaymentOff;
    // On the patients host a bill is paid through the practice that issued it; one whose practice is unknown is not offered.
    const payFromPractice = patientPay && patientsHost && !practiceId && invoice.status === 'issued';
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
    // The emailed pay link: staff send it to whoever the server says pays, and can end every link sent.
    const payLinkStaff = canManage && !patientPay && !environment.inSandboxMode && invoice.status === 'issued';
    const canSendPayLink = payLinkStaff && paymentsRead === 'ready' && remaining > 0 && onlinePaymentAvailable;
    const runPayLink = async (action: 'send' | 'end') => {
        if (!invoice.id) return;
        setPayLinkBusy(true);
        setPayLinkNotice(undefined);
        if (action === 'send') {
            setPayLinkNotice(payLinkSentMessage(await sendPayLink(invoice.id)));
        } else {
            const ended = await endPayLinks(invoice.id);
            setPayLinkNotice({ ok: ended, text: ended ? PAY_LINK_ENDED : PAY_LINK_END_FAILED });
        }
        setPayLinkBusy(false);
    };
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
                {showRefundState ? <span className="text-sm">{refundLabel ?? 'Payment recorded'}</span> : <InvoiceStatusMark
                    state={invoiceState(invoice, overdue)}
                    audience={patientView ? 'patient' : 'staff'}
                />}
            </div>
            )}

            {(actionError || refusal) && !staffPaymentSaving && (
                <div role={refusal ? 'alert' : undefined} className="ak-notice ak-notice--error">
                    {actionError ?? refusal?.message}
                </div>
            )}

            {payLinkNotice && (
                <div role="status" className={`ak-notice ${payLinkNotice.ok ? 'ak-notice--success' : 'ak-notice--error'}`}>
                    {payLinkNotice.text}
                </div>
            )}

            {staffPaymentSaving && !recordOpen && statusModal?.action !== 'paid' && (
                <p role="status" className="ak-status-line">Recording payment…</p>
            )}
            {pendingPayment && !staffPaymentSaving && !recordOpen && !actionSubmitting && !recordSubmitting && (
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
                            ? 'We could not load all payments on this invoice, so the amount still owed is not shown.'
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
                            {refunded > 0 ? 'Originally paid' : 'Paid'} {formatMoney(paid)} of {formatMoney(totalCents)} · {formatMoney(remaining)} remaining
                        </span>
                        {refunded > 0 ? <strong>{refundLabel}</strong> : !refundsUnconfirmed && (
                            partiallyPaid ? <InvoiceStatusMark state="part-paid" /> : remaining === 0 && <InvoiceStatusMark state="paid" />
                        )}
                    </div>
                    {refunded > 0 && <p role="status">Refund issued for {formatMoney(refunded)}.</p>}
                    {refundsUnconfirmed && <p role="status">{refundNote}</p>}
                    {refundState === 'unknown' && <button type="button" className="btn btn-blue-ghost-sm"
                        onClick={() => setRefundAttempt((n) => n + 1)}>Check refunds again</button>}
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
            {payOffline && !payFromPractice && (
                <div className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    This practice does not take online payments. Pay at the desk or{' '}
                    {contactPhone ? (
                        <a className="underline" href={`tel:${contactPhone.replace(/[^+\d]/g, '')}`}>call {formatPhoneNumber(contactPhone)}</a>
                    ) : contactPracticeId && actingAs?.scope !== 'billing' ? (
                        <Link className="underline" to={`/dashboard/providers?open=${encodeURIComponent(contactPracticeId)}`}>
                            contact the practice
                        </Link>
                    ) : 'contact the practice'}.
                </div>
            )}
            {staffPayOffline && (
                <div className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    {directPayments === false
                        ? 'Patients cannot pay this invoice online. The Direct patient payments add-on is off.'
                        : 'Patients cannot pay this invoice online yet. Record an offline payment here, or connect payments in Billing > Payments setup.'}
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
            {canPay && !checkoutHandoff && <p className="text-sm text-muted-foreground">Stripe shows the name on the practice’s payment account.</p>}
            {checkoutHandoff && (
                <div role="status" className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    {checkoutHandoff.earlier
                        ? `An earlier payment of ${formatMoney(checkoutHandoff.amountCents)} for this invoice is still open.`
                        : `Payment amount ${formatMoney(checkoutHandoff.amountCents)}.`}{' '}
                    Payment for <strong>{checkoutPracticeName ?? 'the practice that issued this invoice'}</strong>.{' '}
                    {showCheckoutMerchant && <>Stripe may show the payment account name <strong>{checkoutMerchant}</strong>.{' '}</>}
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => {
                        if (liveHandoff.current !== checkoutHandoff || checkoutHandoff.epoch !== viewerEpoch()) return;
                        try {
                            retainPaymentReturn(checkoutHandoff.successUrl, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId));
                            retainPaymentReturn(checkoutHandoff.cancelUrl, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId));
                            window.location.assign(checkoutHandoff.url);
                        }
                        catch { setPayError('We could not keep this payment return safe. Stay here and try again.'); }
                    }}>
                        {checkoutHandoff.earlier ? 'Continue that payment' : 'Continue to Stripe'}
                    </button>
                </div>
            )}
            {payChanged && (
                <div role="status" className="invoice-detail-note rounded bg-muted px-3 py-2 text-sm text-muted-foreground">
                    The amount now owed is {formatMoney(payChanged.remainingCents)}.
                </div>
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
                        Print
                    </button>
                ) : (
                    <button type="button" className="btn btn-blue-ghost" onClick={() => window.print()}>
                        Print
                    </button>
                )}
                {/* Paying is a commit, so it is green, as the patient-portal deck paints it. An attempt
                    whose outcome is still unknown offers Check again on the SAME operation, never a
                    second Pay beside it. */}
                {canPay && payPending ? (
                    <button
                        type="button"
                        className={patientView ? 'btn btn-green-sm' : 'btn btn-green'}
                        disabled={paySubmitting}
                        onClick={handleCheckAgain}
                    >
                        {paySubmitting ? 'Checking…' : 'Check again'}
                    </button>
                ) : canPay && !checkoutHandoff && (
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
                {claimScope && (
                    <button type="button" className="btn btn-blue-ghost" onClick={() => setClaimChargesFor(claimScope)}>
                        Insurance claim
                    </button>
                )}
                {canRecordPayment && (
                    <button type="button" className="btn btn-blue-ghost" disabled={staffPaymentSaving} onClick={openRecordPayment}>
                        Record payment
                    </button>
                )}
                {canSendPayLink && (
                    <button type="button" className="btn btn-blue-ghost" disabled={payLinkBusy} onClick={() => void runPayLink('send')}>
                        Email pay link
                    </button>
                )}
                {payLinkStaff && (
                    <button type="button" className="btn btn-red-ghost" disabled={payLinkBusy} onClick={() => void runPayLink('end')}>
                        Stop payment links
                    </button>
                )}
                {canMarkPaid && (
                    <button
                        type="button"
                        className="btn btn-green"
                        disabled={staffPaymentSaving}
                        onClick={() => setStatusModal({ action: 'paid' })}
                    >
                        Record full payment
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

            {claimScope && claimChargesFor === claimScope && claimInvoiceId && (
                <InvoiceClaimCharges key={claimScope} invoiceId={claimInvoiceId} practiceId={orgId}
                    invoice={invoice} testClaim={testClaim} productClaim={productClaim}
                    canSubmitTestClaim={mayCall('POST', '/invoice-stedi-test-claim/*') === true}
                    onClose={() => setClaimChargesFor(undefined)}
                    onRefreshInvoice={() => setReadAttempt(attempt => attempt + 1)} />
            )}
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
                action={shownStatusAction.current}
                submitting={actionSubmitting || (staffPaymentSaving && statusModal?.action === 'paid')}
                error={staffPaymentSaving && statusModal?.action === 'paid' ? undefined : actionError}
                paidAmount={formatMoney(remaining)}
                onConfirm={(status, method) => void handleConfirmStatus(status, method)}
            />

            <RecordPaymentModal
                open={recordOpen}
                onOpenChange={(open) => {
                    if (recordSubmitting || staffPaymentSaving) return;
                    if (open) setRecordOpen(true);
                    else closeRecordPayment();
                }}
                remainingCents={remaining}
                lockedCents={lockedCents}
                allowPartialPay={readInvoiceAllowPartialPay(invoice)}
                submitting={recordSubmitting || staffPaymentSaving}
                error={staffPaymentSaving ? undefined : recordError}
                onConfirm={(cents, method) => void handleRecordPayment(cents, method)}
            />

            {/* Hidden on screen; revealed only under @media print (index.css .printable-invoice). */}
            <PrintableInvoice
                invoice={invoice}
                ledger={{ read: paymentsRead, payments: visiblePayments, refunds: refundStatus }}
            />
        </div>
    );
};

export default InvoiceDetail;
