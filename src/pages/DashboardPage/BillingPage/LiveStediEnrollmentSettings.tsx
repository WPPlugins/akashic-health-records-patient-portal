import { useRef, useState, type FormEvent } from 'react';
import { environment } from '../../../environments/environment';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { outcomeUnknown, useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { normalizeStediPayerId, STEDI_PAYER_NETWORK } from '../../../utils/stediPayerId';
import { PayerEnrollmentFields, type EnrollmentChoice, type EnrollmentTransaction } from './PayerEnrollmentFields';
import { stediLiveEnrollmentPath } from './usePayerEnrollmentOrganization';

const statusLabels = new Map([
    ['DRAFT', 'Draft in Stedi'], ['SUBMITTED', 'Submitted'], ['STEDI_ACTION_REQUIRED', 'Submitted to Stedi'],
    ['PROVIDER_ACTION_REQUIRED', 'Action required. Check the enrollment email from Stedi.'],
    ['PROVISIONING', 'Processing with the payer'], ['LIVE', 'Active with the payer'],
    ['REJECTED', 'Rejected by the payer'], ['CANCELED', 'Canceled'],
]);
const unconfirmed = 'We could not confirm your enrollment. Check its status again in a few minutes.';
const draftHandoff = { text: 'Review and submit the existing draft in the Stedi portal.', portal: true };
const portal = 'https://portal.stedi.com/app/healthcare/enrollments';

type Response = { code?: string; hold?: string; enrollment?: EnrollmentChoice & { status: string; enrollmentId: string } };

export default function LiveStediEnrollmentSettings({ organizationId }: { organizationId: string }) {
    const { get, post } = useHttpService();
    const scope = useSaveScope(organizationId);
    const operationRef = useRef<SaveOperation>();
    const [payerInput, setPayerInput] = useState('');
    const [transaction, setTransaction] = useState<EnrollmentTransaction>('eligibilityCheck');
    const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [unresolved, setUnresolved] = useState(false);
    const [hold, setHold] = useState<string>();
    const [confirmingNotSent, setConfirmingNotSent] = useState(false);
    const [feedback, setFeedback] = useState<{ text: string; error?: boolean; portal?: boolean }>();
    const payerId = normalizeStediPayerId(payerInput);
    const validPayer = /^[A-Z0-9]{5}$/.test(payerId) && payerId !== 'STEDI';

    function resetChoice() {
        setConfirmed(false);
        setUnresolved(false);
        setHold(undefined);
        setConfirmingNotSent(false);
        setFeedback(undefined);
    }

    async function request(mode: 'check' | 'submit' | 'notSent') {
        const submit = mode === 'submit';
        if (!validPayer || operationRef.current?.belongs() || (submit && (!confirmed || unresolved))) return;
        const operation = scope.start();
        operationRef.current = operation;
        setBusy(true);
        setFeedback(undefined);
        setConfirmingNotSent(false);
        const choice = { payerId, transaction };
        const url = environment.fhirBaseApi + stediLiveEnrollmentPath;
        const options = { organizationId, ...operation.transport };
        try {
            const answer = await operation.step(() => mode !== 'check'
                ? post<Response>(url, { ...choice, confirmed: true, ...(mode === 'notSent' && { notSent: true, hold }) },
                    { ...options, ...(mode === 'notSent' && { quietErrorStatus: 404 }) })
                : get<Response>(url + '?' + new URLSearchParams(choice), { ...options, cache: 'no-store', quietErrorStatus: 404 }), mode !== 'check');
            if (answer?.code === 'ENROLLMENT_UNCONFIRMED') {
                setUnresolved(true);
                setHold(typeof answer.hold === 'string' ? answer.hold : undefined);
                setFeedback({ text: mode === 'notSent' ? 'Stedi may still be receiving this enrollment. Try again in a few minutes.' : unconfirmed });
                return;
            }
            const enrollment = answer?.enrollment;
            const label = enrollment?.payerId === payerId && enrollment.transaction === transaction
                && statusLabels.get(enrollment.status);
            if (!label || !enrollment?.enrollmentId) {
                if (submit) setUnresolved(true);
                setFeedback({ error: true, text: submit ? unconfirmed : 'We could not read the enrollment status.' });
                return;
            }
            setUnresolved(enrollment.status === 'DRAFT');
            setHold(undefined);
            setConfirmed(false);
            setFeedback(enrollment.status === 'DRAFT' ? draftHandoff : { text: label });
        } catch (error) {
            if (!operation.belongs()) return;
            const code = error instanceof HttpError ? (error.body as { code?: unknown } | undefined)?.code : undefined;
            if (code === 'STEDI_DRAFT_REQUIRES_PORTAL') {
                setUnresolved(true);
                setConfirmed(false);
                setFeedback(draftHandoff);
            } else if (code === 'ENROLLMENT_NOT_FOUND') {
                setUnresolved(false);
                setHold(undefined);
                setConfirmed(false);
                setFeedback({ text: mode === 'notSent' ? 'Marked as not sent. You can submit this enrollment again.'
                    : 'No enrollment was found for this payer and type.' });
            } else if (code === 'ENROLLMENT_HOLD_CHANGED') {
                setHold(undefined);
                setFeedback({ error: true, text: 'This enrollment changed since you checked it. Check its status again.' });
            } else if (code === 'STEDI_PROVIDER_SETUP_REQUIRED') {
                setFeedback({ error: true, text: 'Contact support to finish connecting this practice’s provider and enrollment contact.' });
            } else if (code === 'STEDI_ENROLLMENT_REJECTED') {
                setFeedback({ error: true, text: 'Stedi declined this request. Contact support to check the provider and payer details.' });
            } else if (submit && (outcomeUnknown(error) || error instanceof HttpError && error.status >= 500)) {
                setUnresolved(true);
                setFeedback({ error: true, text: unconfirmed });
            } else {
                setFeedback({ error: true, text: 'We could not complete the enrollment request.' });
            }
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    }

    const submit = (event: FormEvent) => {
        event.preventDefault();
        void request('submit');
    };

    return (
        <section aria-labelledby="payer-enrollment-settings" className="space-y-4">
            <h3 id="payer-enrollment-settings" className="ak-section-title">Payer enrollment</h3>
            <form onSubmit={submit} className="space-y-3">
                <PayerEnrollmentFields payerLabel="Stedi payer ID" payerInput={payerInput} transaction={transaction}
                    disabled={busy}
                    onPayerChange={value => { setPayerInput(value); resetChoice(); }}
                    onTransactionChange={value => { setTransaction(value); resetChoice(); }} />
                <a className="underline" href={STEDI_PAYER_NETWORK} target="_blank" rel="noopener noreferrer">Find a payer in the Stedi directory</a>
                <label className="flex items-start gap-2">
                    <input type="checkbox" checked={confirmed} disabled={busy || unresolved}
                        onChange={event => setConfirmed(event.target.checked)} />
                    <span>{transaction === 'claimPayment'
                        ? 'I authorize this enrollment and understand that the payer may stop sending payment reports to our previous clearinghouse.'
                        : 'I authorize Stedi to submit this enrollment for this practice.'}</span>
                </label>
                {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
                {feedback?.portal && <a className="underline" href={portal} target="_blank" rel="noopener noreferrer">
                    Open Stedi Enrollments
                </a>}
                <div className="flex flex-wrap gap-2">
                    <button type="submit" className="btn btn-blue" disabled={busy || !validPayer || !confirmed || unresolved}>
                        Submit enrollment
                    </button>
                    <button type="button" className="btn btn-blue-ghost" disabled={busy || !validPayer} onClick={() => void request('check')}>
                        Check enrollment status
                    </button>
                </div>
                {hold && !confirmingNotSent && <div className="space-y-2">
                    <p className="ak-field-help">Still not confirmed after a while? Ask Stedi support whether they received it. If they did not, mark it as not sent and submit again.</p>
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => setConfirmingNotSent(true)}>
                        Mark as not sent
                    </button>
                </div>}
                {hold && confirmingNotSent && <div className="space-y-2" role="group" aria-label="Mark as not sent">
                    <p>Mark this enrollment as not sent? Do this only if Stedi told you they never received it.</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void request('notSent')}>
                            Yes, mark as not sent
                        </button>
                        <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => setConfirmingNotSent(false)}>
                            Cancel
                        </button>
                    </div>
                </div>}
            </form>
        </section>
    );
}
