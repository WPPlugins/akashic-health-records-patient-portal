import { useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { environment } from '../../../environments/environment';
import { useHttpService } from '../../../services/HttpService';
import { formatDateTime } from '../../../utils/dateUtils';
import { isSaveRetired, useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { writeThroughViewer } from '../../../utils/writeThroughHold';
import { productEligibilityPath, testEligibilityPath } from '../../../utils/insuranceRouteAvailability';

export type EligibilityClearinghouse = 'stedi' | 'claim-md';

type Benefit = { amount: string; coverageLevel?: string; network?: string; period?: string };

type Summary = {
    mode: 'test' | 'live';
    payerId: string;
    checkedAt: string;
    status: 'active' | 'inactive' | 'unconfirmed';
    plan?: string;
    copays?: Benefit[];
    deductibles?: Benefit[];
};

type CheckOperation = {
    state?: 'checking' | 'finished';
    summary?: Summary;
};

type CheckAnswer = CheckOperation & {
    coverageVersion?: string;
    current?: boolean;
    mode?: Summary['mode'];
    clearinghouse?: EligibilityClearinghouse;
    operation?: CheckOperation | null;
};

type View = { owner: string; busy?: boolean; stale?: boolean; notice?: string; summary?: Summary };
type PendingCheck = { operationId: string; next: 'status' | 'retry' };

// An interrupted request is recovered by its receipt, including after closing the patient's chart.
const pendingChecks = new Map<string, PendingCheck>();
const missingReceipt = 'We could not find your last eligibility check. Run it again.';

const statusLabels = { active: 'Active coverage', inactive: 'Inactive coverage', unconfirmed: 'Coverage could not be confirmed' };

const networkLabels: Record<string, string> = {
    Y: 'In network', N: 'Out of network', U: 'Network unknown', W: 'In and out of network',
};

function benefitDescription(value: string | undefined, field: string) {
    const code = typeof value === 'string' ? value.trim() : '';
    if (!code) return undefined;
    if (!/^[A-Z0-9]+(?:_[A-Z0-9]+)*$/.test(code)) return code;
    const networkLabel = field === 'Network' && Object.prototype.hasOwnProperty.call(networkLabels, code) ? networkLabels[code] : undefined;
    const wordCode = code.includes('_') || /^[A-Z]{4,}$/.test(code);
    const words = wordCode ? code[0] + code.slice(1).toLowerCase().replace(/_/g, ' ') : undefined;
    return `${networkLabel ?? words ?? field} (${code})`;
}

function BenefitLines({ label, benefits }: { label: string; benefits?: Benefit[] }) {
    if (!Array.isArray(benefits) || !benefits.length) return null;
    return <ul className="space-y-1">{benefits.map((benefit, index) => (
        <li key={index}>{[
            label, `$${benefit.amount}`,
            benefitDescription(benefit.coverageLevel, 'Coverage level'),
            benefitDescription(benefit.network, 'Network'),
            benefitDescription(benefit.period, 'Benefit period'),
        ].filter(Boolean).join(' · ')}</li>
    ))}</ul>;
}

export function StediEligibilityCheck({
    organizationId, patientId, coverageId, version, payerId, clearinghouse = 'stedi', fixture, ready, onClearinghouseChanged,
}: {
    organizationId: string;
    patientId: string;
    coverageId: string;
    version?: string;
    payerId?: string;
    clearinghouse?: EligibilityClearinghouse;
    fixture: boolean;
    ready: boolean;
    onClearinghouseChanged?: () => void;
}) {
    const { get, post } = useHttpService();
    const [view, setView] = useState<View>();
    const active = useRef<SaveOperation>();
    const claimMd = clearinghouse === 'claim-md';
    const mode = fixture || claimMd || !environment.production ? 'test' : 'live';
    const path = fixture ? testEligibilityPath : productEligibilityPath;
    const owner = JSON.stringify([writeThroughViewer(), organizationId, patientId, coverageId, version, clearinghouse, payerId, path, mode]);
    const scope = useSaveScope(owner, () => setView(undefined));
    const current = view?.owner === owner ? view : undefined;
    const pending = pendingChecks.get(owner);
    const notice = current?.notice ?? (!current?.busy && pending?.next === 'retry' ? missingReceipt : undefined);

    const check = async () => {
        if (!ready || !version || current?.stale || active.current?.belongs()) return;
        const operation = scope.start();
        active.current = operation;
        const previous = pendingChecks.get(owner);
        const readingStatus = previous?.next === 'status';
        const operationId = previous?.operationId ?? uuidv4();
        const dispatched: PendingCheck = { operationId, next: 'status' };
        const endpoint = environment.fhirBaseApi + path + '/' + encodeURIComponent(coverageId);
        const query = new URLSearchParams({ operationId });
        if (fixture) query.set('coverageVersion', version);
        else query.set('clearinghouse', clearinghouse);
        const submissionUrl = fixture ? endpoint : endpoint + '?' + new URLSearchParams({ clearinghouse });
        setView({ owner, busy: true });

        try {
            const answer = await operation.step(() => readingStatus
                ? get<CheckAnswer>(`${endpoint}?${query}`, { ...operation.transport, organizationId })
                : post<CheckAnswer>(submissionUrl, { operationId, coverageVersion: version }, {
                    ...operation.transport, organizationId, onSend: () => pendingChecks.set(owner, dispatched),
                }), !readingStatus);
            if (!operation.belongs()) return;
            const sameClearinghouse = answer?.clearinghouse === clearinghouse
                || (!claimMd && answer?.clearinghouse === undefined);
            const receipt = fixture ? answer : sameClearinghouse && answer?.mode === mode ? answer.operation : undefined;
            if (fixture && answer?.coverageVersion && (answer.coverageVersion !== version || answer.current === false)) {
                pendingChecks.delete(owner);
                setView({ owner, stale: true, notice: 'This insurance plan changed. Refresh it before checking again.' });
            } else if (readingStatus && receipt === null) {
                pendingChecks.set(owner, { operationId, next: 'retry' });
                setView({ owner, notice: missingReceipt });
            } else if (receipt?.state === 'checking' && (!fixture || answer?.coverageVersion)) {
                pendingChecks.set(owner, dispatched);
                setView({ owner, notice: 'The eligibility check is still running. Check again in a moment.' });
            } else if (receipt?.state === 'finished' && (!fixture || answer?.coverageVersion)) {
                pendingChecks.delete(owner);
                const summary = receipt.summary;
                if (summary?.mode === mode && summary.payerId === payerId
                    && Object.prototype.hasOwnProperty.call(statusLabels, summary.status) && Number.isFinite(Date.parse(summary.checkedAt))) {
                    setView({ owner, summary });
                } else {
                    setView({ owner, notice: 'We could not confirm coverage from this check.' });
                }
            } else {
                setView({ owner, notice: 'We could not read the eligibility result. Check again.' });
            }
        } catch (error) {
            if (isSaveRetired(error) || !operation.belongs()) return;
            const failure = error as { status?: number; body?: { code?: string; state?: string; message?: string } } | undefined;
            const status = failure?.status;
            if (status === 409 && (failure?.body?.code === 'CLEARINGHOUSE_CHANGED' || failure?.body?.code === 'CLEARINGHOUSE_REQUIRED')) {
                pendingChecks.delete(owner);
                setView({ owner, stale: true, notice: 'The practice clearinghouse changed. Check it before trying again.' });
                onClearinghouseChanged?.();
            } else if (status === 409 && (!fixture || failure?.body?.state === 'coverage-changed')) {
                pendingChecks.delete(owner);
                setView({ owner, stale: true, notice: 'This insurance plan changed. Refresh it before checking again.' });
            } else if (fixture && readingStatus && status === 404 && failure?.body?.message === 'That test check could not be found.') {
                // Reuse the ID so a late first request and the retry share the server's claim.
                pendingChecks.set(owner, { operationId, next: 'retry' });
                setView({ owner, notice: missingReceipt });
            } else if (status === 422 || status === 402) {
                pendingChecks.delete(owner);
                const notice = status === 402 ? 'Eligibility is paused. Ask an admin to check the prepaid balance.'
                    : claimMd ? 'Review the patient’s subscriber details before checking again.'
                        : mode === 'test' ? 'A test check is unavailable for this payer.'
                    : 'Review the practice NPI and subscriber details before checking again.';
                setView({ owner, notice });
            } else if (!previous && status && [400, 401, 403, 404, 405, 409].includes(status)) {
                pendingChecks.delete(owner);
                setView({ owner, notice: 'We could not start the eligibility check.' });
            } else {
                setView({ owner, notice: pendingChecks.get(owner)?.next === 'status'
                    ? 'We do not have an answer yet. Check again in a moment.'
                    : 'We could not run the eligibility check. Try again.' });
            }
        } finally {
            if (active.current === operation) active.current = undefined;
            operation.retire();
        }
    };

    return (
        <div className="space-y-2 px-3 py-2">
            <button type="button" className="btn btn-blue-ghost-sm" disabled={!ready || !version || current?.busy || current?.stale}
                onClick={() => void check()}>
                {current?.busy ? 'Checking eligibility…' : pending?.next === 'retry' ? 'Retry eligibility check'
                    : pending ? 'Check eligibility status' : 'Check eligibility'}
            </button>
            {mode === 'test' && <p className="ak-field-help">Runs an eligibility check with sample data.</p>}
            {(!ready || !version) && <p className="ak-field-help">{claimMd
                ? 'Save an active plan with a Claim.MD payer ID before checking.'
                : 'Save the practice NPI and an active plan with a Stedi payer ID before checking.'}</p>}
            {notice && <p role="status">{notice}</p>}
            {current?.summary && (
                <section aria-label={mode === 'test' ? 'Test result' : 'Eligibility result'} role="status" className="space-y-1">
                    <p>{mode === 'test' && 'Test result · '}{statusLabels[current.summary.status]}</p>
                    {current.summary.plan && <p>{current.summary.plan}</p>}
                    <p>{formatDateTime(current.summary.checkedAt)}</p>
                    <BenefitLines label="Copay" benefits={current.summary.copays} />
                    <BenefitLines label="Deductible" benefits={current.summary.deductibles} />
                </section>
            )}
        </div>
    );
}
