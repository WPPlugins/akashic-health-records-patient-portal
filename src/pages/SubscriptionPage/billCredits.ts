export type BillCredits =
    | { state: 'none' | 'unavailable' }
    | {
        state: 'ready'; currency: 'usd'; pendingCreditCents: number; availableCreditCents: number;
        clinicianSeatCreditCents: number; clinicianSeatChargeCents?: number; clinicianSeatNetCents?: number;
    };

const signedCents = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value);
const cents = (value: unknown): value is number => signedCents(value) && value >= 0;

export function parseBillCredits(value: unknown): BillCredits {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { state: 'unavailable' };
    const credit = value as Record<string, unknown>;
    const charge = credit.clinicianSeatChargeCents;
    const net = credit.clinicianSeatNetCents;
    if (credit.state === 'none' || credit.state === 'unavailable') return { state: credit.state };
    if (credit.state !== 'ready' || credit.currency !== 'usd' || !cents(credit.pendingCreditCents)
        || !cents(credit.availableCreditCents) || !cents(credit.clinicianSeatCreditCents)
        || (charge !== undefined && !cents(charge))) return { state: 'unavailable' };
    if (net !== undefined && (!signedCents(net) || !cents(charge) || charge === 0 || net > charge
        || Math.max(0, -net) !== credit.clinicianSeatCreditCents)) return { state: 'unavailable' };
    return { state: 'ready', currency: 'usd', pendingCreditCents: credit.pendingCreditCents,
        availableCreditCents: credit.availableCreditCents, clinicianSeatCreditCents: credit.clinicianSeatCreditCents,
        ...(charge !== undefined ? { clinicianSeatChargeCents: charge } : {}),
        ...(net !== undefined ? { clinicianSeatNetCents: net } : {}) };
}
