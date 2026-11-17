import { legacyHoldMatches, legacyLocal, stackLocalStorage } from '../../../utils/stackScopedStorage';
// A staff payment whose outcome is unknown, kept per practice and invoice until the same key is confirmed or
// refused, so closing the dialog, the tab or the browser never turns one payment into two.
export interface PendingStaffPayment {
    key: string;
    cents: number;
}

const PREFIX = 'akashic.pendingStaffPayment.';
// Used only where local storage throws (a private window, blocked site data).
const fallback = new Map<string, PendingStaffPayment>();
const slot = (orgId: string, invoiceId: string) => `${PREFIX}${orgId}.${invoiceId}`;

export const readPendingStaffPayment = (orgId: string, invoiceId: string): PendingStaffPayment | null => {
    const name = slot(orgId, invoiceId);
    try {
        const raw = stackLocalStorage.getItem(name);
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<PendingStaffPayment>;
        return typeof value.key === 'string' && typeof value.cents === 'number'
            ? { key: value.key, cents: value.cents }
            : null;
    } catch {
        return fallback.get(name) ?? null;
    }
};

/** Whether a payment for this invoice was left unconfirmed before the last update; it is never sent again from here. */
export const legacyStaffPaymentHeld = (orgId: string, invoiceId: string): boolean =>
    legacyHoldMatches(legacyLocal, slot(orgId, invoiceId), (value) => typeof value.key === 'string' && typeof value.cents === 'number');

export const writePendingStaffPayment = (orgId: string, invoiceId: string, pending: PendingStaffPayment | null): void => {
    const name = slot(orgId, invoiceId);
    try {
        if (pending) stackLocalStorage.setItem(name, JSON.stringify(pending));
        else stackLocalStorage.removeItem(name);
    } catch {
        if (pending) fallback.set(name, pending);
        else fallback.delete(name);
    }
};
