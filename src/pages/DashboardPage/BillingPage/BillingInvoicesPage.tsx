// src/pages/DashboardPage/BillingPage/BillingInvoicesPage.tsx
// Billing workspace v2-1: the Invoices nav page - extracted from the former BillingPage's "Invoices" tab.
// Renders the org-wide InvoiceList plus a canManage('billing')-gated "New Invoice" action that opens the
// InvoiceEditor with no `patientId` (create-only from Billing, so the editor shows its own patient-search
// picker rather than locking to a patient context). After saving, the list refreshes against the index
// and the confirmed creation receipt.
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { HealthcareService, Invoice } from 'fhir/r4';
import { useStaffPermissionServiceContext, usePaginatorServiceContext } from '../../../services';
import { useInSandbox } from '../../../components/SandboxMode/sandboxSends';
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';
import InvoiceEditor from './InvoiceEditor';
import InvoiceList from './InvoiceList';
import FinishedVisitPicker from './FinishedVisitPicker';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useHealthcareServiceServiceContext } from '../../../services/HealthcareServiceService';
import type { FinishedVisitChoice } from '../../../services/BillingExportService';
import { holdWrite, viewerEpoch } from '../../../utils/writeThroughHold';
import { useScopeLifetime } from '../../../hooks/useScopeLifetime';
import { invoiceTotalCents, readInvoiceLines } from '../../../utils/invoiceTransform';
import { formatMoney } from '../../../utils/money';

/** The invoice's own number, which is what a biller calls it - never the FHIR id. */
const invoiceNumber = (invoice: Invoice): string | undefined =>
    invoice.identifier?.find((id) => typeof id.value === 'string' && id.value)?.value;

const BillingInvoicesPage = () => {
    const { currentOrganization } = useAuthServiceContext();
    const organizationId = currentOrganization?.id ?? '';
    return <PracticeInvoices key={`${organizationId}|${viewerEpoch()}`} organizationId={organizationId} />;
};

const PracticeInvoices = ({ organizationId }: { organizationId: string }) => {
    const { canManage } = useStaffPermissionServiceContext();
    const inSandbox = useInSandbox();
    const { actions } = usePaginatorServiceContext();
    const { fetchHealthcareService } = useHealthcareServiceServiceContext();
    const [query, setQuery] = useSearchParams();
    const visitRequested = query.get('finished-visit') === '1';
    const [showVisits, setShowVisits] = useState(visitRequested);
    const [editorOpen, setEditorOpen] = useState(false);
    const [visit, setVisit] = useState<FinishedVisitChoice>();
    const [visitService, setVisitService] = useState<(HealthcareService & { id: string })>();
    const [savedVisitInvoices, setSavedVisitInvoices] = useState<Map<string, string>>(() => new Map());
    const releaseSavedVisits = (id: string) => setSavedVisitInvoices((previous) =>
        new Map([...previous].filter(([, invoiceId]) => invoiceId !== id)));
    const [loadingChoice, setLoadingChoice] = useState(false);
    const chooseAttempt = useRef(0);
    const { generation, isLive } = useScopeLifetime(organizationId);
    // WHAT JUST HAPPENED, BECAUSE NOTHING SAID SO. Issuing an invoice closed the dialog and left the
    // biller looking at a list - no confirmation, no number, and (until the editor stopped invalidating
    // the paginator) not even the row. Saying nothing after an act that bills a patient is the same
    // defect as a refusal that renders as nothing, wearing the other sign.
    const [justSaved, setJustSaved] = useState<string | undefined>();

    const canManageBilling = canManage('billing');
    const pickerOpen = canManageBilling && Boolean(organizationId) && showVisits;
    useEffect(() => {
        if (visitRequested) setShowVisits(true);
    }, [visitRequested]);
    const setPickerOpen = (open: boolean) => {
        chooseAttempt.current += 1;
        setLoadingChoice(false);
        setShowVisits(open);
        if (!open && visitRequested) setQuery((previous) => {
            const next = new URLSearchParams(previous);
            next.delete('finished-visit');
            return next;
        }, { replace: true });
    };
    const chooseVisit = async (choice: FinishedVisitChoice) => {
        const attempt = ++chooseAttempt.current;
        const viewer = viewerEpoch();
        setLoadingChoice(true);
        let service: HealthcareService | undefined;
        if (choice.serviceId) {
            try {
                service = await fetchHealthcareService(choice.serviceId);
            } catch (error) {
                console.error('Could not load the selected visit service:', error);
            }
        }
        if (!isLive(generation) || chooseAttempt.current !== attempt || viewerEpoch() !== viewer) return;
        setVisit(choice);
        setVisitService(service?.id && service.id === choice.serviceId && service.active !== false
            && service.providedBy?.reference === `Organization/${organizationId}`
            ? { ...service, id: service.id } : undefined);
        setPickerOpen(false);
        setEditorOpen(true);
    };

    return (
        <div>
            <div className="flex items-center justify-between">
                <h1 className="ak-page-title">Invoices</h1>
                {canManageBilling && (
                    <div className="flex flex-wrap gap-2">
                        {organizationId && (
                            <button type="button" className="btn btn-blue-ghost" onClick={() => setPickerOpen(true)}>
                                Bill a finished visit
                            </button>
                        )}
                        <button type="button" className="btn btn-blue" onClick={() => {
                            setVisit(undefined);
                            setVisitService(undefined);
                            setEditorOpen(true);
                        }}>
                            New Invoice
                        </button>
                    </div>
                )}
            </div>

            <div className="ak-page-body">
            {justSaved && (
                <DismissibleAlert status="success" onDismiss={() => setJustSaved(undefined)}>
                    {justSaved}
                </DismissibleAlert>
            )}

            <InvoiceList onInvoiceRetired={releaseSavedVisits} />
            </div>

            {pickerOpen && (
                <FinishedVisitPicker
                    organizationId={organizationId}
                    onClose={() => setPickerOpen(false)}
                    onSelect={(choice) => void chooseVisit(choice)}
                    savedVisitIds={new Set(savedVisitInvoices.keys())}
                    selecting={loadingChoice}
                />
            )}
            <InvoiceEditor
                open={editorOpen}
                onOpenChange={setEditorOpen}
                patientId={visit?.patientId}
                finishedVisit={visit}
                visitService={visitService}
                onSaved={(saved, issueUnconfirmed, recovered) => {
                    if (!isLive(generation)) return;
                    holdWrite(saved);
                    actions.updateItem(saved);
                    void actions.refresh();
                    const voided = saved.status === 'cancelled' || saved.status === 'entered-in-error';
                    if (saved.id && voided) releaseSavedVisits(saved.id);
                    if (saved.id && !voided) {
                        const invoiceId = saved.id;
                        const visitIds = readInvoiceLines(saved).flatMap(({ appointmentId }) => appointmentId ? [appointmentId] : []);
                        if (visit && !visitIds.includes(visit.id)) visitIds.push(visit.id);
                        if (visitIds.length) setSavedVisitInvoices((previous) =>
                            new Map([...previous, ...visitIds.map((id) => [id, invoiceId] as const)]));
                    }
                    setEditorOpen(false);
                    // The NUMBER, not just "saved": it is what the biller will quote to the patient, and
                    // it is the one thing on the screen that proves this is the invoice they just made
                    // rather than one that was already there.
                    const number = invoiceNumber(saved);
                    setJustSaved(
                        recovered && saved.status === 'draft'
                            ? `Recovered draft ${number ?? ''} for ${formatMoney(invoiceTotalCents(saved))}. Review the saved draft and re-enter any unapplied edits before issuing.`
                            : issueUnconfirmed
                            ? `Invoice ${number ?? ''} was created. Check its status before trying to issue it again.`
                            : saved.status === 'issued'
                            ? `Invoice ${number ?? ''} issued.`.replace('  ', ' ')
                                + (inSandbox ? ' In Sandbox it is marked Sent, but no email goes to the patient.' : '')
                            : saved.status === 'draft'
                                ? `Invoice ${number ?? ''} saved as a draft.`.replace('  ', ' ')
                                : `Invoice ${number ?? ''} recovered in Billing.`.replace('  ', ' '),
                    );
                }}
            />
        </div>
    );
};

export default BillingInvoicesPage;
