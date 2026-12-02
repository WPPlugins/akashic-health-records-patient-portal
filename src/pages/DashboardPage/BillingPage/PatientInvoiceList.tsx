// src/pages/DashboardPage/BillingPage/PatientInvoiceList.tsx
// Phase 2 invoicing, Task 9: the patient-scoped invoice list shared by the receptionist workspace's
// Invoices tab and the patient portal's "My Invoices" page. Fetches via
// InvoiceService.fetchInvoicesForPatient for the patient currently in `patientState` (same context
// CoverageListPage already reads - the receptionist dialog's parent sets it before opening, and it
// auto-populates to the logged-in patient's own record for the portal case: see PatientService.tsx).
// Stays live via useFhirInvoiceBroadcast(patientId) (Task 7), which writes into the shared
// InvoiceService `invoiceList` cache scoped to this patient; that cache is folded back into the
// locally-rendered rows below.
//
// Two usage modes, mirroring CoverageListPage's onOpenCoverage/onAddCoverage:
// - onOpenInvoice provided (the receptionist dialog): row click hands off the id, and the caller owns
// the list<->detail swap itself (matching the Insurance tab's selectedCoverageId pattern, so the
// dialog's shared header Back button can pop it).
// - onOpenInvoice omitted (the patient portal): self-contained - row click opens InvoiceDetail in its
// own dialog (same shape as Task 8's InvoiceList.tsx).
// "New Invoice" (canManage only) is always self-contained here - InvoiceEditor is already an overlay
// dialog with its own Save/Issue actions, so there's no Back-button coordination needed either way.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Invoice } from 'fhir/r4';
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogClose,
} from '../../../components/ui/dialog';
import { EmptyState } from '../../../components/ui/empty-state';
import { Alert, AlertDescription, AlertTitle } from '../../../components/ui/alert';
import { ReceiptText, X } from 'lucide-react';
import { useInvoiceServiceContext, usePatientServiceContext } from '../../../services';
import { useAuthServiceContext } from '../../../services/AuthService';
import { caregiverRecordSubject } from '../../../utils/caregiverRecordSubject';
import { usePaymentServiceContext } from '../../../services/PaymentService';
import { useFhirInvoiceBroadcast } from '../../../hooks';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { isBillOf } from '../../../utils/billOwner';
import { invoiceTotalCents } from '../../../utils/invoiceTransform';
import { formatMoney } from '../../../utils/money';
import { describeFetchFailure, isRetryableFailure } from '../../../utils/fetchFailureMessage';
import InvoiceDetail, { invoiceNumberOf } from './InvoiceDetail';
import { billDateLine, invoiceRowLabel, invoiceState, newestShownFirst, pastDue, pastDueWithRemaining } from './invoiceDisplay';
import { isPartiallyPaid, remainingCents } from '../../../utils/paymentModel';
import { useInvoiceLedgers } from './useInvoiceLedgers';
import { PAYMENT_RECORDED, useInvoiceRefundLabels } from './useInvoiceRefundLabels';
import { InvoiceStatusMark, invoiceStateLabel } from './InvoiceStatusMark';
import InvoiceEditor from './InvoiceEditor';
import { usePaymentReturn, type PaymentReturnConfirmation } from './usePaymentReturn';
import { compareVersions, viewerEpoch } from '../../../utils/writeThroughHold';
import { dismissPaymentReturnEntry } from '../../../utils/paymentReturnEntry';
import { useCurrentBillingAccess } from '../../../hooks/useCurrentBillingAccess.tsx';
import { createdAtOrganization } from '../../../utils/createdAtOrganization';
import { usePatientBills, type PatientBills } from './usePatientBills';
import { useIssuedBillNotice } from './useIssuedBillNotice';
import { isOrglessPatientsHost } from '../../../utils/hostedMount';
import './PatientInvoiceList.css';

export type PatientInvoiceListProps = {
    canManage: boolean;
    onOpenInvoice?: (invoiceId: string) => void;
    // Patient-portal ONLY (App.tsx `invoices` route). Enables the "Pay now" button on issued invoices
    // (threaded through to InvoiceDetail) and the return-from-redirect poll below. The receptionist/staff
    // mount omits it, so neither the button nor the poll ever appears in the staff view (Slice C2).
    patientPay?: boolean;
};

/**
 * What the practice-by-practice read could not finish, said beside the bills it did find: a practice whose bills
 * could not be read (named, with Try again for it alone), a list that stopped short, and bills that did not say they
 * were the practice's own. None of these is ever shown as a complete list.
 */
const PracticeReadNotes = ({ bills, subject }: { bills: ReturnType<typeof usePatientBills>; subject?: string }) => {
    const named = (practices: { name?: string }[]) => practices.map((practice) => practice.name ?? 'a practice').join(', ');
    return (
        <>
            {bills.failed.length > 0 && (
                <Alert variant="destructive" data-testid="bills-practice-failed">
                    <AlertTitle>{subject ? `Some bills for ${subject} could not be loaded.` : "Some of your bills could not be loaded."}</AlertTitle>
                    <AlertDescription className="grid justify-items-start gap-1">
                        <p>Bills from {named(bills.failed)} are not shown yet.</p>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={bills.retry}>
                            Try again
                        </button>
                    </AlertDescription>
                </Alert>
            )}
            {bills.truncated.length > 0 && (
                <p className="ahr-bill-soft" data-testid="bills-practice-truncated">
                    Not every bill from {named(bills.truncated)} could be listed here. Contact the practice for the rest.
                </p>
            )}
            {bills.unresolved > 0 && (
                <p className="ahr-bill-soft" data-testid="bills-unresolved">
                    Some bills could not be matched to the practice that sent them and are not shown.{" "}
                    {subject ? "Contact the practice about those bills." : "Contact your practice about them."}
                </p>
            )}
        </>
    );
};

// Off the patients host there is no practice-by-practice read: the list reads as it always has.
const NO_PRACTICE_BILLS: PatientBills = { loading: false, bills: [], failed: [], truncated: [], unresolved: 0, discoveryFailed: false, retry: () => undefined, acceptRead: () => undefined };

/** Only a read with nothing failed, cut short or unresolved may say there are no bills. */
const answeredInFull = (bills: PatientBills) => bills.failed.length === 0 && bills.truncated.length === 0
    && bills.unresolved === 0 && !bills.discoveryFailed;

const InvoiceListBody = ({ canManage, onOpenInvoice, patientPay = false, practiceBills: hostBills, onInvoicePaid, onSocketRecovery }: PatientInvoiceListProps & {
    practiceBills?: PatientBills;
    onInvoicePaid?: () => void;
    onSocketRecovery?: () => void;
}) => {
    const { actingAs } = useAuthServiceContext();
    const documentLabel = patientPay ? 'Bill' : 'Invoice';
    const subject = caregiverRecordSubject(patientPay ? actingAs : undefined);
    const { patientState } = usePatientServiceContext();
    const patientId = patientState?.id;
    const { currentOrganization } = useAuthServiceContext();
    const { getPaymentRefundStatus } = usePaymentServiceContext();

    // (related-person financial disclosure) - PORTAL MOUNT ONLY. `patientPay` marks the
    // patient-portal mount, which is the one a related person reaches (acting for the patient whose
    // record is displayed); the receptionist/staff mount passes it false and is governed by billing:view,
    // untouched by this card. For a patient viewing their OWN invoices the hook grants immediately, so
    // the self path is unchanged.
    //
    // UX ONLY. Invoice/get.ts enforces the same grant server-side and returns an empty bundle to an
    // ungranted related person, so this gate is about not showing someone a page that would come back
    // empty and unexplained - it is not what keeps the data private.
    const billingAccess = useCurrentBillingAccess();
    const { canView: canViewBilling, canPay: canPayBilling } = billingAccess;
    // Not yet known is neither the list nor the denial: nothing financial is read or shown until it has answered.
    const billingUnknown = patientPay && !billingAccess.answered;
    const billingGated = patientPay && billingAccess.answered && !canViewBilling;
    const billingReadable = !patientPay || canViewBilling;

    const { fetchInvoicesForPatient, invoiceList, setInvoiceList } = useInvoiceServiceContext();

    const [invoices, setInvoices] = useState<Invoice[]>([]);
    const issuedReads = useRef(new Map<string, Invoice>());
    const [loading, setLoading] = useState(false);
    /**
 * HAS THE SERVER BEEN ASKED YET? - and it is NOT the same question as `loading`.
 *
 * `loading` starts `false` and the fetch effect raises it only after the first paint - and returns
 * early while `patientId` is still resolving from the app-level patient context. So this screen
 * rendered *"No invoices yet."* to a patient whose invoices had never been requested.
 * A screen that makes a promise about money must not assert a zero it has not measured;
 * is the same defect, and the empty-state primitive's own note says a prettier false statement is
 * worse than an ugly one.
 */
    const [everAsked, setEverAsked] = useState(false);
    const [loadError, setLoadError] = useState<string | undefined>();
    // A refusal is told as a refusal; anything else offers Try again.
    const [loadRefused, setLoadRefused] = useState(false);
    const [editorOpen, setEditorOpen] = useState(false);
    const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
    const [paymentReturn, setPaymentReturn] = useState<PaymentReturnConfirmation>();
    const [returnBill, setReturnBill] = useState<{ id: string; practiceId: string; epoch: number }>();
    // Bumped by the payment-return poll to force a re-fetch once a payment is confirmed (the live
    // broadcast may also flip the row; both converging is fine).
    const [reloadNonce, setReloadNonce] = useState(0);
    const [recoveryNonce, setRecoveryNonce] = useState(0);
    const readRecovery = useRef(recoveryNonce);
    const [refundRefresh, setRefundRefresh] = useState(0);
    const refreshRefunds = () => setRefundRefresh(value => value + 1);
    useRereadOnReturn(refreshRefunds, patientPay && billingReadable);
    const [searchParams, setSearchParams] = useSearchParams();

    // Scope live invoice.created/updated/deleted broadcasts to this patient (Task 7).
    useFhirInvoiceBroadcast(patientId);

    // THE PATIENTS HOST NAMES NO PRACTICE: the patient's bills there are read practice by practice, each bill with
    // the practice that owns it (usePatientBills). Anywhere else this list reads as it always has.
    const onPatientsHost = Boolean(hostBills);
    const practiceBills = hostBills ?? NO_PRACTICE_BILLS;
    const clinicId = currentOrganization?.id;
    useIssuedBillNotice(patientId, onPatientsHost ? undefined : clinicId,
        patientPay && billingReadable && (onPatientsHost || Boolean(clinicId)), (invoice, practiceId) => {
            if (onPatientsHost) {
                practiceBills.acceptRead(invoice, practiceId, true);
                return;
            }
            const id = invoice.id as string;
            const held = issuedReads.current.get(id);
            if (held && compareVersions(held, invoice) === 1) return;
            issuedReads.current.set(id, invoice);
            setInvoices(current => {
                const previous = current.find(bill => bill.id === id);
                if (!previous) return [...current, invoice];
                if (compareVersions(previous, invoice) === 1) return current;
                return current.map(bill => bill.id === id ? invoice : bill);
            });
        }, () => {
            if (onSocketRecovery) onSocketRecovery();
            else setRecoveryNonce(nonce => nonce + 1);
        });
    const shownInvoices = useMemo(
        () => (onPatientsHost ? practiceBills.bills.map((entry) => entry.invoice) : invoices),
        [onPatientsHost, practiceBills.bills, invoices],
    );
    const practiceOf = useMemo(
        () => new Map(practiceBills.bills.map((entry) => [entry.invoice.id as string, entry.practiceId])),
        [practiceBills.bills],
    );

    // Part paid comes from each issued bill's ledger, never a stored balance (partial-payment design item 12).
    const ledgers = useInvoiceLedgers(shownInvoices, billingReadable, reloadNonce, onPatientsHost ? practiceOf : undefined);
    // Viewing bills grants these reads. Both the ledger and refund read name the bill's verified practice.
    const refunds = useInvoiceRefundLabels(patientPay && billingReadable ? shownInvoices : [], invoice => {
        const practiceId = onPatientsHost ? practiceOf.get(invoice.id as string) : currentOrganization?.id;
        return practiceId && patientId && isBillOf(invoice, practiceId, patientId) ? practiceId : undefined;
    }, patientId, refundRefresh + reloadNonce, getPaymentRefundStatus);

    // Portal-only: on return from Stripe's hosted page, confirm the payment and refresh the list.
    usePaymentReturn(patientPay, (confirmation) => {
        setPaymentReturn(confirmation);
        if (confirmation.phase === 'confirming' && confirmation.invoiceId) {
            setSelectedInvoice(null);
            setReturnBill({ id: confirmation.invoiceId, practiceId: confirmation.practiceId, epoch: confirmation.epoch });
            const next = new URLSearchParams(searchParams);
            next.delete('invoice'); next.delete('session_id'); next.delete('practice');
            setSearchParams(next, { replace: true });
        }
        if (confirmation.settled || confirmation.phase === 'invoice-paid') setReloadNonce((n) => n + 1);
        if (confirmation.invoicePaid) onInvoicePaid?.();
    });

    // Initial fetch, then merge into the shared cache so it agrees with what the broadcast hook above
    // will keep updating going forward (fetchInvoicesForPatient/setInvoiceList are deliberately left out
    // of the dependency array - InvoiceService's identity churns whenever its shared invoiceList cache
    // changes - this effect keys purely on patientId, matching InvoiceDetail's own precedent).
    useEffect(() => {
        if (!patientId || onPatientsHost || !billingReadable) return;
        let active = true;
        const recovering = readRecovery.current !== recoveryNonce;
        readRecovery.current = recoveryNonce;
        if (!recovering) {
            setLoading(true);
            setLoadError(undefined);
        }
        fetchInvoicesForPatient(patientId)
            .then((fetched) => {
                if (!active) return;
                setLoadError(undefined);
                const indexed = new Set(fetched.map(invoice => invoice.id));
                const verified = fetched.map(invoice => {
                    const recent = invoice.id && issuedReads.current.get(invoice.id);
                    if (recent && compareVersions(recent, invoice) === 1) return recent;
                    if (invoice.id) issuedReads.current.delete(invoice.id);
                    return invoice;
                });
                setInvoices([...verified, ...[...issuedReads.current.values()].filter(invoice => !indexed.has(invoice.id))]);
                setInvoiceList((prev) => {
                    return [...prev.filter((invoice) => !indexed.has(invoice.id)), ...verified];
                });
            })
            .catch((fetchError) => {
                console.error('Failed to load invoices:', fetchError);
                // A PERMANENT DENIAL MUST NOT ASK FOR A RETRY. Measured 2026-09-08 as Receptionist
                // One, opening Patient One's Invoices tab: GET /R4/Invoice answered 403 and this
                // read "Failed to load invoices. Please try again." - an instruction to repeat an
                // action that cannot ever succeed, which moves the blame to the reader and invites
                // them to hammer a refused endpoint. `describeFetchFailure` decides retryable-or-not
                // from the RESPONSE rather than from the words.
                if (active) {
                    setLoadError(describeFetchFailure(fetchError, 'We could not load invoices'));
                    setLoadRefused(!isRetryableFailure(fetchError));
                }
            })
            .finally(() => { if (active) { setLoading(false); setEverAsked(true); } });
        return () => { active = false; };
        // reloadNonce re-runs this fetch after a confirmed payment; patientId is the primary key.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, reloadNonce, billingReadable, onPatientsHost, recoveryNonce]);

    // Fold live broadcast updates for this patient (already scoped by useFhirInvoiceBroadcast above) into
    // the locally-rendered list. Invoices aren't archived/deleted in normal use (see InvoiceDetail's own
    // comment), so only create/update are folded in here.
    useEffect(() => {
        // On the patients host the list is each practice's own answer; a broadcast is not laid over it.
        if (!patientId || onPatientsHost) return;
        setInvoices((current) => {
            let next = current;
            for (const incoming of invoiceList) {
                if (incoming.subject?.reference !== `Patient/${patientId}`) continue;
                const index = next.findIndex((invoice) => invoice.id === incoming.id);
                if (index === -1) {
                    next = [...next, incoming];
                } else if (next[index] !== incoming && compareVersions(next[index], incoming) !== 1) {
                    next = next.map((invoice, i) => (i === index ? incoming : invoice));
                }
            }
            return next;
        });
    }, [invoiceList, patientId, onPatientsHost]);

    // A bill opened on the patients host belongs to the read that listed it: once that read is retired (another viewer
    // or subject) or no longer names the bill's owner, the opening closes and nothing of it is read or shown again.
    useEffect(() => {
        if (!onPatientsHost || !selectedInvoice) return;
        if (!practiceOf.has(selectedInvoice.id as string)) { setSelectedInvoice(null); return; }
        const listed = shownInvoices.find(invoice => invoice.id === selectedInvoice.id);
        if (listed && compareVersions(listed, selectedInvoice) === 1) setSelectedInvoice(listed);
    }, [onPatientsHost, selectedInvoice, practiceOf, shownInvoices]);

    // Deep-link: when a "Payments due" task (or any link) lands here with ?invoice=<id>, auto-open that
    // invoice's detail once it is present in the fetched list, then strip the param so closing the dialog
    // does not immediately re-open it. Self-contained (patient-portal) mode only.
    useEffect(() => {
        if (onOpenInvoice || returnBill) return;
        const wanted = searchParams.get('invoice');
        if (!wanted) return;
        const match = shownInvoices.find((invoice) => invoice.id === wanted);
        if (!match) return;
        setSelectedInvoice(match);
        const next = new URLSearchParams(searchParams);
        next.delete('invoice'); next.delete('practice');
        // The return poll strips this from history first. Do not restore the old provider marker
        // from the router's earlier query snapshot while opening the paid bill.
        next.delete('session_id');
        setSearchParams(next, { replace: true });
    }, [searchParams, shownInvoices, onOpenInvoice, setSearchParams, returnBill]);

    const paymentReceived = paymentReturn?.settled && paymentReturn.epoch === viewerEpoch();
    const activeReturn = returnBill?.epoch === viewerEpoch() ? returnBill : undefined;
    const returnRetired = returnBill !== undefined && activeReturn === undefined;
    const selectedId = returnRetired ? undefined : activeReturn?.id ?? selectedInvoice?.id;
    const selectedPracticeId = onPatientsHost && selectedId ? activeReturn?.practiceId ?? practiceOf.get(selectedId) : undefined;
    const selectedPracticeName = selectedPracticeId
        ? practiceBills.bills.find(bill => bill.invoice.id === selectedId && bill.practiceId === selectedPracticeId)?.practiceName
        : undefined;
    const returnPhase = paymentReturn?.epoch === viewerEpoch() && paymentReturn.invoiceId === selectedId
        ? paymentReturn.phase : undefined;

    const patientBalanceLabel = (invoice: Invoice) => {
        if (invoice.status !== 'balanced') return undefined;
        const refund = invoice.id ? refunds?.get(invoice.id) : undefined;
        if (refund !== undefined) return refund ?? undefined;

        const practice = onPatientsHost
            ? (activeReturn && activeReturn.id === invoice.id ? activeReturn.practiceId : practiceOf.get(invoice.id ?? ''))
            : currentOrganization?.id;
        const settledHere = paymentReceived && paymentReturn.invoicePaid && invoice.id
            && paymentReturn.invoiceId === invoice.id && practice && paymentReturn.practiceId === practice
            && patientId && isBillOf(invoice, practice, patientId);
        return settledHere ? undefined : PAYMENT_RECORDED;
    };
    const headerLabel = selectedInvoice && !canManage ? patientBalanceLabel(selectedInvoice) : undefined;

    // The open bill's state for its header, read the way its row reads it: from the ledger when that
    // read answered, else from the stored status and due date.
    const selectedLedger = selectedInvoice?.id ? ledgers.get(selectedInvoice.id) : undefined;
    const headerOverdue = selectedInvoice
        ? (selectedLedger?.read === 'ready'
            ? pastDueWithRemaining(selectedInvoice, remainingCents(selectedInvoice, selectedLedger.payments))
            : pastDue(selectedInvoice))
        : false;

    const handleRowClick = (invoice: Invoice) => {
        dismissPaymentReturnEntry(paymentReturn?.entryId);
        if (onOpenInvoice) {
            if (invoice.id) onOpenInvoice(invoice.id);
            return;
        }
        setReturnBill(undefined);
        setSelectedInvoice(invoice);
    };

    //: a related person without financial disclosure sees an explanation, not an empty list -
    // "no invoices" would be a lie, and silence would read as a bug. Deliberately does NOT name the
    // patient's financial state, only the permission.
    if (billingUnknown) {
        return billingAccess.failed ? (
            <Alert variant="destructive">
                <AlertTitle>We couldn&rsquo;t check your access to these bills.</AlertTitle>
                <AlertDescription className="grid justify-items-start gap-1">
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={billingAccess.retry}>
                        Try again
                    </button>
                </AlertDescription>
            </Alert>
        ) : (
            <p className="ahr-bill-soft">Checking your access to these bills…</p>
        );
    }

    if (billingGated) {
        return (
            <div className="ak-card ak-card--panel ahr-bill-gated">
                <p className="ak-card__description">
                    You do not have access to this person&apos;s invoices and payments. They can grant it from
                    their Care access settings.
                </p>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            {paymentReceived && !paymentReturn.invoiceId && <p role="status">Payment received</p>}
            {canManage && (
                <div className="flex justify-end">
                    <button type="button" className="btn btn-blue" onClick={() => setEditorOpen(true)}>
                        New Invoice
                    </button>
                </div>
            )}

            {onPatientsHost && !practiceBills.loading && !practiceBills.discoveryFailed && (
                <PracticeReadNotes bills={practiceBills} subject={subject} />
            )}

            {onPatientsHost && practiceBills.discoveryFailed ? (
                // Not knowing where the bills are is not "no bills".
                <Alert variant="destructive">
                    <AlertTitle>{subject ? `We couldn’t find bills for ${subject}.` : "We couldn’t find your bills."}</AlertTitle>
                    <AlertDescription className="grid justify-items-start gap-1">
                        <p>{subject ? "We couldn’t look up the practices that sent these bills." : "The practices that bill you could not be looked up just now."}</p>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={practiceBills.retry}>
                            Try again
                        </button>
                    </AlertDescription>
                </Alert>
            ) : (onPatientsHost ? practiceBills.loading : (loading || !everAsked)) ? (
                // The deck's "not asked yet" frame: a quiet note, never the empty state.
                <p className="ahr-bill-soft">Loading invoices…</p>
            ) : !onPatientsHost && loadError ? (
                loadRefused ? (
                    <p className="ak-status-line ak-status-line--error">{loadError}</p>
                ) : (
                    // A failed read is never "No bills yet"; it says so and can be tried again.
                    // The shared error notice; the retry sits in the description column with the sentence.
                    <Alert variant="destructive">
                        <AlertTitle>{subject ? `We couldn’t load bills for ${subject}.` : "We couldn’t load your bills."}</AlertTitle>
                        <AlertDescription className="grid justify-items-start gap-1">
                            <p>{subject ? "These bills are temporarily unavailable." : "Your bills are temporarily unavailable."}</p>
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setReloadNonce((n) => n + 1)}>
                                Try again
                            </button>
                        </AlertDescription>
                    </Alert>
                )
            ) : shownInvoices.length === 0 && (!onPatientsHost || answeredInFull(practiceBills)) ? (
                // The shared empty state. NO action prop in either mount: staff already
                // have "New Invoice" in the header above, and a patient cannot create a bill at all - so
                // the honest next step for them is not an action but WHAT PRODUCES CONTENT HERE.
                // The patient's is the deck's card: the shared card holding the words, no icon.
                <EmptyState
                    icon={canManage ? ReceiptText : undefined}
                    className={canManage ? '' : 'ak-card'}
                    title={canManage ? 'No invoices for this patient' : 'No bills yet'}
                    description={canManage
                        ? 'Use New Invoice above to bill for a visit.'
                        : 'Bills appear here when a practice sends them. Each bill shows the amount due and the due date.'}
                />
            ) : (
                // Separate lifted cards, three lines at every width, as the deck's phone, tablet and
                // laptop frames all draw them (the 09-01 sweep made the three-line row the only row).
                <div className="ahr-list-stack">
                    {newestShownFirst(shownInvoices).map((invoice) => {
                        // An unread or failed ledger falls back to the stored status alone.
                        const ledger = invoice.id ? ledgers.get(invoice.id) : undefined;
                        const payments = ledger?.read === 'ready' ? ledger.payments : undefined;
                        const remaining = payments ? remainingCents(invoice, payments) : undefined;
                        const overdue = remaining === undefined
                            ? pastDue(invoice)
                            : pastDueWithRemaining(invoice, remaining);
                        const partPaid = payments !== undefined && isPartiallyPaid(invoice, payments);
                        const state = invoiceState(invoice, overdue, partPaid);
                        const refund = patientPay ? patientBalanceLabel(invoice) : undefined;
                        // `createdAtOrganization` names the practice; nothing populates `issuer`, which is
                        // kept only as a fallback for an invoice that does carry one.
                        const practice = createdAtOrganization(invoice).name
                            ?? invoice.issuer?.display?.trim();
                        // Amber means owed and late or part-settled (deck: past due and part paid only).
                        const owed = state === 'past-due' || state === 'part-paid';
                        return (
                            <button
                                key={invoice.id}
                                type="button"
                                aria-label={invoiceRowLabel({
                                    title: `${documentLabel} ${invoiceNumberOf(invoice) ?? invoice.id}`,
                                    issuedBy: practice,
                                    date: billDateLine(invoice, state),
                                    total: formatMoney(invoiceTotalCents(invoice)),
                                    // The SAME word the row displays, from the same map.
                                    status: refund ?? (partPaid && remaining !== undefined
                                        ? `${invoiceStateLabel(state)}, ${formatMoney(remaining)} remaining`
                                        : invoiceStateLabel(state)),
                                })}
                                className="ahr-list-card ahr-bill-row"
                                onClick={() => handleRowClick(invoice)}
                            >
                                <span className="ahr-bill-l1">
                                    <b className="ahr-list-card-title">
                                        {documentLabel} {invoiceNumberOf(invoice) ?? invoice.id}
                                    </b>
                                    {refund ? <span className="ahr-bill-mark shrink-0 text-secondary">{refund}</span>
                                        : <InvoiceStatusMark state={state} className="ahr-bill-mark" />}
                                </span>
                                {practice && <span className="ak-card__description ahr-bill-org">{practice}</span>}
                                <span className="ahr-bill-l3">
                                    <span className="ak-card__description ahr-bill-date">
                                        {billDateLine(invoice, state)}
                                    </span>
                                    {/* The total only: tax is in the opened bill (Spencer 08-28, "tax goes
                                        away in the list views"). */}
                                    <span className="ahr-bill-money">
                                        <b className="ahr-bill-amount" data-owed={owed || undefined}>
                                            {formatMoney(invoiceTotalCents(invoice))}
                                        </b>
                                        {partPaid && remaining !== undefined && (
                                            <span className="ahr-bill-remaining">
                                                {formatMoney(remaining)} remaining
                                            </span>
                                        )}
                                    </span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}

            {canManage && patientId && (
                <InvoiceEditor
                    open={editorOpen}
                    onOpenChange={setEditorOpen}
                    patientId={patientId}
                    onSaved={(saved) => {
                        setEditorOpen(false);
                        setInvoices((current) => {
                            const index = current.findIndex((invoice) => invoice.id === saved.id);
                            return index === -1
                                ? [saved, ...current]
                                : current.map((invoice, i) => (i === index ? saved : invoice));
                        });
                        if (onOpenInvoice && saved.id) onOpenInvoice(saved.id);
                    }}
                />
            )}

            {!onOpenInvoice && (
                <Dialog
                    open={!returnRetired && (selectedInvoice !== null || activeReturn !== undefined)}
                    onOpenChange={(open) => { if (!open) {
                        dismissPaymentReturnEntry(paymentReturn?.entryId);
                        if (patientPay && selectedInvoice?.status === 'balanced') refreshRefunds();
                        setSelectedInvoice(null); setReturnBill(undefined);
                        const next = new URLSearchParams(searchParams);
                        next.delete('invoice'); next.delete('session_id'); next.delete('practice');
                        setSearchParams(next, { replace: true });
                    } }}
                >
                    <DialogContent showCloseButton={false} className="ahr-bill-dialog">
                        {/* The deck's bill header: the number, its state beside it, the close at the far
                            right, and a rule under all three. */}
                        <DialogHeader className="ahr-bill-dialog-top">
                            <span className="ahr-bill-dialog-ttl">
                                <DialogTitle>
                                    {selectedInvoice ? `${documentLabel} ${invoiceNumberOf(selectedInvoice) ?? selectedInvoice.id}` : 'Your bill'}
                                </DialogTitle>
                                {selectedInvoice && (headerLabel
                                    ? <span className="ahr-bill-mark">{headerLabel}</span>
                                    : <InvoiceStatusMark
                                        state={invoiceState(selectedInvoice, headerOverdue)}
                                        audience={canManage ? 'staff' : 'patient'}
                                        className="ahr-bill-mark"
                                    />)}
                                {selectedInvoice && (
                                    <span className="ahr-bill-dialog-when">{billDateLine(selectedInvoice, invoiceState(selectedInvoice, headerOverdue))}</span>
                                )}
                            </span>
                            <DialogClose aria-label="Close" className="ahr-bill-dialog-x">
                                <X aria-hidden="true" />
                            </DialogClose>
                            <DialogDescription className="sr-only">Invoice details</DialogDescription>
                        </DialogHeader>
                        {selectedId && (
                            <div className="ahr-bill-dialog-body">
                            {paymentReceived && paymentReturn.invoiceId === selectedId && (
                                <p role="status">Payment received</p>
                            )}
                            {returnPhase === 'confirming' && <p role="status">Confirming your payment…</p>}
                            {returnPhase === 'unconfirmed' && <p role="status">Your payment is still being confirmed. Check this bill before paying again.</p>}
                            {returnPhase === 'expired' && <p role="status">That payment did not go through. Nothing was charged.</p>}
                            <InvoiceDetail
                                statusInHeader
                                invoiceId={selectedId}
                                invoice={selectedInvoice ?? undefined}
                                refreshVersion={activeReturn ? reloadNonce : undefined}
                                canManage={canManage}
                                //: the Pay button additionally requires the PAY half of the
                                // grant. A related person may be allowed to SEE the invoices without
                                // being allowed to pay them, and `canPayBilling` is true for the
                                // patient-self case, so self-pay is unchanged. InvoiceDetail itself
                                // needs no change - it already derives its Pay button from patientPay.
                                patientPay={patientPay && canPayBilling && returnPhase !== 'confirming'}
                                patientView={!canManage}
                                practiceId={selectedPracticeId}
                                practiceName={selectedPracticeName}
                                patientsHost={onPatientsHost}
                                onChanged={(updated) => {
                                    if (updated.id !== selectedId || (returnBill && returnBill.epoch !== viewerEpoch())) return;
                                    if (selectedPracticeId) practiceBills.acceptRead(updated, selectedPracticeId);
                                    setSelectedInvoice(current => current && current.id === updated.id && compareVersions(updated, current) === -1 ? current : updated);
                                    setInvoices((current) => current.map((invoice) => (invoice.id === updated.id ? updated : invoice)));
                                }}
                            />
                            </div>
                        )}
                    </DialogContent>
                </Dialog>
            )}
        </div>
    );
};

// THE PATIENTS HOST NAMES NO PRACTICE: there the patient's bills are read practice by practice (usePatientBills),
// each with the practice that owns it, and the list shows that read. Only the patient-portal mount asks.
const PatientsHostInvoiceList = (props: PatientInvoiceListProps) => {
    const { patientState } = usePatientServiceContext();
    const { canView } = useCurrentBillingAccess();
    const [reloadNonce, setReloadNonce] = useState(0);
    const [recoveryNonce, setRecoveryNonce] = useState(0);
    const practiceBills = usePatientBills(patientState?.id, canView, reloadNonce, recoveryNonce);
    return <InvoiceListBody {...props} practiceBills={practiceBills}
        onInvoicePaid={() => setReloadNonce(nonce => nonce + 1)} onSocketRecovery={() => setRecoveryNonce(nonce => nonce + 1)} />;
};

const PatientInvoiceList = (props: PatientInvoiceListProps) => {
    const { currentUser, actingAs, currentOrganization } = useAuthServiceContext();
    const { patientState } = usePatientServiceContext();
    // The open bill and its payment controls belong to the viewer who opened it.
    const viewerKey = props.patientPay
        ? JSON.stringify([currentUser?.fhir?.id, actingAs?.relatedPersonId, actingAs?.scope, patientState?.id, currentOrganization?.id])
        : undefined;
    return props.patientPay && isOrglessPatientsHost()
        ? <PatientsHostInvoiceList key={viewerKey} {...props} />
        : <InvoiceListBody key={viewerKey} {...props} />;
};

export default PatientInvoiceList;
