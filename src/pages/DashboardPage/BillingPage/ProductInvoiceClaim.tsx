import { useRef, useState, type FormEvent } from 'react';
import type { Coverage } from 'fhir/r4';
import { v4 as uuidv4 } from 'uuid';
import { environment } from '../../../environments/environment';
import { readBillingPatientCoverages } from '../../../services/billingPatientCoverage';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { isArchived } from '../../../utils/archivedResource';
import { isNoPayerCoverage } from '../../../utils/coverageKind';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { isSearchTruncated } from '../../../utils/fetchAllPagesAsBundle';
import { useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { isStediPayerId, STEDI_PAYER_ID_SYSTEM } from '../../../utils/stediPayerId';
import { FHIR_ID } from '../../../utils/stediTestFixture';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
import type { ClaimSendReview } from './StediTestClaimStatus';
import { insuranceClearinghousePath } from './useInsuranceClearinghouseAccess';

export const productInvoiceClaimPath = '/invoice-stedi-claim';

export type RenderingNpiIssue = { kind: 'missing'; name?: string } | { kind: 'unconfirmed' };

export type ProductClaimReview = ClaimSendReview & {
    invoiceVersion: string;
    visitId: string;
    primaryConditionId: string;
    lineIds: string[];
    renderingNpiIssue?: RenderingNpiIssue;
};

const fields = [
    { name: 'insuranceType', label: 'Insurance type', options: [
        ['MEDICARE', 'Medicare'], ['MEDICAID', 'Medicaid'], ['TRICARE', 'TRICARE'], ['CHAMPVA', 'CHAMPVA'],
        ['FECA_BLK_LUNG', 'Federal workers’ compensation or Black Lung'], ['OTHER', 'Other'],
    ] },
    { name: 'taxIdType', label: 'Practice tax ID type', options: [
        ['ein', 'Employer identification number'], ['ssn', 'Social Security number'],
    ] },
    { name: 'insuredAuthorizesAssignment', label: 'Insured person authorizes assignment of benefits', options: [
        ['YES', 'Yes'], ['NO', 'No'], ['NOT_APPLICABLE', 'Not applicable'],
    ] },
    { name: 'patientReleasesMedicalInfo', label: 'Patient authorizes release of medical information', options: [
        ['YES', 'Yes'], ['INFORMED_CONSENT', 'Informed consent'],
    ] },
    { name: 'providerAcceptsAssignment', label: 'Provider accepts assignment', options: [
        ['ASSIGNED', 'Assigned'], ['NOT_ASSIGNED', 'Not assigned'], ['CLINICAL_LAB_ONLY', 'Clinical lab only'],
    ] },
    { name: 'providerSignature', label: 'Provider signature', options: [
        ['ON_FILE', 'On file'], ['NOT_ON_FILE', 'Not on file'],
    ] },
] as const;
type Answers = Partial<Record<typeof fields[number]['name'], string>>;
type Mode = 'test' | 'live';
type Choice = { id: string; version: string; label: string };
type Prepared = { review: ProductClaimReview; coverages: Choice[] };
type Action = 'status' | 'prepare' | 'send' | 'close';

const stateLabels = {
    submitted: 'Sent to the clearinghouse',
    rejected: 'The clearinghouse rejected the claim',
    'not-sent': 'Claim was not sent',
    unconfirmed: 'We are not sure it was sent. Check claim status.',
};
const outcomeLabels = {
    received: 'Payer received the claim', accepted: 'Payer accepted the claim', rejected: 'Payer rejected the claim',
    paid: 'Payer paid the claim', adjudicated: 'Payer processed the claim', denied: 'Payer denied the claim',
    'needs-review': 'Claim needs review',
};
type Claim = { mode: Mode; operationId: string; state: keyof typeof stateLabels; status?: keyof typeof outcomeLabels };
type Pending = { operationId: string; signature: string; retry?: boolean };
const pendingSends = new Map<string, Pending>();
onViewerChange(() => pendingSends.clear());
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function readClaim(answer: { claim?: Claim | null }, mode: Mode): Claim | null {
    const claim = answer?.claim;
    if (claim === null) return null;
    if (claim?.mode !== mode || !uuid.test(claim.operationId)
        || !Object.prototype.hasOwnProperty.call(stateLabels, claim.state)
        || (claim.status !== undefined && !Object.prototype.hasOwnProperty.call(outcomeLabels, claim.status))) {
        throw new Error('Unreadable claim status');
    }
    return claim;
}

function coverageChoice(coverage: Coverage, patientId: string, mode: Mode): Choice[] {
    const id = coverage.id;
    const version = coverage.meta?.versionId;
    const payer = coverage.payor?.[0];
    const name = payer?.display?.trim();
    const member = coverage.subscriberId?.trim();
    if (coverage.resourceType !== 'Coverage' || !id || !version || !FHIR_ID.test(id) || !FHIR_ID.test(version)
        || coverage.beneficiary?.reference !== `Patient/${patientId}` || coverage.status !== 'active'
        || (coverage.order !== undefined && coverage.order !== 1) || !coverage.subscriber?.reference
        || !name || name.length > 60 || !member || member.length > 80
        || isArchived(coverage) || isNoPayerCoverage(coverage)) return [];
    const stediPayer = payer?.identifier?.value;
    const canUseStediPayer = payer?.identifier?.system === STEDI_PAYER_ID_SYSTEM
        && coverage.payor.filter(payor => payor.identifier?.system === STEDI_PAYER_ID_SYSTEM).length === 1
        && stediPayer && isStediPayerId(stediPayer) && (mode !== 'live' || stediPayer !== 'STEDI');
    return canUseStediPayer ? [{ id, version, label: `${name} · Payer ID ${stediPayer} · Member ending ${member.slice(-4)}` }] : [];
}

const mayStart = (claim: Claim | null | undefined) => claim == null || (claim.state === 'not-sent' && !claim.status);
const unknownSend = 'We are not sure the claim was sent. Check claim status before trying again.';

export function ProductInvoiceClaim({ organizationId, invoiceId, patientId, canSubmit, review, onReviewExpired }: {
    organizationId: string;
    invoiceId: string;
    patientId: string;
    canSubmit: boolean;
    review?: ProductClaimReview;
    onReviewExpired: () => void;
}) {
    const { get, post } = useHttpService();
    const mode: Mode = environment.production ? 'live' : 'test';
    const owner = `${viewerEpoch()}|${organizationId}|${invoiceId}|${patientId}|${mode}`;
    const endpoint = environment.fhirBaseApi + productInvoiceClaimPath + '/' + encodeURIComponent(invoiceId);
    const [claim, setClaim] = useState<Claim | null>();
    const [prepared, setPrepared] = useState<Prepared>();
    const [busy, setBusy] = useState<Action>();
    const [notice, setNotice] = useState<string>();
    const [coverageId, setCoverageId] = useState('');
    const [answers, setAnswers] = useState<Answers>({});
    const [confirmed, setConfirmed] = useState(false);
    const running = useRef<SaveOperation>();
    const currentReview = useRef(review);
    currentReview.current = review;
    const scope = useSaveScope(owner, () => {
        setClaim(undefined);
        setPrepared(undefined);
        setBusy(undefined);
        setNotice(undefined);
        setCoverageId('');
        setAnswers({});
        setConfirmed(false);
    });
    const pending = pendingSends.get(owner);
    const canClose = canSubmit && pending?.retry === true;
    const ready = canSubmit && Boolean(review) && mayStart(claim) && (!pending || pending.retry);
    const current = prepared?.review === review && ready ? prepared : undefined;
    const coverage = current?.coverages.find(choice => choice.id === coverageId);
    const complete = fields.every(field => field.options.some(([value]) => value === answers[field.name]));

    const run = async (action: Action) => {
        if (running.current?.belongs() || (action === 'prepare' && !ready)
            || (action === 'close' && !canClose)
            || (action === 'send' && (!current || !coverage || !complete || !confirmed))) return;
        const operation = scope.start();
        running.current = operation;
        setBusy(action);
        setNotice(undefined);
        const transport = { ...operation.transport, organizationId, cache: 'no-store' as const };
        const status = async () => readClaim(await operation.step(() => get<{ claim?: Claim | null }>(endpoint, transport)), mode);
        try {
            if (action === 'status') {
                const result = await status();
                if (pending && (!result || (result.state === 'not-sent' && result.operationId !== pending.operationId))) {
                    pendingSends.set(owner, { ...pending, retry: true });
                    setNotice('No send is confirmed. Retry with the same details, or close the earlier attempt to review updated details.');
                } else if (pending && result?.state === 'unconfirmed') {
                    pendingSends.set(owner, { ...pending, retry: false });
                } else {
                    pendingSends.delete(owner);
                }
                setClaim(result);
                setConfirmed(false);
                return;
            }
            if (action === 'close' && pending) {
                const query = new URLSearchParams({ action: 'close-unsent', mode });
                const result = await operation.step(() => post<{ closed?: boolean }>(`${endpoint}?${query}`, {
                    operationId: pending.operationId,
                }, transport), true);
                if (result?.closed !== true) {
                    setNotice('We could not confirm closure. Check claim status and try again.');
                    return;
                }
                pendingSends.delete(owner);
                setPrepared(undefined);
                setConfirmed(false);
                setNotice('Earlier attempt closed. Prepare the claim again with the current details.');
                return;
            }
            if (action === 'prepare' && review) {
                setPrepared(undefined);
                setConfirmed(false);
                const result = await status();
                setClaim(result);
                if (!mayStart(result) || currentReview.current !== review) return;
                const { clearinghouse } = await operation.step(() => get<{ clearinghouse?: unknown }>(
                    environment.fhirBaseApi + insuranceClearinghousePath, transport,
                ));
                if (clearinghouse !== 'stedi' && clearinghouse !== 'claim-md') {
                    setNotice('Ask a practice admin to choose a clearinghouse for insurance billing.');
                    return;
                }
                if (clearinghouse === 'claim-md') {
                    setNotice('Submit this claim in Claim.MD. This form cannot send the required authorization and insurance details.');
                    return;
                }
                if (review.renderingNpiIssue) {
                    setNotice('Check the NPI for the clinician who provided care. Review the charges again before sending.');
                    return;
                }
                const bundle = await operation.step(() => readBillingPatientCoverages(get, organizationId, patientId, operation.transport));
                if (currentReview.current !== review) return;
                if (isSearchTruncated(bundle)) throw new Error('Incomplete coverage list');
                const coverages = (bundle.entry ?? []).flatMap(({ resource }) =>
                    resource ? coverageChoice(resource, patientId, mode) : []);
                setCoverageId('');
                setAnswers({});
                setPrepared({ review, coverages });
                return;
            }
            if (!current || !coverage) return;
            const reviewed = current.review;
            const query = new URLSearchParams({ clearinghouse: 'stedi', mode });
            const body = {
                ...Object.fromEntries(fields.map(({ name }) => [name, answers[name]])),
                invoiceVersion: reviewed.invoiceVersion, visitId: reviewed.visitId,
                primaryConditionId: reviewed.primaryConditionId, lineIds: reviewed.lineIds,
                coverageId: coverage.id, coverageVersion: coverage.version,
            };
            const signature = JSON.stringify([String(query), body]);
            if (pending && pending.signature !== signature) {
                setNotice('The reviewed details changed. Close the earlier attempt before sending with these details.');
                return;
            }
            if (!await operation.step(() => reviewed.verify(operation.transport)) || currentReview.current !== reviewed) {
                setNotice('The reviewed charges changed. Review them again before sending.');
                onReviewExpired();
                return;
            }
            const operationId = pending?.operationId ?? uuidv4();
            const result = readClaim(await operation.step(() => post<{ claim?: Claim | null }>(`${endpoint}?${query}`, {
                ...body, operationId,
            }, {
                ...transport,
                admit: phase => {
                    transport.admit();
                    if (phase !== 'answer' && currentReview.current !== reviewed) throw new Error('Claim review changed');
                },
                onSend: () => pendingSends.set(owner, { operationId, signature }),
            }), true), mode);
            if (!result) throw new Error('Unreadable claim result');
            if (result.state !== 'unconfirmed') pendingSends.delete(owner);
            setClaim(result);
            setPrepared(undefined);
            setConfirmed(false);
            if (result.operationId !== operationId) setNotice('A claim is already on file for this invoice.');
        } catch (error) {
            if (!operation.belongs()) return;
            if (action === 'send') {
                setConfirmed(false);
                const refused = error instanceof HttpError && [400, 401, 402, 403, 404, 405, 409, 422].includes(error.status);
                if (refused) {
                    if (pending) pendingSends.set(owner, { ...pending, retry: false });
                    else pendingSends.delete(owner);
                    setPrepared(undefined);
                    if (error.status === 409) onReviewExpired();
                }
                setNotice(pendingSends.has(owner) ? unknownSend
                    : relayServerFailure(error, 'We could not send the claim. Check the details before trying again.'));
            } else {
                setNotice(relayServerFailure(error, action === 'status'
                    ? 'We could not check claim status. Try again.'
                    : action === 'close' ? 'We could not confirm closure. Check claim status and try again.'
                        : 'We could not load the claim details. Try again.'));
            }
        } finally {
            if (operation.belongs()) setBusy(undefined);
            operation.retire();
        }
    };
    const submit = (event: FormEvent) => {
        event.preventDefault();
        void run('send');
    };

    return (
        <section aria-label="Insurance claim status" className="space-y-3 border-t pt-4">
            <h3 className="ak-section-title">Insurance claim status</h3>
            {mode === 'test' && <p>Test mode. Claims go to the clearinghouse’s test system.</p>}
            {claim && <p role="status">{claim.status ? outcomeLabels[claim.status] : stateLabels[claim.state]}</p>}
            {claim === null && !pending && <p role="status">No claim on file.</p>}
            {(notice || (pending && !pending.retry && !busy && !claim)) && <p role="alert">{notice ?? unknownSend}</p>}
            <div className="flex flex-wrap gap-2">
                <button type="button" className="btn btn-blue-ghost" disabled={Boolean(busy)} onClick={() => void run('status')}>
                    {busy === 'status' ? 'Checking status…' : 'Check claim status'}
                </button>
                {canClose && <button type="button" className="btn btn-blue-ghost" disabled={Boolean(busy)} onClick={() => void run('close')}>
                    {busy === 'close' ? 'Closing earlier attempt…' : 'Close earlier attempt'}
                </button>}
                {ready && !current && <button type="button" className="btn btn-blue" disabled={Boolean(busy)}
                    onClick={() => void run('prepare')}>{busy === 'prepare' ? 'Loading claim details…' : 'Prepare to send'}</button>}
            </div>
            {current && (
                <form onSubmit={submit} className="space-y-3">
                    <p><strong>Clearinghouse</strong> <span>Stedi</span></p>
                    {!current.coverages.length ? <p>Save active primary coverage with a payer ID for this clearinghouse before sending.</p> : (
                        <fieldset disabled={Boolean(busy)} className="space-y-3">
                            <label className="block space-y-1">
                                <span className="ak-label">Primary coverage</span>
                                <select className="ak-input w-full" required value={coverageId}
                                    onChange={event => { setCoverageId(event.target.value); setConfirmed(false); }}>
                                    <option value="">Choose coverage</option>
                                    {current.coverages.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
                                </select>
                            </label>
                            <div className="grid gap-3 sm:grid-cols-2">
                                {fields.map(field => (
                                    <label className="block space-y-1" key={field.name}>
                                        <span className="ak-label">{field.label}</span>
                                        <select className="ak-input w-full" required value={answers[field.name] ?? ''}
                                            onChange={event => {
                                                const value = event.target.value;
                                                setAnswers(previous => ({ ...previous, [field.name]: value }));
                                                setConfirmed(false);
                                            }}>
                                            <option value="">Choose an answer</option>
                                            {field.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                                        </select>
                                    </label>
                                ))}
                            </div>
                            <label className="flex items-start gap-2">
                                <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
                                I checked the coverage, charges, and authorization answers.
                            </label>
                            <button type="submit" className="btn btn-green" disabled={!coverage || !complete || !confirmed}>
                                {busy === 'send' ? 'Sending claim…' : 'Send to insurance'}
                            </button>
                        </fieldset>
                    )}
                </form>
            )}
        </section>
    );
}
