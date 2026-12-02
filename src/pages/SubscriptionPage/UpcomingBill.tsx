import { formatMoney } from '../../utils/money';
import { chargeDateLabel } from './chargeDate';
import type { SubscriptionRow } from './subscriptionRows';
import type { BillCredits } from './billCredits';

export const proratedChangeMessage = (day?: string | null, instant?: string | null, timeZone?: string): string =>
    day ? `Added. The prorated charge will be on your next bill on ${chargeDateLabel(day, instant, timeZone)}.`
        : 'Added. The prorated charge will be on your next bill.';

export const UpcomingBill = ({ subscription, rows, timeZone, billCredits, checkingCredits, onCheckCredits }: {
    subscription: { monthlyTotalCents: number; nextChargeAt: string | null; nextChargeInstant?: string | null; cancelAtPeriodEnd?: boolean } | null;
    rows: SubscriptionRow[];
    timeZone?: string;
    billCredits?: BillCredits;
    checkingCredits?: boolean;
    onCheckCredits?: () => void;
}) => {
    const nextBill = subscription?.nextChargeAt && !subscription.cancelAtPeriodEnd ? subscription : null;
    const seatCharge = billCredits?.state === 'ready' ? billCredits.clinicianSeatChargeCents ?? 0 : 0;
    const seatNet = billCredits?.state === 'ready' ? billCredits.clinicianSeatNetCents : undefined;
    const hasCredit = billCredits?.state === 'ready'
        && (billCredits.pendingCreditCents > 0 || billCredits.availableCreditCents > 0 || billCredits.clinicianSeatCreditCents > 0);
    if (!nextBill && !hasCredit && !seatCharge && !checkingCredits && billCredits?.state !== 'unavailable') return null;
    const included = rows.filter(row => row.quantity > 0).map(row => row.name);
    const title = nextBill ? 'Upcoming bill' : seatCharge ? 'Bill adjustments' : 'Credits';
    return <section className="mt-6 rounded-lg border border-border bg-card p-5" aria-label={title}>
        <h3 className="font-semibold text-ink-strong">{title}</h3>
        {nextBill && <>
            <p className="mt-2 text-sm">Next bill: {chargeDateLabel(nextBill.nextChargeAt!, nextBill.nextChargeInstant, timeZone)}</p>
            <p className="text-sm">Monthly subscription: {formatMoney(nextBill.monthlyTotalCents)}</p>
            {included.length > 0 && <p className="mt-1 text-sm">Includes: {included.join(', ')}.</p>}
            <p className="mt-1 text-sm text-muted-foreground">Changes during the month may add charges or credits to this bill.</p>
        </>}
        {checkingCredits ? <p className="mt-2 text-sm" role="status">Checking your credits…</p>
            : billCredits?.state === 'unavailable' ? <p className="mt-2 text-sm">We could not check your credits. Try again.</p>
                : billCredits?.state === 'ready' && <div className="mt-2 space-y-1 text-sm">
                    {seatCharge > 0 && <p>Clinician seat charges for part of the billing period: {formatMoney(seatCharge)}.</p>}
                    {seatNet !== undefined && seatNet > 0 && seatNet < seatCharge && (
                        <p>Net charge from clinician seat changes: {formatMoney(seatNet)} after seat credits.</p>
                    )}
                    {seatNet === 0 && seatCharge > 0 && <p>Clinician seat credits fully offset these charges.</p>}
                    {billCredits.clinicianSeatCreditCents > 0 && (
                        <p>Net credit from clinician seat changes: {formatMoney(billCredits.clinicianSeatCreditCents)}. This is part of the pending bill calculation.</p>
                    )}
                    {billCredits.pendingCreditCents > 0 && <p>Pending bill credit: {formatMoney(billCredits.pendingCreditCents)} after all pending charges and credits.</p>}
                    {billCredits.availableCreditCents > 0 && <p>Available credit: {formatMoney(billCredits.availableCreditCents)}.</p>}
                </div>}
        {onCheckCredits && <button type="button" className="btn btn-blue-ghost mt-2" disabled={checkingCredits} onClick={onCheckCredits}>Check credits</button>}
    </section>;
};
