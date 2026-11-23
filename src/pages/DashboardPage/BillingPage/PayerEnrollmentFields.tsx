export const enrollmentTransactions = {
    eligibilityCheck: 'Eligibility checks',
    professionalClaimSubmission: 'Professional claims',
    claimPayment: 'Claim payments',
} as const;

export type EnrollmentTransaction = keyof typeof enrollmentTransactions;
export type EnrollmentChoice = { payerId: string; transaction: EnrollmentTransaction };

export const isEnrollmentTransaction = (value: unknown): value is EnrollmentTransaction =>
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(enrollmentTransactions, value);

export function PayerEnrollmentFields({ payerLabel, payerInput, transaction, disabled, onPayerChange, onTransactionChange }: {
    payerLabel: string;
    payerInput: string;
    transaction: EnrollmentTransaction;
    disabled: boolean;
    onPayerChange: (value: string) => void;
    onTransactionChange: (value: EnrollmentTransaction) => void;
}) {
    return (
        <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
                <span>{payerLabel}</span>
                <input className="ak-input w-full" value={payerInput} disabled={disabled} autoCapitalize="characters"
                    autoComplete="off" spellCheck={false} onChange={event => onPayerChange(event.target.value)} />
            </label>
            <label className="block space-y-1">
                <span>Enrollment type</span>
                <select className="ak-input w-full" value={transaction} disabled={disabled} onChange={event => {
                    if (isEnrollmentTransaction(event.target.value)) onTransactionChange(event.target.value);
                }}>
                    {Object.entries(enrollmentTransactions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
            </label>
        </div>
    );
}
