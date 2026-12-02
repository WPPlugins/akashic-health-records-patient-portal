import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import type { Invoice } from 'fhir/r4';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog';
import { Input } from '../../../components/ui/input';
import { environment } from '../../../environments/environment';
import { useHttpService } from '../../../services/HttpService';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { claimProcedure, CPT_SYSTEM, type ClaimProcedure, type ProcedureSystem } from '../../../utils/claimProcedure';
import { formatDateTime } from '../../../utils/dateUtils';
import { invoiceTotalCents, lineAmountCents, readInvoiceLines } from '../../../utils/invoiceTransform';
import { formatMoney } from '../../../utils/money';
import { useSaveScope, type SaveTransport } from '../../../utils/saveOperation';
import { FHIR_ID, type StediClaimFixture } from '../../../utils/stediTestFixture';
import { ClaimProcedureInput } from './ClaimProcedureInput';
import { StediTestClaimStatus, type ClaimSendReview } from './StediTestClaimStatus';
import { ProductInvoiceClaim, type ProductClaimReview, type RenderingNpiIssue } from './ProductInvoiceClaim';

type ClaimFields = {
    procedure?: ClaimProcedure;
    modifiers?: string[];
    appointmentId?: string;
    encounterId?: string;
    diagnosisIds?: string[];
    placeOfService?: string;
    serviceDateFrom?: string;
    serviceDateTo?: string;
    serviceTimeZone?: string;
    billableUnits?: string;
    confirmed?: boolean;
    dateRangeConfirmed?: boolean;
};

type Diagnosis = { id: string; code: string; version: string };
type VisitChoice = { id: string; version: string; start?: string; end?: string };
type ClaimLine = {
    lineId?: string;
    sequence?: number;
    legacySequence?: number;
    description: string;
    fields: ClaimFields;
    diagnoses: Diagnosis[];
    missing: string[];
};
type ChargeList = { invoiceVersion?: string; status: string; canEdit?: boolean; lines: ClaimLine[]; encounters?: VisitChoice[] };
type VisitOptions = { encounter: VisitChoice; appointments?: VisitChoice[]; unavailableAppointments?: number; diagnoses: Diagnosis[] };
type ClaimReview = {
    mode?: 'test'; invoiceId?: string; invoiceVersion?: string;
    primary: Diagnosis; lines: { lineId: string; sequence: number; fields: ClaimFields }[];
    renderingNpiIssue?: RenderingNpiIssue;
};

// The fixture sends to the synthetic claims payer even when the eligibility test uses another payer.
const testClaimPayer = { id: 'STEDI', name: 'Stedi Test Payer' };
const claimReviewSteps = new Map([
    ['Procedure', 'Enter the procedure code.'],
    ['Place of service', 'Enter the code for where the visit happened.'],
    ['Visit and encounter', 'Choose the completed visit record and its booked appointment.'],
    ['Diagnosis', 'Choose a diagnosis code for this charge.'],
    ['Local service dates', 'Enter the service dates and time zone.'],
    ['Billable units', 'Enter how many units to bill.'],
    ['Confirmation', 'Tick the box that confirms the service dates, time zone, place, and units.'],
    ['Payer and code date range confirmation', 'Tick the box that confirms the payer and procedure allow this date range.'],
]);

function reviewedAmounts(invoice: Invoice, review: ClaimReview) {
    if (!review.invoiceVersion || invoice.meta?.versionId !== review.invoiceVersion || invoice.id !== review.invoiceId
        || !review.lines.length) return undefined;
    const stored = invoice.lineItem ?? [];
    const parsed = readInvoiceLines(invoice);
    const byLine = new Map<string, number>();
    let total = 0;
    for (const line of review.lines) {
        const index = stored.findIndex(item => item.id === line.lineId);
        const item = stored[index];
        const base = item?.priceComponent?.[0];
        const value = base?.amount?.value;
        const factor = base?.factor ?? 1;
        if (!item || item.sequence !== line.sequence || item.priceComponent?.length !== 1 || base?.type !== 'base'
            || base.amount?.currency !== 'USD' || typeof value !== 'number' || !Number.isFinite(value) || value < 0
            || !Number.isFinite(factor) || factor <= 0 || byLine.has(line.lineId)) return undefined;
        const amount = lineAmountCents(parsed[index]);
        if (!Number.isSafeInteger(amount)) return undefined;
        byLine.set(line.lineId, amount);
        total += amount;
    }
    return Number.isSafeInteger(total) ? { byLine, total } : undefined;
}

const editKey = (line: ClaimLine | undefined): string =>
    line?.lineId ? 'id:' + line.lineId : line?.legacySequence ? 'sequence:' + line.legacySequence : '';

const dateLabel = (date?: string): string =>
    date && /^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d\d:\d\d))?$/.test(date) && Number.isFinite(Date.parse(date))
        ? formatDateTime(date) : '';

function visitLabel(visit: VisitChoice, undated: string): string {
    const start = dateLabel(visit.start);
    const end = dateLabel(visit.end);
    return end && end !== start ? (start || undated) + ' – ' + end : start || undated;
}

function labelledChoices(visits: VisitChoice[] | undefined, undated: string) {
    const choices = (visits ?? []).map(visit => ({ ...visit, label: visitLabel(visit, undated) }));
    const counts = new Map<string, number>();
    for (const choice of choices) counts.set(choice.label, (counts.get(choice.label) ?? 0) + 1);
    return choices.map(choice => ({ ...choice, ambiguous: counts.get(choice.label) !== 1 }));
}

function localServiceDay(instant?: string, timeZone?: string): string | undefined {
    if (!instant || !timeZone || !/T.*(?:Z|[+-]\d\d:\d\d)$/.test(instant)) return;
    try {
        const date = new Date(instant);
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
        }).formatToParts(date);
        const part = (name: string) => parts.find(item => item.type === name)?.value;
        return [part('year'), part('month'), part('day')].join('-');
    } catch {
        return undefined;
    }
}

export function InvoiceClaimCharges({ invoiceId, practiceId, invoice, testClaim, canSubmitTestClaim = false, productClaim, onClose, onRefreshInvoice }: {
    invoiceId: string;
    practiceId: string;
    invoice: Invoice;
    testClaim?: StediClaimFixture;
    canSubmitTestClaim?: boolean;
    productClaim?: { patientId: string; canSubmit: boolean };
    onClose: () => void;
    onRefreshInvoice: () => void;
}) {
    const { get, put } = useHttpService();
    const helpId = useId();
    const scope = useSaveScope(practiceId + '/' + invoiceId, onClose);
    const url = environment.fhirBaseApi + '/invoice-claim-charges/' + encodeURIComponent(invoiceId);
    const [data, setData] = useState<ChargeList>();
    const [selectedCharge, setSelectedCharge] = useState('');
    const [fields, setFields] = useState<ClaimFields>({});
    const [procedureSystem, setProcedureSystem] = useState<ProcedureSystem>(CPT_SYSTEM);
    const [procedureCode, setProcedureCode] = useState('');
    const [modifiers, setModifiers] = useState('');
    const [visit, setVisit] = useState<VisitOptions>();
    const [visitRead, setVisitRead] = useState(0);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState(false);
    const [draftChanged, setDraftChanged] = useState(false);
    const [selectedLines, setSelectedLines] = useState<string[]>([]);
    const [primary, setPrimary] = useState('');
    const [review, setReview] = useState<ClaimReview>();

    const selectLine = useCallback((line?: ClaimLine) => {
        setSelectedCharge(editKey(line));
        setFields(line?.fields ?? {});
        setProcedureSystem(line?.fields.procedure?.system ?? CPT_SYSTEM);
        setProcedureCode(line?.fields.procedure?.code ?? '');
        setModifiers(line?.fields.modifiers?.join(', ') ?? '');
        setSaved(false);
        setDraftChanged(false);
    }, []);

    const load = useCallback(async (preferredKey?: string) => {
        const operation = scope.start();
        setBusy(true);
        setError(undefined);
        setReview(undefined);
        try {
            const answer = await operation.step(() => get<ChargeList>(url, operation.transport));
            if (!operation.belongs()) return;
            setData(answer);
            selectLine(answer.lines.find(line => preferredKey && editKey(line) === preferredKey)
                ?? answer.lines.find(line => editKey(line)));
            setVisit(undefined);
            setVisitRead(attempt => attempt + 1);
            setReview(undefined);
            setSelectedLines([]);
            setPrimary('');
        } catch (cause) {
            if (operation.belongs()) setError(relayServerFailure(cause, 'Claim charges could not be loaded.'));
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    }, [get, scope, selectLine, url]);

    useEffect(() => { void load(); }, [load]);
    const encounterId = fields.encounterId;
    const encounterChoices = labelledChoices(data?.encounters, 'Visit record date not recorded');
    const selectedEncounterId = encounterChoices.find(choice => choice.id === encounterId && !choice.ambiguous)?.id;
    useEffect(() => {
        setVisit(undefined);
        if (!selectedEncounterId) return;
        const operation = scope.start();
        const query = new URLSearchParams({ encounterId: selectedEncounterId });
        void operation.step(() => get<VisitOptions>(url + '?' + query, operation.transport)).then(answer => {
            if (operation.belongs()) setVisit(answer);
        }).catch(cause => {
            if (operation.belongs()) setError(relayServerFailure(cause, 'Diagnoses for this encounter could not be loaded.'));
        }).finally(() => operation.retire());
        return () => operation.retire();
    }, [selectedEncounterId, get, scope, url, visitRead]);

    const edit = (change: Partial<ClaimFields>) => {
        setFields(current => ({ ...current, ...change }));
        setSaved(false);
        setDraftChanged(true);
        setReview(undefined);
    };
    const save = async (clear = false) => {
        if (busy || !data?.invoiceVersion || !line || !editable || (!clear && !currentSelections)) return;
        const procedure = claimProcedure(procedureSystem, procedureCode);
        if (!clear && procedureCode.trim() && !procedure) {
            setError('Enter a valid CPT or HCPCS procedure code.');
            return;
        }
        const next = clear ? {} : { ...fields, procedure, modifiers: modifiers.split(/[,\s]+/).filter(Boolean).map(code => code.toUpperCase()) };
        const target = line.lineId ? { lineId: line.lineId } : { legacySequence: line.legacySequence };
        const clinicalBasis = !clear && currentVisit && selectedVisit && {
            encounterId: currentVisit.encounter.id,
            encounterVersion: currentVisit.encounter.version,
            appointmentId: selectedVisit.id,
            appointmentVersion: selectedVisit.version,
            diagnoses: selectedDiagnoses,
        };
        const operation = scope.start();
        setBusy(true);
        setError(undefined);
        try {
            const updated = await operation.step(() => put<ChargeList>(url,
                { invoiceVersion: data.invoiceVersion, ...target, fields: next, ...(clinicalBasis && { clinicalBasis }) },
                operation.transport), true);
            if (!operation.belongs()) return;
            setData({ ...updated, encounters: data.encounters });
            selectLine(updated.lines.find(item => line.lineId ? item.lineId === line.lineId : item.sequence === line.legacySequence));
            setReview(undefined);
            setSelectedLines([]);
            setPrimary('');
            setSaved(true);
            onRefreshInvoice();
        } catch (cause) {
            if (operation.belongs()) setError(relayServerFailure(cause, 'Claim details could not be saved.'));
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    const checkRenderingNpi = Boolean(productClaim?.canSubmit && !testClaim);
    const readReview = useCallback((invoiceVersion: string, lines: string[], primaryConditionId: string, transport: SaveTransport) => {
        const query = new URLSearchParams({ invoiceVersion, lines: lines.join(','), primaryConditionId });
        if (checkRenderingNpi) query.set('checkRenderingNpi', 'true');
        return get<ClaimReview>(url + '?' + query, { ...transport, organizationId: practiceId, cache: 'no-store' });
    }, [checkRenderingNpi, get, practiceId, url]);

    const preview = async () => {
        if (!data?.invoiceVersion || draftChanged || busy) return;
        const operation = scope.start();
        setBusy(true);
        setError(undefined);
        setReview(undefined);
        const orderedLines = testClaim?.lineIds.length === selectedLines.length && testClaim.lineIds.every(id => selectedLines.includes(id))
            ? testClaim.lineIds : selectedLines;
        try {
            const result = await operation.step(() => readReview(data.invoiceVersion!, orderedLines, primary, operation.transport));
            if (operation.belongs()) setReview(result);
        } catch (cause) {
            if (operation.belongs()) setError(relayServerFailure(cause, 'Claim review could not be completed.'));
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    const matchesFixture = Boolean(testClaim && review?.mode === 'test' && review.invoiceId === invoiceId
        && review.invoiceVersion && review.invoiceVersion === data?.invoiceVersion && review.invoiceVersion === invoice.meta?.versionId
        && review.primary.id === testClaim.primaryConditionId && review.lines.length === testClaim.lineIds.length
        && review.lines.every((item, index) => item.lineId === testClaim.lineIds[index] && item.fields.appointmentId === testClaim.visitId));
    const amounts = useMemo(() => review ? reviewedAmounts(invoice, review) : undefined, [invoice, review]);
    const canPrepare = canSubmitTestClaim && data?.status === 'issued' && matchesFixture && Boolean(amounts) && !busy && !draftChanged;
    const sendReview = useMemo<ClaimSendReview | undefined>(() => {
        if (!canPrepare || !review?.invoiceVersion) return undefined;
        const version = review.invoiceVersion;
        const lines = review.lines.map(line => line.lineId);
        return { verify: async (transport) => JSON.stringify(await readReview(version, lines, review.primary.id, transport)) === JSON.stringify(review) };
    }, [canPrepare, readReview, review]);
    const productReview = useMemo<ProductClaimReview | undefined>(() => {
        const version = review?.invoiceVersion;
        const first = review?.lines[0]?.fields;
        const visitId = first?.appointmentId;
        const encounterId = first?.encounterId;
        if (!productClaim?.canSubmit || data?.status !== 'issued' || invoice.status !== 'issued' || busy || draftChanged
            || !review || !version || !FHIR_ID.test(version) || version !== data.invoiceVersion
            || !amounts || amounts.total <= 0 || amounts.total !== invoiceTotalCents(invoice)
            || !visitId || !encounterId || !FHIR_ID.test(visitId) || !FHIR_ID.test(encounterId)
            || !FHIR_ID.test(review.primary.id) || review.lines.length > 50
            || review.lines.some(line => !FHIR_ID.test(line.lineId)
                || line.fields.appointmentId !== visitId || line.fields.encounterId !== encounterId)) return;
        const lineIds = review.lines.map(line => line.lineId);
        const primaryConditionId = review.primary.id;
        return { invoiceVersion: version, visitId, primaryConditionId, lineIds, renderingNpiIssue: review.renderingNpiIssue,
            verify: async transport => JSON.stringify(await readReview(version, lineIds, primaryConditionId, transport)) === JSON.stringify(review) };
    }, [amounts, busy, data?.invoiceVersion, data?.status, draftChanged, invoice, productClaim?.canSubmit, readReview, review]);

    const currentVisit = visit?.encounter.id === selectedEncounterId ? visit : undefined;
    const missingDiagnosisCode = currentVisit?.diagnoses.length === 0;
    const firstServiceDay = localServiceDay(currentVisit?.encounter.start, fields.serviceTimeZone);
    const lastServiceDay = localServiceDay(currentVisit?.encounter.end, fields.serviceTimeZone);
    const line = selectedCharge ? data?.lines.find(item => editKey(item) === selectedCharge) : undefined;
    const editable = data?.canEdit ?? data?.status === 'draft';
    const chosenDiagnoses = fields.diagnosisIds ?? [];
    const visitChoices = labelledChoices(currentVisit?.appointments, 'Appointment date not recorded');
    const selectedVisit = visitChoices.find(item => item.id === fields.appointmentId && !item.ambiguous);
    const selectedDiagnoses = chosenDiagnoses.flatMap(id => currentVisit?.diagnoses.find(item => item.id === id) ?? []);
    const currentSelections = (!encounterId || Boolean(selectedEncounterId)) && (!fields.appointmentId || Boolean(selectedVisit))
        && selectedDiagnoses.length === chosenDiagnoses.length;
    const primaryChoices = new Map(data?.lines.filter(item => item.lineId && selectedLines.includes(item.lineId))
        .flatMap(item => item.diagnoses.map(diagnosis => [diagnosis.id, diagnosis] as const)) ?? []);
    const readyCharge = data?.lines.some(item => item.lineId && !item.missing.length);
    let reviewHint: string | undefined;
    if (editable && !busy) {
        if (draftChanged) reviewHint = 'Press Save claim details before reviewing.';
        else if (readyCharge && !selectedLines.length) reviewHint = 'Select at least one charge to review.';
        else if (selectedLines.length && !primary) reviewHint = 'Choose the primary diagnosis for the claim.';
    }
    const setText = (key: 'placeOfService' | 'serviceTimeZone' | 'serviceDateFrom' | 'serviceDateTo' | 'billableUnits', value: string) =>
        edit({ [key]: value.trim() || undefined, confirmed: false, dateRangeConfirmed: false });

    return (
        <Dialog open onOpenChange={open => { if (!open && !draftChanged) onClose(); }}>
            <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Insurance claim charges</DialogTitle>
                    <DialogDescription>{testClaim ? 'Test mode. Prepare charge details and review the selected lines.'
                        : 'Prepare charge details and review the selected lines.'}</DialogDescription>
                </DialogHeader>
                {error && <div role="alert" className="ak-notice ak-notice--error">{error}</div>}
                {saved && <p role="status">Claim details saved.</p>}
                {!data && busy && <p role="status">Loading charge details…</p>}
                {missingDiagnosisCode && (
                    <p className="ak-notice" id={`${helpId}-diagnosis`} role="status">
                        This visit has no diagnosis code for insurance. Ask the clinician to add an ICD-10-CM code to the visit record before reviewing the claim.
                        {draftChanged && ' Press Save claim details or Discard unsaved changes first.'}
                        {' '}Then press Reload charges.
                    </p>
                )}
                <button type="button" className="btn btn-blue-ghost justify-self-start" disabled={busy || draftChanged}
                    onClick={() => { void load(selectedCharge); onRefreshInvoice(); }}>Reload charges</button>

                {data && !line && <p>These charges could not be identified. Ask a billing manager to review the invoice.</p>}
                {line && (
                    <fieldset disabled={busy || !editable} className="min-w-0 space-y-4">
                        <label className="block space-y-1">
                            <span className="ak-label">Charge to edit</span>
                            <select className="ak-input w-full" value={selectedCharge} disabled={draftChanged}
                                aria-describedby={draftChanged ? 'claim-charge-unsaved' : undefined}
                                onChange={event => {
                                    if (!draftChanged) selectLine(data?.lines.find(item => editKey(item) === event.target.value));
                                }}>
                                {data?.lines.filter(item => editKey(item)).map(item => (
                                    <option key={editKey(item)} value={editKey(item)}>{item.sequence}. {item.description}</option>
                                ))}
                            </select>
                        </label>
                        <ClaimProcedureInput system={procedureSystem} code={procedureCode}
                            onSystem={value => { setProcedureSystem(value); edit({ confirmed: false, dateRangeConfirmed: false }); }}
                            onCode={value => { setProcedureCode(value); edit({ confirmed: false, dateRangeConfirmed: false }); }} />
                        <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                                <label className="block space-y-1" htmlFor={`${helpId}-modifiers-input`}>
                                    <span className="ak-label">Procedure modifiers</span>
                                    <Input id={`${helpId}-modifiers-input`} value={modifiers} placeholder="25, 59"
                                        aria-describedby={`${helpId}-modifiers`} onChange={event => {
                                        setModifiers(event.target.value);
                                        edit({ confirmed: false });
                                    }} />
                                </label>
                                <p className="ak-field-help" id={`${helpId}-modifiers`}>
                                    Modifiers add details about the procedure you entered. List them in claim order, separated by commas.
                                </p>
                            </div>
                            <div className="space-y-1">
                                <label className="block space-y-1" htmlFor={`${helpId}-place-input`}>
                                    <span className="ak-label">Place-of-service code</span>
                                    <Input id={`${helpId}-place-input`} value={fields.placeOfService ?? ''} inputMode="numeric" maxLength={2}
                                        aria-describedby={`${helpId}-place`} onChange={event => setText('placeOfService', event.target.value)} />
                                </label>
                                <p className="ak-field-help" id={`${helpId}-place`}>Enter the code for where the visit happened. For example, 11 means an office.</p>
                                <a className="text-sm underline" href="https://www.cms.gov/medicare/coding-billing/place-of-service-codes/code-sets"
                                    target="_blank" rel="noopener noreferrer">Look up place-of-service codes</a>
                            </div>
                        </div>
                        <label className="block space-y-1">
                            <span className="ak-label">Completed visit record</span>
                            <select className="ak-input w-full" value={encounterId ?? ''} aria-describedby={`${helpId}-visit-record`} onChange={event => {
                                const next = encounterChoices.find(item => item.id === event.target.value);
                                if (next?.ambiguous) return;
                                edit({ encounterId: next?.id,
                                    appointmentId: undefined,
                                    diagnosisIds: [], serviceDateFrom: undefined, serviceDateTo: undefined, confirmed: false, dateRangeConfirmed: false });
                            }}>
                                <option value="">Choose a completed visit record</option>
                                {encounterId && !encounterChoices.some(item => item.id === encounterId)
                                    && <option value={encounterId} disabled>We could not find the saved visit record</option>}
                                {encounterChoices.map(item => (
                                    <option key={item.id} value={item.id} disabled={item.ambiguous}>{item.label}</option>
                                ))}
                            </select>
                        </label>
                        <p className="ak-field-help" id={`${helpId}-visit-record`}>These times come from the clinical visit record.</p>
                        {encounterChoices.some(item => item.ambiguous)
                            && <p>Some visit records have matching or missing dates. Check the patient record before choosing.</p>}
                        {currentVisit && (
                            <div className="space-y-2">
                                <label className="block space-y-1">
                                    <span className="ak-label">Booked appointment</span>
                                    <select className="ak-input w-full" value={fields.appointmentId ?? ''} aria-describedby={`${helpId}-appointment`} onChange={event =>
                                        edit({ appointmentId: event.target.value || undefined, confirmed: false })}>
                                        <option value="">Choose the booked appointment</option>
                                        {fields.appointmentId && !visitChoices.some(item => item.id === fields.appointmentId)
                                            && <option value={fields.appointmentId} disabled>We could not find the saved appointment</option>}
                                        {visitChoices.map(item => (
                                            <option key={item.id} value={item.id} disabled={item.ambiguous}>{item.label}</option>
                                        ))}
                                    </select>
                                </label>
                                <p className="ak-field-help" id={`${helpId}-appointment`}>These times come from the appointment schedule.</p>
                                {Boolean(currentVisit.unavailableAppointments) && <p>We could not find some linked appointments.</p>}
                                {visitChoices.some(item => item.ambiguous) && <p>Some appointments have matching or missing dates. Check the visit record before choosing.</p>}
                                <label className="block space-y-1">
                                    <span className="ak-label">Add diagnosis code (ICD-10-CM)</span>
                                    <select className="ak-input w-full" value="" disabled={missingDiagnosisCode || !selectedVisit || chosenDiagnoses.length >= 4}
                                        aria-describedby={`${helpId}-diagnosis`}
                                        onChange={event => edit({ diagnosisIds: [...chosenDiagnoses, event.target.value], confirmed: false })}>
                                        <option value="">{currentVisit.diagnoses.length ? 'Choose a diagnosis code' : 'No diagnosis codes available'}</option>
                                        {currentVisit.diagnoses.filter(item => !chosenDiagnoses.includes(item.id)).map(item =>
                                            <option key={item.id} value={item.id}>{item.code}</option>)}
                                    </select>
                                </label>
                                {!missingDiagnosisCode && (
                                    <p className="ak-field-help" id={`${helpId}-diagnosis`}>Add diagnoses in the order they should appear on the claim.</p>
                                )}
                                <ol className="list-decimal space-y-1 pl-6">
                                    {chosenDiagnoses.map(id => {
                                        const diagnosis = currentVisit.diagnoses.find(item => item.id === id);
                                        return <li key={id}>{diagnosis?.code ?? 'Unavailable diagnosis'}
                                            <button type="button" className="btn btn-blue-ghost ml-2"
                                                aria-label={'Remove diagnosis ' + (diagnosis?.code ?? 'unavailable')}
                                                onClick={() => edit({ diagnosisIds: chosenDiagnoses.filter(value => value !== id), confirmed: false })}>Remove</button>
                                        </li>;
                                    })}
                                </ol>
                            </div>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2">
                            <label className="space-y-1" htmlFor={`${helpId}-time-zone`}>
                                <span className="ak-label">Service time zone</span>
                                <Input id={`${helpId}-time-zone`} value={fields.serviceTimeZone ?? ''} placeholder="America/Chicago"
                                    onChange={event => setText('serviceTimeZone', event.target.value)} />
                            </label>
                            <label className="space-y-1" htmlFor={`${helpId}-units`}>
                                <span className="ak-label">Units to bill</span>
                                <Input id={`${helpId}-units`} value={fields.billableUnits ?? ''} inputMode="decimal"
                                    onChange={event => setText('billableUnits', event.target.value)} />
                            </label>
                            <label className="space-y-1" htmlFor={`${helpId}-date-from`}>
                                <span className="ak-label">Service date from</span>
                                <Input id={`${helpId}-date-from`} type="date" value={fields.serviceDateFrom ?? ''}
                                    onChange={event => setText('serviceDateFrom', event.target.value)} />
                            </label>
                            <label className="space-y-1" htmlFor={`${helpId}-date-to`}>
                                <span className="ak-label">Service date to</span>
                                <Input id={`${helpId}-date-to`} type="date" value={fields.serviceDateTo ?? ''}
                                    onChange={event => setText('serviceDateTo', event.target.value)} />
                            </label>
                        </div>
                        {firstServiceDay && lastServiceDay && (firstServiceDay === lastServiceDay ? (
                            <button type="button" className="btn btn-blue-ghost" onClick={() => edit({
                                serviceDateFrom: firstServiceDay, serviceDateTo: lastServiceDay, confirmed: false, dateRangeConfirmed: false,
                            })}>Use encounter service date {firstServiceDay}</button>
                        ) : <p>Encounter spans {firstServiceDay} to {lastServiceDay} locally. Review the allowed service day or date range.</p>)}
                        {fields.serviceDateFrom && fields.serviceDateTo && fields.serviceDateFrom !== fields.serviceDateTo && (
                            <label className="flex items-start gap-2">
                                <input type="checkbox" checked={fields.dateRangeConfirmed ?? false}
                                    onChange={event => edit({ dateRangeConfirmed: event.target.checked, confirmed: false })} />
                                I verified this payer and procedure allow the date range.
                            </label>
                        )}
                        <label className="flex items-start gap-2">
                            <input type="checkbox" checked={fields.confirmed ?? false}
                                onChange={event => edit({ confirmed: event.target.checked })} />
                            I confirmed the actual service dates, time zone, place of service, and units for this procedure and payer.
                        </label>
                        {editable && (
                            <div className="space-y-2">
                                {draftChanged && <p id="claim-charge-unsaved">Save or discard your changes to switch charges, reload, or close.</p>}
                                <div className="flex flex-wrap gap-2">
                                    <button type="button" className="btn btn-green" disabled={!currentSelections}
                                        onClick={() => void save()}>Save claim details</button>
                                    {draftChanged ? (
                                        <button type="button" className="btn btn-blue-ghost" onClick={() => {
                                            selectLine(line);
                                            setError(undefined);
                                        }}>Discard unsaved changes</button>
                                    ) : line.lineId && (
                                        <button type="button" className="btn btn-blue-ghost" onClick={() => void save(true)}>Clear claim details</button>
                                    )}
                                </div>
                            </div>
                        )}
                    </fieldset>
                )}

                {data?.lines.some(item => item.lineId) && (
                    <fieldset disabled={busy || !editable} className="space-y-3 border-t pt-4">
                        <legend className="ak-label">Review charges</legend>
                        {data.lines.filter(item => item.lineId).map(item => {
                            const missingId = `${helpId}-charge-${item.lineId}`;
                            const steps = [...new Set(item.missing.map(field =>
                                claimReviewSteps.get(field) ?? 'Check the saved claim details for this charge.'))];
                            return <div className="space-y-1" key={item.lineId}>
                                <label className="flex items-start gap-2">
                                    <input type="checkbox" disabled={steps.length > 0}
                                        aria-describedby={steps.length ? missingId : undefined}
                                        checked={selectedLines.includes(item.lineId!)}
                                        onChange={event => {
                                            setSelectedLines(current => event.target.checked ? [...current, item.lineId!] : current.filter(id => id !== item.lineId));
                                            setPrimary('');
                                            setReview(undefined);
                                        }} />
                                    <span>{item.sequence}. {item.description}</span>
                                </label>
                                {steps.length > 0 && <div id={missingId} className="space-y-1 pl-6 text-sm">
                                    <p>To review this charge, complete these steps and press Save claim details.</p>
                                    <ul className="list-disc pl-5">{steps.map(step => <li key={step}>{step}</li>)}</ul>
                                </div>}
                            </div>;
                        })}
                        <label className="block space-y-1">
                            <span className="ak-label">Primary claim diagnosis</span>
                            <select className="ak-input w-full" value={primary} disabled={!primaryChoices.size}
                                onChange={event => { setPrimary(event.target.value); setReview(undefined); }}>
                                <option value="">Choose the primary diagnosis</option>
                                {[...primaryChoices.values()].map(diagnosis => <option key={diagnosis.id} value={diagnosis.id}>{diagnosis.code}</option>)}
                            </select>
                        </label>
                        {reviewHint && <p id={`${helpId}-review`}>{reviewHint}</p>}
                        <button type="button" className="btn btn-blue-ghost" disabled={!primary || !selectedLines.length || draftChanged}
                            aria-describedby={reviewHint ? `${helpId}-review` : undefined}
                            onClick={() => void preview()}>{testClaim ? 'Review test claim' : 'Review claim charges'}</button>
                        {review && <div role="status" className="space-y-2">
                            <p>{testClaim ? 'Test claim reviewed.' : 'Charges reviewed.'} Primary diagnosis {review.primary.code}.</p>
                            {review.renderingNpiIssue?.kind === 'missing' && <p>
                                {review.renderingNpiIssue.name || 'The clinician who provided care'} needs a valid NPI.
                                {' '}Open their NPI tab in Staff to add or correct it. Then review the charges again.
                            </p>}
                            {review.renderingNpiIssue?.kind === 'unconfirmed' && <p>
                                We couldn’t check the NPI for the clinician on this visit. Confirm the clinician, then review the charges again.
                            </p>}
                            {matchesFixture && <dl className="ak-facts">
                                <div className="ak-facts__item"><dt>Test payer</dt><dd>{testClaimPayer.name}</dd></div>
                                <div className="ak-facts__item"><dt>Payer ID</dt><dd>{testClaimPayer.id}</dd></div>
                            </dl>}
                            <ul className="list-disc pl-6">{review.lines.map(item => {
                                const charge = amounts?.byLine.get(item.lineId);
                                return <li key={item.lineId}>
                                    Charge {item.sequence}{charge !== undefined && (' · ' + formatMoney(charge))}.
                                    {item.fields.procedure && ` Procedure code (${item.fields.procedure.system === CPT_SYSTEM ? 'CPT' : 'HCPCS Level II'}) ${item.fields.procedure.code}.`}
                                    {' '}{item.fields.serviceDateFrom} to {item.fields.serviceDateTo}. {item.fields.billableUnits} units.
                                </li>;
                            })}</ul>
                            {amounts ? <p><strong>Selected charge total</strong> {formatMoney(amounts.total)}</p>
                                : <p>We could not check the charge amounts. Reload the invoice before sending.</p>}
                            {productClaim?.canSubmit && data.status === 'issued' && amounts && !productReview
                                && <p>To send, review charges from one visit that match the invoice total.</p>}
                        </div>}
                    </fieldset>
                )}
                {testClaim && (
                    <>
                        {review && canSubmitTestClaim && !matchesFixture && <p>Only the sample test visit can be sent. Check its charges and primary diagnosis.</p>}
                        <StediTestClaimStatus owner={`${practiceId}/${invoiceId}/${testClaim.visitId}`} visitId={testClaim.visitId}
                            canSubmit={canSubmitTestClaim} review={sendReview} onReviewExpired={() => setReview(undefined)} />
                    </>
                )}
                {!testClaim && productClaim && (invoice.status === 'issued' || invoice.status === 'balanced') && (
                    <ProductInvoiceClaim organizationId={practiceId} invoiceId={invoiceId} patientId={productClaim.patientId}
                        canSubmit={productClaim.canSubmit} review={productReview} onReviewExpired={() => setReview(undefined)} />
                )}
            </DialogContent>
        </Dialog>
    );
}
