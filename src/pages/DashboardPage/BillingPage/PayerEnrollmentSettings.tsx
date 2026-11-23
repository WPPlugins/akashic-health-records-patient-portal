import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Organization } from 'fhir/r4';
import { environment } from '../../../environments/environment';
import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { useOrganizationServiceContext } from '../../../services/OrganizationService';
import { hideUnconfirmedInsuranceRead, insuranceUnavailableStatuses } from '../../../utils/insuranceRouteAvailability';
import { outcomeUnknown, useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { normalizeStediPayerId, STEDI_PAYER_NETWORK } from '../../../utils/stediPayerId';
import ClaimMdEnrollmentSettings from './ClaimMdEnrollmentSettings';
import LiveStediEnrollmentSettings from './LiveStediEnrollmentSettings';
import { enrollmentTransactions, isEnrollmentTransaction, PayerEnrollmentFields, type EnrollmentChoice, type EnrollmentTransaction } from './PayerEnrollmentFields';
import { insuranceEnrollmentPath, stediEnrollmentPath } from './usePayerEnrollmentOrganization';

const enrollmentExtension = 'https://akashichealthrecords.com/fhir/StructureDefinition/organization-stedi-enrollment';
const payerIdPattern = /^[A-Z0-9]{5}$/;
const enrollmentKey = ({ payerId, transaction }: EnrollmentChoice) => payerId + '/' + transaction;

function savedEnrollments(organization?: Organization | null) {
    const choices = new Map<string, EnrollmentChoice>();
    for (const entry of organization?.extension ?? []) {
        if (entry.url !== enrollmentExtension) continue;
        const code = (name: string) => entry.extension?.find(field => field.url === name)?.valueCode;
        const payerId = code('payerId');
        const transaction = code('transaction');
        if (!payerId || !payerIdPattern.test(payerId) || !isEnrollmentTransaction(transaction)
            || code('status') !== 'draft' || code('source') !== 'mock') continue;
        const choice = { payerId, transaction };
        choices.set(enrollmentKey(choice), choice);
    }
    return [...choices.values()];
}

function matchesReceipt(value: unknown, choice: EnrollmentChoice): boolean {
    const draft = value as (Partial<EnrollmentChoice> & { status?: unknown; source?: unknown }) | undefined;
    return draft?.payerId === choice.payerId && draft.transaction === choice.transaction
        && draft.status === 'draft' && draft.source === 'mock';
}

function StediEnrollmentSettings({ organizationId, organization }: {
    organizationId: string;
    organization?: Organization | null;
}) {
    const { fetchOrganizationAsCaller } = useOrganizationServiceContext();
    const { put } = useHttpService();
    const [payerInput, setPayerInput] = useState('');
    const [transaction, setTransaction] = useState<EnrollmentTransaction>('eligibilityCheck');
    const [enrollments, setEnrollments] = useState(() => savedEnrollments(organization));
    const [busy, setBusy] = useState(false);
    const [pending, setPending] = useState<EnrollmentChoice>();
    const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>();
    const live = useRef<SaveOperation>();
    const scope = useSaveScope(organizationId, () => {
        setPayerInput('');
        setEnrollments([]);
        setPending(undefined);
        setFeedback(undefined);
        setBusy(false);
    });
    const payerId = normalizeStediPayerId(payerInput);
    const choice = { payerId, transaction };
    const alreadySaved = enrollments.some(item => enrollmentKey(item) === enrollmentKey(choice));
    const readEnrollments = useCallback(async (operation: SaveOperation) => {
        const fresh = await operation.step(() => fetchOrganizationAsCaller(
            organizationId, environment.wpData?.installationId, organizationId, operation.transport,
        ));
        if (fresh?.resourceType !== 'Organization' || fresh.id !== organizationId) throw new Error('Practice changed');
        return savedEnrollments(fresh);
    }, [fetchOrganizationAsCaller, organizationId]);

    useEffect(() => {
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        const load = async () => {
            try {
                setEnrollments(await readEnrollments(operation));
            } catch {
                if (operation.belongs()) setFeedback({ error: true, text: 'We could not load your saved enrollment drafts.' });
            } finally {
                if (operation.belongs()) setBusy(false);
                operation.retire();
            }
        };
        void load();
        return () => operation.retire();
    }, [readEnrollments, scope]);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (live.current?.belongs() || pending || alreadySaved) return;
        if (!payerIdPattern.test(payerId)) {
            setFeedback({ error: true, text: 'Enter the five-character Stedi payer ID.' });
            return;
        }
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        setFeedback(undefined);
        try {
            const receipt = await operation.step(() => put<{ enrollment?: unknown }>(
                environment.fhirBaseApi + stediEnrollmentPath, choice, { organizationId, ...operation.transport },
            ), true);
            if (!matchesReceipt(receipt?.enrollment, choice)) {
                setPending(choice);
                setFeedback({ error: true, text: 'We are not sure the draft was saved. Check draft status before you try again.' });
                return;
            }
            setEnrollments(previous => previous.some(item => enrollmentKey(item) === enrollmentKey(choice))
                ? previous : [...previous, choice]);
            setFeedback({ text: 'Enrollment draft saved.' });
        } catch (error) {
            if (!operation.belongs()) return;
            if (outcomeUnknown(error) || (error instanceof HttpError && error.status === 503
                && (error.body as { code?: unknown } | undefined)?.code === 'OUTCOME_UNKNOWN')) {
                setPending(choice);
                setFeedback({ error: true, text: 'We are not sure the draft was saved. Check draft status before you try again.' });
            } else {
                setFeedback({ error: true, text: 'We could not save the enrollment draft. Try again.' });
            }
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    const checkStatus = async () => {
        if (!pending || live.current?.belongs()) return;
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        try {
            const saved = await readEnrollments(operation);
            setEnrollments(saved);
            setPending(undefined);
            setFeedback(saved.some(item => enrollmentKey(item) === enrollmentKey(pending))
                ? { text: 'Enrollment draft saved.' }
                : { text: 'There is no draft for this payer and enrollment type. Save it again.' });
        } catch {
            if (operation.belongs()) setFeedback({ error: true, text: 'We could not check the draft status. Try again.' });
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    return (
        <section aria-labelledby="payer-enrollment-settings" className="space-y-4">
            <h3 id="payer-enrollment-settings" className="ak-section-title">Payer enrollment</h3>
            <p>Drafts here are for testing. They are not sent to payers.</p>
            {enrollments.length > 0 ? (
                <div className="ak-card ak-card--panel ak-table-wrap">
                    <table className="ak-table" aria-label="Payer enrollment status">
                        <thead><tr><th scope="col">Payer ID</th><th scope="col">Enrollment type</th><th scope="col">Status</th></tr></thead>
                        <tbody>
                            {enrollments.map(item => (
                                <tr key={enrollmentKey(item)}>
                                    <th scope="row">{item.payerId}</th>
                                    <td>{enrollmentTransactions[item.transaction]}</td>
                                    <td>Draft</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            ) : !busy && !feedback?.error && <p>No payer enrollment drafts yet.</p>}
            <form onSubmit={save} className="space-y-3">
                <PayerEnrollmentFields payerLabel="Stedi payer ID" payerInput={payerInput} transaction={transaction}
                    disabled={busy || Boolean(pending)}
                    onPayerChange={value => { setPayerInput(value); setFeedback(undefined); }}
                    onTransactionChange={value => { setTransaction(value); setFeedback(undefined); }} />
                <p><a className="underline" href={STEDI_PAYER_NETWORK} target="_blank" rel="noopener noreferrer">Find a payer in the Stedi directory</a></p>
                {alreadySaved && !feedback && <p>This payer already has a draft for that enrollment type.</p>}
                {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
                {pending ? (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void checkStatus()}>
                        {busy ? 'Checking…' : 'Check draft status'}
                    </button>
                ) : (
                    <button type="submit" className="btn btn-blue" disabled={busy || alreadySaved}>
                        Save enrollment draft
                    </button>
                )}
            </form>
        </section>
    );
}

type Props = {
    organizationId: string; organization?: Organization | null; stedi: boolean;
    clearinghouse: boolean; claimMd: boolean; stediLive: boolean;
};
type ClearinghouseResult = { state: 'loading' | 'unavailable' | 'hidden' } | {
    state: 'ready'; clearinghouse: 'stedi' | 'claim-md-shared' | 'none'; live: boolean;
};

function PracticeClearinghouseEnrollment({ organizationId, organization, stedi, claimMd, stediLive }: Props) {
    const { get } = useHttpService();
    const entitled = useInsuranceBillingEntitlement(organizationId);
    const [selected, setSelected] = useState<ClearinghouseResult>({ state: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const scope = useSaveScope(organizationId);
    useRereadOnReturn(() => setAttempt(value => value + 1));
    const version = organization?.meta?.versionId;
    useEffect(() => {
        const operation = scope.start();
        const load = async () => {
            try {
                const answer = await operation.step(() => get<{ clearinghouse?: unknown; enrollmentMode?: unknown }>(environment.fhirBaseApi + insuranceEnrollmentPath, {
                    organizationId, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
                }));
                const clearinghouse = answer?.clearinghouse;
                if (clearinghouse !== 'stedi' && clearinghouse !== 'claim-md-shared' && clearinghouse !== 'none') {
                    throw new Error('Clearinghouse is unavailable');
                }
                setSelected({ state: 'ready', clearinghouse, live: answer?.enrollmentMode === 'live' });
            } catch (error) {
                if (operation.belongs()) {
                    setSelected(previous => ({ state: hideUnconfirmedInsuranceRead(error, entitled || previous.state === 'ready')
                        ? 'hidden' : 'unavailable' }));
                }
            } finally {
                operation.retire();
            }
        };
        void load();
        return () => operation.retire();
    }, [attempt, entitled, get, organizationId, scope, version]);

    if (selected.state === 'hidden') return null;
    if (selected.state === 'ready' && selected.clearinghouse === 'stedi' && selected.live && stediLive) {
        return <LiveStediEnrollmentSettings key={organizationId} organizationId={organizationId} />;
    }
    if (selected.state === 'ready' && selected.clearinghouse === 'stedi' && !selected.live && stedi) {
        return <StediEnrollmentSettings organizationId={organizationId} organization={organization} />;
    }
    if (selected.state === 'ready' && selected.clearinghouse === 'claim-md-shared' && claimMd) {
        return <ClaimMdEnrollmentSettings organizationId={organizationId} onClearinghouseChanged={() => {
            setSelected({ state: 'loading' });
            setAttempt(value => value + 1);
        }} />;
    }
    if (selected.state === 'ready' && selected.clearinghouse === 'none' && stediLive && !stedi && !claimMd) return null;
    return (
        <section aria-labelledby="payer-enrollment-settings" className="space-y-4">
            <h3 id="payer-enrollment-settings" className="ak-section-title">Payer enrollment</h3>
            {selected.state === 'loading' && <p role="status">Checking this practice’s clearinghouse…</p>}
            {selected.state === 'ready' && <p role="status">Payer enrollment is not available with this practice’s clearinghouse.</p>}
            {selected.state === 'unavailable' && <>
                <p role="alert">We could not check which clearinghouse this practice uses.</p>
                <button type="button" className="btn btn-blue-ghost" onClick={() => {
                    setSelected({ state: 'loading' });
                    setAttempt(value => value + 1);
                }}>Try again</button>
            </>}
        </section>
    );
}

export default function PayerEnrollmentSettings(props: Props) {
    if (props.clearinghouse) return <PracticeClearinghouseEnrollment key={props.organization?.meta?.versionId} {...props} />;
    if (props.stedi) return <StediEnrollmentSettings organizationId={props.organizationId} organization={props.organization} />;
    return null;
}
