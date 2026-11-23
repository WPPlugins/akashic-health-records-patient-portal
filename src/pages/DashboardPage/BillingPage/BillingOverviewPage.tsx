// src/pages/DashboardPage/BillingPage/BillingOverviewPage.tsx
// Billing workspace v2: the Overview dashboard + default billing landing (redirect target for
// /dashboard/billing). Status-count cards (Draft/Sent/Past due/Paid), then a second row pairing the
// recent-invoices list (3/4) with the total-outstanding figure (1/4). Org-wide billing settings (sales tax
// + default payment terms) live on the Pricing options page's Settings tab (BillingSettingsTab.tsx), NOT
// here. All reads go through useInvoiceServiceContext(); Radix ui/* + Tailwind, no @wordpress/components.
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Invoice } from 'fhir/r4';
import { useInvoiceServiceContext } from '../../../services/InvoiceService.tsx';
import { formatMoney } from '../../../utils/money';
import { formatDate } from '../../../utils/dateUtils';
import { invoiceAmountText, invoiceNumberOf, pastDue, invoicePatientLabel, invoiceState } from './invoiceDisplay';
import { invoiceSubjectId, useInvoicePatientNames } from './useInvoicePatientNames';
import { InvoiceStatusMark } from './InvoiceStatusMark';
import './billingInvoiceRow.css';
import './billingOverview.css';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { needsLedger, summarizeOutstanding, type Ledgers, type OutstandingSummary } from './billingOverviewModel';
import { useStaffPermissionServiceContext, useWebSocketServiceContext } from '../../../services';
import { useAuthServiceContext } from '../../../services/AuthService';
import { owningPracticeOf } from '../../../utils/billOwner';
import { compareVersions, viewerEpoch } from '../../../utils/writeThroughHold';
import { useScopeLifetime } from '../../../hooks/useScopeLifetime';
import { InvoiceDetailDialog } from './InvoiceDetailDialog';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import InsuranceUsageSection from './InsuranceUsageSection';

// Unpack a Bundle's resources - the server org-scopes the search, so every entry is an in-scope Invoice.
const unpack = (bundle: { entry?: { resource?: Invoice }[] }): Invoice[] =>
    (bundle.entry ?? []).map((e) => e.resource).filter((r): r is Invoice => Boolean(r));

const invoiceWhen = (invoice: Invoice) => invoice.date ?? invoice.meta?.lastUpdated ?? '';

// A stat card is a button: clicking it lands on the Invoices list with that status pre-selected in the
// filter (via ?filter=; InvoiceList reads it on mount). w-full so the button fills its grid cell.
const StatCard = ({ label, value, accent, onClick }: { label: string; value: number | null; accent?: boolean; onClick: () => void }) => (
    <button type="button" onClick={onClick} className="ak-card ak-card--panel w-full text-left">
        <span className={`ak-metric__value${accent && (value ?? 0) > 0 ? ' ak-metric__value--bad' : ''}`}>
            {value === null ? 'Could not load' : value}
        </span>
        <span className="ak-metric__label">{label}</span>
    </button>
);

type InvoiceOpening = { invoice: Invoice; patient: string; generation: number; opening: number };

const BillingOverviewPage = () => {
    const navigate = useNavigate();
    const { countInvoices, fetchInvoices, fetchInvoicePayments } = useInvoiceServiceContext();
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { currentOrganization } = useAuthServiceContext();
    const { canManage } = useStaffPermissionServiceContext();
    const organizationId = currentOrganization?.id;
    const { generation, isLive } = useScopeLifetime(`${organizationId ?? ''}#${viewerEpoch()}`);
    const [selection, setSelection] = useState<InvoiceOpening | null>(null);
    const opening = useRef(0);
    const selected = selection?.generation === generation ? selection : null;
    const selectedRef = useRef(selected);
    selectedRef.current = selected;
    const [readAttempt, setReadAttempt] = useState(0);
    useRereadOnReturn(() => setReadAttempt(attempt => attempt + 1));

    useEffect(() => {
        let indexRecheck: ReturnType<typeof setTimeout> | undefined;
        const changed = (event: { data?: Invoice }) => {
            const invoice = event.data;
            if (!organizationId || owningPracticeOf(invoice) !== organizationId) return;
            if (isLive(generation) && invoice?.id && invoice.status) {
                setSelection(current => current?.generation === generation && current.invoice.id === invoice.id
                    && compareVersions(invoice, current.invoice) !== -1 ? { ...current, invoice } : current);
            }
            setReadAttempt(attempt => attempt + 1);
            // Status counts use the search index, which can lag the payment's committed write.
            clearTimeout(indexRecheck);
            indexRecheck = setTimeout(() => setReadAttempt(attempt => attempt + 1), 20_000);
        };
        const names = ['created', 'updated', 'deleted'].map(action => `com.akashichealthrecords.fhir.invoice.${action}`);
        names.forEach(name => subscribe(name, changed));
        return () => {
            clearTimeout(indexRecheck);
            names.forEach(name => unsubscribe(name, changed));
        };
    }, [organizationId, subscribe, unsubscribe, generation, isLive]);

    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>();
    const [draftCount, setDraftCount] = useState(0);
    const [paidCount, setPaidCount] = useState(0);
    const [owed, setOwed] = useState<OutstandingSummary>({ sent: 0, pastDue: 0, outstandingCents: 0 });
    const [recent, setRecent] = useState<Invoice[]>([]);
    const [recentFor, setRecentFor] = useState<number>();
    const patientNames = useInvoicePatientNames(recent);

    useEffect(() => {
        let active = true;
        const epoch = viewerEpoch();
        const load = async () => {
            setLoading(true);
            setError(undefined);
            try {
                // Draft/Paid are cheap server-side `_summary=count` calls. The issued (= sent/unpaid) set is
                // pulled IN FULL - paginated to exhaustion - because both the past-due count and the
                // outstanding-dollar total are derived from the actual resources (FHIR has no server-side
                // sum, and "past due" keys off a due-date extension that isn't a searchable param), so a
                // capped fetch would silently undercount BOTH. Sent count = the size of that full set. At
                // practice scale the unpaid set is small (invoices get paid or voided); the page ceiling in
                // fetchAllIssued is only a runaway guard. Recent is a plain last-10 fetch. All fired together.
                const fetchAllIssued = async (): Promise<{ all: Invoice[]; complete: boolean }> => {
                    const all: Invoice[] = [];
                    let complete = false;
                    let pageParam: string | undefined;
                    // 50 pages * 100 = 5000 issued invoices - no beta-scale practice approaches this. If it
                    // ever trips, that's the signal to move this aggregation server-side (an API endpoint),
                    // not to raise the cap.
                    for (let page = 0; page < 50; page++) {
                        const bundle = await fetchInvoices(100, pageParam, undefined, 'issued');
                        all.push(...unpack(bundle).filter(invoice => invoice.status === 'issued'));
                        const nextUrl = bundle.link?.find((l) => l.relation === 'next')?.url;
                        const match = nextUrl?.match(/page=([^&]*)/);
                        pageParam = match ? match[1] : undefined;
                        if (!pageParam) { complete = true; break; }
                    }
                    return { all, complete };
                };
                const readLedgers = async (invoices: Invoice[]): Promise<Ledgers> => {
                    const ledgers: Ledgers = new Map();
                    const owing = invoices.filter(needsLedger);
                    for (let from = 0; from < owing.length; from += 5) {
                        await Promise.all(owing.slice(from, from + 5).map(async (invoice) => {
                            try {
                                ledgers.set(invoice.id as string, await fetchInvoicePayments(invoice.id as string));
                            } catch {
                                ledgers.set(invoice.id as string, 'unreadable');
                            }
                        }));
                    }
                    return ledgers;
                };
                const [draft, paid, issued, recentBundle] = await Promise.all([
                    countInvoices('draft'),
                    countInvoices('balanced'),
                    fetchAllIssued(),
                    fetchInvoices(10),
                ]);
                const ledgers = await readLedgers(issued.all);
                if (!active || viewerEpoch() !== epoch) return;
                setDraftCount(draft);
                setPaidCount(paid);
                setOwed(summarizeOutstanding(issued.all, ledgers, issued.complete));
                setRecent(unpack(recentBundle));
                setRecentFor(generation);
            } catch (err) {
                if (!active) return;
                console.error('Error loading billing overview:', err);
                setError(relayServerFailure(err, 'We could not load the billing overview. Try again.'));
            } finally {
                if (active) setLoading(false);
            }
        };
        void load();
        return () => {
            active = false;
        };
    }, [countInvoices, fetchInvoices, fetchInvoicePayments, organizationId, readAttempt, generation]);

    return (
        <div>
            <div className="flex items-center justify-between">
                <h1 className="ak-page-title">Overview</h1>
                {canManage('billing') && (
                    <button type="button" className="btn btn-blue" onClick={() => navigate('/dashboard/billing/invoices?finished-visit=1')}>
                        Bill a finished visit
                    </button>
                )}
            </div>

            <div className="ak-page-body billing-overview">
            <InsuranceUsageSection />
            {loading ? (
                <p className="ak-status-line">Loading billing overview…</p>
            ) : error ? (
                <p className="ak-status-line ak-status-line--error">{error}</p>
            ) : (
                <>
                    <div className="billing-overview-stats">
                        <StatCard label="Draft" value={draftCount} onClick={() => navigate('/dashboard/billing/invoices?filter=draft')} />
                        <StatCard label="Sent" value={owed.sent} onClick={() => navigate('/dashboard/billing/invoices?filter=sent')} />
                        <StatCard label="Past due" value={owed.pastDue} accent onClick={() => navigate('/dashboard/billing/invoices?filter=past-due')} />
                        <StatCard label="Paid" value={paidCount} onClick={() => navigate('/dashboard/billing/invoices?filter=paid')} />
                    </div>

                    {/* Second row: recent invoices (3/4) beside the total-outstanding figure (1/4). On a
                        narrow screen they stack (grid-cols-1); at lg they split 3:1. */}
                    <div className="billing-overview-grid grid grid-cols-1 items-start lg:grid-cols-4">
                        <section className="ak-card ak-card--panel flex flex-col gap-2 lg:col-span-3">
                            <div className="ak-card__header border-b">
                                <h3 className="ak-card__title">Recent invoices</h3>
                            </div>
                            {recent.length === 0 ? (
                                <p className="ak-empty ak-empty--compact">No invoices yet.</p>
                            ) : (
                                <div>
                                    {recent.map((invoice) => {
                                        const overdue = pastDue(invoice);
                                        return (
                                            <button
                                                key={invoice.id}
                                                type="button"
                                                className="ak-row billing-invoice-row w-full flex-wrap text-left"
                                                onClick={() => {
                                                    const owner = owningPracticeOf(invoice);
                                                    if (!organizationId || recentFor !== generation || (owner && owner !== organizationId)) return;
                                                    setSelection({ invoice, patient: invoicePatientLabel(invoice, patientNames[invoiceSubjectId(invoice) ?? '']),
                                                        generation, opening: ++opening.current });
                                                }}
                                            >
                                                <span className="ak-row__name shrink-0">
                                                    Invoice {invoiceNumberOf(invoice) ?? invoice.id}
                                                </span>
                                                <span className="ak-row__detail">
                                                    {invoicePatientLabel(invoice, patientNames[invoiceSubjectId(invoice) ?? ''])}
                                                </span>
                                                {/* On a phone the row is two lines, as the frame draws it: the badge leads the second, date and amount end it. */}
                                                <span className="order-1 basis-full sm:hidden" aria-hidden="true" />
                                                <span className="order-3 flex-1 sm:order-none" aria-hidden="true" />
                                                {/* Date and amount wrap as one, so a phone never leaves the amount alone on a line. */}
                                                <span className="order-4 flex shrink-0 items-center gap-[10px] sm:order-none">
                                                    <span className="ak-row__detail">
                                                        {formatDate(invoiceWhen(invoice) || undefined)}
                                                    </span>
                                                    <span className="ak-row__time">
                                                        {invoiceAmountText(invoice)}
                                                    </span>
                                                </span>
                                                <span className="order-2 sm:order-none">
                                                    <InvoiceStatusMark state={invoiceState(invoice, overdue)} audience="staff" bordered />
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </section>

                        <section className="ak-card ak-card--panel flex flex-col gap-2 lg:col-span-1">
                            <div className="ak-card__header border-b">
                                <h3 className="ak-card__title">Total outstanding</h3>
                                <p className="ak-card__description">Unpaid sent invoices.</p>
                            </div>
                            <div>
                                <div className="ak-row">
                                    <span className="ak-row__detail">Sent</span>
                                    <span className="ak-row__state">
                                        {owed.sent === null ? 'Could not load' : owed.sent}
                                    </span>
                                </div>
                                <div className="ak-row">
                                    <span className="ak-row__detail">Past due</span>
                                    <span className={`ak-row__state${(owed.pastDue ?? 0) > 0 ? ' ak-row__state--bad' : ''}`}>
                                        {owed.pastDue === null ? 'Could not load' : owed.pastDue}
                                    </span>
                                </div>
                                <div className="ak-row">
                                    <span className="ak-row__name">Total</span>
                                    {owed.outstandingCents === null ? (
                                        <span className="ak-row__state">Could not load</span>
                                    ) : (
                                        <span className="ak-metric__value billing-overview-total ml-auto">{formatMoney(owed.outstandingCents)}</span>
                                    )}
                                </div>
                            </div>
                        </section>
                    </div>
                </>
            )}
            </div>
            <InvoiceDetailDialog
                invoice={selected?.invoice ?? null}
                patientLabel={selected?.patient ?? ''}
                canManage={canManage('billing')}
                onClose={() => {
                    if (selectedRef.current?.opening === selected?.opening) setSelection(null);
                }}
                onChanged={(updated) => {
                    const live = selectedRef.current;
                    if (!selected || !live || !isLive(live.generation) || live.opening !== selected.opening
                        || updated.id !== live.invoice.id
                        || (owningPracticeOf(updated) && owningPracticeOf(updated) !== organizationId)
                        || compareVersions(updated, live.invoice) === -1) return;
                    setSelection(current => current?.opening === live.opening && compareVersions(updated, current.invoice) !== -1
                        ? { ...current, invoice: updated } : current);
                    setRecent(current => current.map(invoice => invoice.id === updated.id && compareVersions(updated, invoice) !== -1 ? updated : invoice));
                    if (compareVersions(updated, live.invoice) === 1 || updated.status !== live.invoice.status) {
                        setReadAttempt(attempt => attempt + 1);
                    }
                }}
            />
        </div>
    );
};

export default BillingOverviewPage;
