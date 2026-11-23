export type BillCredits =
    | { state: 'none' | 'unavailable' }
    | { state: 'ready'; currency: 'usd'; pendingCreditCents: number; availableCreditCents: number; clinicianSeatCreditCents: number };

const cents = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export function parseBillCredits(value: unknown): BillCredits {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { state: 'unavailable' };
    const credit = value as Record<string, unknown>;
    if (credit.state === 'none' || credit.state === 'unavailable') return { state: credit.state };
    if (credit.state !== 'ready' || credit.currency !== 'usd' || !cents(credit.pendingCreditCents)
        || !cents(credit.availableCreditCents) || !cents(credit.clinicianSeatCreditCents)) return { state: 'unavailable' };
    return { state: 'ready', currency: 'usd', pendingCreditCents: credit.pendingCreditCents,
        availableCreditCents: credit.availableCreditCents, clinicianSeatCreditCents: credit.clinicianSeatCreditCents };
}
