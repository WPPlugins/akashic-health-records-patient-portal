// src/pages/DashboardPage/BillingPage/InvoiceList.tsx
// Phase 2 invoicing, Task 8: the org-wide invoice list that replaces the Billing stub. A
// `<Paginator context="invoices">` render-prop list (mirrors QuestionnairesPage.tsx's Paginator usage -
// fetchFunction/config/context, `children(items, loading)`), rendered with Tailwind + ui/* rows (no new
// @wordpress/components) to match Task 5/6's InvoiceEditor/InvoiceDetail. Row click opens InvoiceDetail in
// a ui/dialog; the dialog's onChanged pushes the updated resource straight into the Paginator's own item
// list via `actions.updateItem` - the same mechanism QuestionnairesPage already uses (there: `deleteItem`
// after a delete) - so a status change (Issue/Mark-as-paid/Void) or an edited draft is reflected on the
// row immediately, without waiting on a WebSocket round-trip.
//
// Live updates from OTHER staff members: this component subscribes directly to the invoice
// updated/deleted WebSocket broadcasts and drives them straight into the Paginator's own `items` via
// `actions.updateItem` and `actions.deleteItem`. The first page can also show a recent write while the
// search index catches up.
import { useCallback, useEffect, useRef, useState } from 'react';
import { drillPeriodDateSearch, drillPeriodFrom } from '../../../utils/reportDrillPeriod';
import { useSearchParams } from 'react-router-dom';
import type { Invoice } from 'fhir/r4';
import { Paginator } from '../../../components';
import {
    useInvoiceServiceContext,
    usePaymentServiceContext,
    useStaffPermissionServiceContext,
    usePaginatorServiceContext,
    useWebSocketServiceContext,
} from '../../../services';
import { formatDate } from '../../../utils/dateUtils';
import { invoiceNumberOf, pastDue, invoicePatientLabel } from './invoiceDisplay';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { invoiceSubjectId, useInvoicePatientNames } from './useInvoicePatientNames';
import { invoiceAmountText, invoiceState } from './invoiceDisplay';
import { InvoiceStatusMark } from './InvoiceStatusMark';
import { useAuthServiceContext } from '../../../services/AuthService';
import { owningPracticeOf } from '../../../utils/billOwner';
import { compareVersions, holdDelete, holdWrite, newestById, viewerEpoch } from '../../../utils/writeThroughHold';
import { ownedRead } from '../../../utils/ownedRead';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { PAYMENT_RECORDED, useInvoiceRefundLabels } from './useInvoiceRefundLabels';
import './billingPricingChips.css';
import './billingInvoiceRow.css';

const INVOICE_LIST_READ_DEADLINE_MS = 20_000;

// The visible filter above the list. Draft/Sent/Paid/Void map straight to a server-side `status` query
// (the datastore indexes Invoice by status, so those paginate server-side). "Past due" has no FHIR status
// of its own - it fetches the ISSUED set server-side and refines it client-side to overdue rows (v2
// design §2c: FHIR Invoice search has no due-date param, so past-due can't be a clean server query).
type InvoiceFilter = 'all' | 'draft' | 'sent' | 'past-due' | 'paid' | 'void';

const FILTERS: { value: InvoiceFilter; label: string }[] = [
    { value: 'all', label: 'All' },
    { value: 'draft', label: 'Draft' },
    { value: 'sent', label: 'Sent' },
    { value: 'past-due', label: 'Past due' },
    { value: 'paid', label: 'Paid' },
    { value: 'void', label: 'Void' },
];

// filter the FHIR `status` sent to the server. "All" sends none; "Past due" fetches issued then refines.
// Void asks for both statuses the list shows as Void (invoiceState), so neither kind of void goes missing.
export const FILTER_SERVER_STATUS: Record<InvoiceFilter, string | undefined> = {
    all: undefined,
    draft: 'draft',
    sent: 'issued',
    'past-due': 'issued',
    paid: 'balanced',
    void: 'cancelled,entered-in-error',
};

// The Overview dashboard's stat cards deep-link here with `?filter=<value>` to pre-select a filter; this
// guards that value against the known set (an unknown/absent param leaves the default 'all' in place).
const isInvoiceFilter = (value: string | null): value is InvoiceFilter =>
    value !== null && FILTERS.some((option) => option.value === value);

// Patient names come from useInvoicePatientNames: the session cache first, then one read per patient
// the cache lacks. A read the server refuses leaves the fallback label.
// An internal id is never the fallback: it tells a biller nothing and once reached a printed invoice.
const patientLabel = (invoice: Invoice, names: Record<string, string>): string =>
    invoicePatientLabel(invoice, names[invoiceSubjectId(invoice) ?? '']);

const isPaidInvoiceForPractice = (invoice: Invoice, organizationId: string | undefined): invoice is Invoice & { id: string } =>
    Boolean(invoice.id && invoice.status === 'balanced' && organizationId && owningPracticeOf(invoice) === organizationId);

const InvoiceRows = ({ rows, organizationId, refundRefresh, onSelect }: {
    rows: Invoice[];
    organizationId?: string;
    refundRefresh: number;
    onSelect: (invoice: Invoice, patient: string) => void;
}) => {
    const names = useInvoicePatientNames(rows);
    const { getPaymentRefundStatus } = usePaymentServiceContext();
    const refunds = useInvoiceRefundLabels(rows, invoice => isPaidInvoiceForPractice(invoice, organizationId)
        ? organizationId : undefined, organizationId, refundRefresh, getPaymentRefundStatus);
    // A flush card: the rows reach its edges, as the frame draws the list.
    return (
        <div data-slot="card">
            {rows.map((invoice) => {
                const overdue = pastDue(invoice);
                const patient = patientLabel(invoice, names);
                const confirmed = invoice.id ? refunds?.get(invoice.id) : undefined;
                const refund = confirmed === undefined && isPaidInvoiceForPractice(invoice, organizationId) ? PAYMENT_RECORDED : confirmed;
                return (
                    <button
                        key={invoice.id}
                        type="button"
                        className="ak-row billing-invoice-row w-full flex-wrap text-left"
                        onClick={() => onSelect(invoice, patient)}
                    >
                        {/* The deck's flat wrapping row: what does not fit drops to the next line. */}
                        <span className="ak-row__name shrink-0">
                            Invoice {invoiceNumberOf(invoice) ?? invoice.id}
                        </span>
                        <span className="ak-row__detail">{patient}</span>
                        {/* On a phone the row is two lines, as the frame draws it: the badge leads the second, date and amount end it. */}
                        <span className="order-1 basis-full sm:hidden" aria-hidden="true" />
                        <span className="order-3 flex-1 sm:order-none" aria-hidden="true" />
                        {/* Date and amount wrap as one, so a phone never leaves the amount alone on a line. */}
                        <span className="order-4 flex shrink-0 items-center gap-[10px] sm:order-none">
                            <span className="ak-row__detail">
                                {formatDate(invoice.date ?? invoice.meta?.lastUpdated)}
                            </span>
                            <span className="ak-row__time">
                                {invoiceAmountText(invoice)}
                            </span>
                        </span>
                        {/* The billing deck's badge; overdue reads Past due. */}
                        <span className="order-2 sm:order-none">
                            {refund ? <span className={refund === PAYMENT_RECORDED ? 'ak-pill ak-pill--square' : 'ak-pill ak-pill--square ak-pill--warn'}>{refund}</span>
                                : <InvoiceStatusMark state={invoiceState(invoice, overdue)} audience="staff" bordered />}
                        </span>
                    </button>
                );
            })}
        </div>
    );
};

const InvoiceList = ({ onInvoiceRetired }: { onInvoiceRetired?: (id: string) => void } = {}) => {
    const { fetchInvoices } = useInvoiceServiceContext();
    const { canManage } = useStaffPermissionServiceContext();
    const { actions } = usePaginatorServiceContext();
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { currentOrganization } = useAuthServiceContext();
    const organizationId = currentOrganization?.id;
    const retiredRef = useRef(onInvoiceRetired);
    retiredRef.current = onInvoiceRetired;

    const [searchParams] = useSearchParams();
    const filterParam = searchParams.get('filter');
    // Keep the drill-down period until the staff member chooses to show all dates.
    const [period, setPeriod] = useState(() => drillPeriodFrom(searchParams));

    const [selectedInvoice, setSelectedInvoice] = useState<Invoice | null>(null);
    const [selectedPatient, setSelectedPatient] = useState('');
    const [refundRefresh, setRefundRefresh] = useState(0);
    const refreshRefunds = () => setRefundRefresh(value => value + 1);
    useRereadOnReturn(refreshRefunds, Boolean(organizationId));
    // Seed the filter from the deep-link param (Overview stat cards) so arriving here already shows the
    // right status; fall back to 'all'. The effect below follows a later param change (e.g. navigating in
    // from another card while this list is still mounted).
    const [filter, setFilter] = useState<InvoiceFilter>(isInvoiceFilter(filterParam) ? filterParam : 'all');
    useEffect(() => {
        if (isInvoiceFilter(filterParam)) setFilter(filterParam);
    }, [filterParam]);

    const canManageBilling = canManage('billing');

    const serverStatus = FILTER_SERVER_STATUS[filter];
    const viewer = viewerEpoch();
    const paginatorContext = JSON.stringify(['invoices', viewer, organizationId, filter, period]);
    const fetchFiltered = useCallback(
        (pageSize: number, pageParam?: string, query?: string) =>
            ownedRead(
                request => fetchInvoices(pageSize, pageParam, query, serverStatus,
                    period ? drillPeriodDateSearch(period) : undefined, organizationId, request),
                { deadlineMs: INVOICE_LIST_READ_DEADLINE_MS, owns: () => viewerEpoch() === viewer },
            ),
        [fetchInvoices, serverStatus, period, organizationId, viewer],
    );

    // `actions` is a fresh object every render of the app-wide PaginatorServiceProvider (its
    // updateItem/deleteItem aren't memoized), so the subscribe effect below reads through this ref
    // instead of depending on `actions` directly - that keeps the WebSocket subscription stable
    // (subscribe once, unsubscribe on unmount) while always calling the current actions.
    const actionsRef = useRef(actions);
    actionsRef.current = actions;

    useEffect(() => {
        const handleInvoiceUpdated = (cloudEvent: any) => {
            const invoice: Invoice | undefined = cloudEvent?.data;
            // Ignore a malformed/partial broadcast payload (missing id or status) - a statusless invoice in
            // the rendered list would crash the status badge. The next real fetch carries the full resource.
            if (organizationId && invoice?.id && invoice?.status && owningPracticeOf(invoice) === organizationId) {
                holdWrite(invoice);
                actionsRef.current.updateItem(invoice);
                if (invoice.status === 'cancelled' || invoice.status === 'entered-in-error') retiredRef.current?.(invoice.id);
                setSelectedInvoice(current => current && current.id === invoice.id
                    && compareVersions(invoice, current) !== -1 ? invoice : current);
            }
        };
        const handleInvoiceDeleted = (cloudEvent: any) => {
            const invoice: Invoice | undefined = cloudEvent?.data;
            const practice = owningPracticeOf(invoice);
            if (invoice?.id && (!practice || practice === organizationId)) {
                holdDelete({ resourceType: 'Invoice', id: invoice.id });
                actionsRef.current.deleteItem(invoice.id);
                retiredRef.current?.(invoice.id);
            }
        };

        subscribe('com.akashichealthrecords.fhir.invoice.updated', handleInvoiceUpdated);
        subscribe('com.akashichealthrecords.fhir.invoice.deleted', handleInvoiceDeleted);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.invoice.updated', handleInvoiceUpdated);
            unsubscribe('com.akashichealthrecords.fhir.invoice.deleted', handleInvoiceDeleted);
        };
    }, [subscribe, unsubscribe, organizationId]);

    const renderRows = (invoices: Invoice[]) => {
        // The server returned nothing for this filter return null so ONLY the Paginator's own
        // emptyMessage shows (don't stack a second "no past-due" message under "no invoices yet").
        if (invoices.length === 0) {
            return null;
        }

        // A broadcast may move an invoice out of the filter after its page was fetched.
        const rows = newestById(invoices).filter(invoice => (!serverStatus || serverStatus.split(',').includes(invoice.status))
            && (filter !== 'past-due' || pastDue(invoice)));

        if (rows.length === 0) {
            return (
                <p className="ak-empty ak-empty--boxed">
                    {filter === 'past-due' ? 'No past-due invoices on this page.' : 'No invoices match this filter.'}
                </p>
            );
        }

        return (
            <InvoiceRows
                rows={rows}
                organizationId={organizationId}
                refundRefresh={refundRefresh}
                onSelect={(invoice, patient) => {
                    setSelectedInvoice(invoice);
                    setSelectedPatient(patient);
                }}
            />
        );
    };

    return (
        <>
            {/* Status filter: one toggle button per state, pressed = primary fill. */}
            <div className="billing-pricing-chips mb-4" role="group" aria-label="Show invoices">
                {FILTERS.map((option) => (
                    <button
                        key={option.value}
                        type="button"
                        onClick={() => setFilter(option.value)}
                        className="btn btn-blue-ghost-sm"
                        aria-pressed={filter === option.value}
                    >
                        {option.label}
                    </button>
                ))}
            </div>
            {period && (
                <p className="ak-status-line mb-4">
                    Issued {formatDate(period.from)} to {formatDate(period.to)}.{' '}
                    <button type="button" className="ak-link" onClick={() => setPeriod(null)}>Show all dates</button>
                </p>
            )}

            <Paginator
                fetchFunction={fetchFiltered}
                config={{ pageSize: 10, refreshOnReturn: true, preserveSearchCase: true,
                    privateSearchScope: JSON.stringify(['invoices', viewer, organizationId]) }}
                context={paginatorContext}
                showPageNumber
                loadingMessage="Loading invoices…"
                deniedMessage="Your role does not include reading invoices. Ask an administrator if you need access."
                noMatchMessage="No invoices match that number or patient name."
                emptySearchPageMessage="No matches in these invoices. Use Next to continue searching."
                searchPlaceholder="Search by invoice number or patient name…"
                emptyMessage={
                    filter === 'all'
                        // Only somebody who can create one is told to.
                        ? canManageBilling ? 'No invoices yet. Create one to get started.' : 'No invoices yet.'
                        : `No ${FILTERS.find((f) => f.value === filter)?.label.toLowerCase() ?? ''} invoices.`
                }
            >
                {(invoices: Invoice[]) => renderRows(invoices)}
            </Paginator>

            <InvoiceDetailDialog
                invoice={selectedInvoice}
                patientLabel={selectedPatient}
                canManage={canManageBilling}
                onClose={() => {
                    if (selectedInvoice?.status === 'balanced') refreshRefunds();
                    setSelectedInvoice(null);
                }}
                onChanged={(updated) => {
                    setSelectedInvoice(updated);
                    actions.updateItem(updated);
                    if (updated.id && (updated.status === 'cancelled' || updated.status === 'entered-in-error')) {
                        retiredRef.current?.(updated.id);
                    }
                }}
            />
        </>
    );
};

export default InvoiceList;
