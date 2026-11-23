import { useRef, useState, type FormEvent } from 'react';
import { environment } from '../../../environments/environment';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { enrollmentTransactions, PayerEnrollmentFields, type EnrollmentChoice, type EnrollmentTransaction } from './PayerEnrollmentFields';
import { insuranceEnrollmentPath } from './usePayerEnrollmentOrganization';

function claimMdEnrollmentUrl(value: unknown) {
    if (typeof value !== 'string') return undefined;
    try {
        const url = new URL(value);
        if (url.origin === 'https://www.claim.md' && !url.username && !url.password && !url.search && !url.hash
            && /^\/enroll\/[A-Za-z0-9_-]+\/$/.test(url.pathname)) return url.href;
    } catch { /* An unverified URL cannot open a vendor form. */ }
}

export default function ClaimMdEnrollmentSettings({ organizationId, onClearinghouseChanged }: {
    organizationId: string;
    onClearinghouseChanged: () => void;
}) {
    const { post } = useHttpService();
    const [payerInput, setPayerInput] = useState('');
    const [transaction, setTransaction] = useState<EnrollmentTransaction>('professionalClaimSubmission');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<string>();
    const [form, setForm] = useState<{ choice: EnrollmentChoice; url: string }>();
    const live = useRef<SaveOperation>();
    const scope = useSaveScope(organizationId, () => {
        setPayerInput('');
        setForm(undefined);
        setNotice(undefined);
        setBusy(false);
    });

    const requestForm = async (event: FormEvent) => {
        event.preventDefault();
        if (live.current?.belongs() || form) return;
        const payerId = payerInput.trim();
        if (!/^[A-Za-z0-9-]{1,38}$/.test(payerId)) {
            setNotice('Enter the payer ID listed in Claim.MD.');
            return;
        }
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        setNotice(undefined);
        const choice = { payerId, transaction };
        try {
            const answer = await operation.step(() => post<{ enrollmentUrl?: unknown }>(
                environment.fhirBaseApi + insuranceEnrollmentPath, choice, { organizationId, ...operation.transport },
            ), true);
            const url = claimMdEnrollmentUrl(answer?.enrollmentUrl);
            if (!url) throw new Error('Enrollment link is unavailable');
            setForm({ choice, url });
        } catch (error) {
            if (!operation.belongs()) return;
            if (error instanceof HttpError && error.status === 409
                && (error.body as { code?: unknown } | undefined)?.code === 'CLEARINGHOUSE_CHANGED') {
                onClearinghouseChanged();
            } else {
                setNotice('We are not sure the enrollment link was created. Check this payer in Claim.MD before you ask again.');
            }
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    return (
        <section aria-labelledby="payer-enrollment-settings" className="space-y-4">
            <h3 id="payer-enrollment-settings" className="ak-section-title">Payer enrollment</h3>
            <p>Get enrollment steps opens the payer’s forms, instructions or current status in Claim.MD.</p>
            <form className="space-y-3" onSubmit={requestForm}>
                <PayerEnrollmentFields payerLabel="Claim.MD payer ID" payerInput={payerInput} transaction={transaction} disabled={busy}
                    onPayerChange={value => { setPayerInput(value); setNotice(undefined); setForm(undefined); }}
                    onTransactionChange={value => { setTransaction(value); setNotice(undefined); setForm(undefined); }} />
                {transaction === 'claimPayment' && <p>Completing enrollment may change where the payer sends payment reports.</p>}
                {notice && <p role="alert">{notice}</p>}
                {form ? (
                    <div className="space-y-2">
                        <p role="status">{enrollmentTransactions[form.choice.transaction]} for payer {form.choice.payerId}</p>
                        <a className="btn btn-blue" href={form.url} target="_blank" rel="noopener noreferrer">
                            Open enrollment in Claim.MD
                        </a>
                    </div>
                ) : (
                    <button type="submit" className="btn btn-blue" disabled={busy}>
                        {busy ? 'Loading enrollment…' : 'Get enrollment steps'}
                    </button>
                )}
            </form>
        </section>
    );
}
