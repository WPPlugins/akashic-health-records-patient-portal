import type { Invoice, PaymentReconciliation } from 'fhir/r4';
import { legacyHoldMatches, legacyLocal, stackLocalStorage } from '../../../utils/stackScopedStorage';
import { isStaffPaymentMethod, type StaffPaymentMethod } from '../../../utils/paymentModel';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
// A staff payment whose outcome is unknown, kept per practice and invoice until the same key is confirmed or
// refused, so closing the dialog, the tab or the browser never turns one payment into two.
export interface PendingStaffPayment {
    key: string;
    cents: number;
    method?: StaffPaymentMethod;
}

const PREFIX = 'akashic.pendingStaffPayment.';
// Used only where local storage throws (a private window, blocked site data).
const fallback = new Map<string, PendingStaffPayment>();
const slot = (orgId: string, invoiceId: string) => `${PREFIX}${orgId}.${invoiceId}`;
const saves = new Map<string, object>();
const saveListeners = new Set<() => void>();

export interface StaffPaymentReceipt {
    invoice?: Invoice;
    before?: Invoice;
    write: number;
    paid: boolean;
    invoiceStatus?: Invoice['status'];
    remainingCents: number;
    payments: PaymentReconciliation[];
}

type StaffPaymentSaveResult = { receipt?: StaffPaymentReceipt; refusal?: { message: string } };
type StaffPaymentCompletion = { receipt: StaffPaymentReceipt } | { refusal: { message: string } };
// A reopened detail can receive the save result in the same authenticated tab.
const saveResults = new Map<string, StaffPaymentSaveResult>();
const notify = () => saveListeners.forEach(listener => listener());

onViewerChange(() => {
    saveResults.clear();
    notify();
});

export const subscribeToStaffPaymentSaves = (listener: () => void): (() => void) => {
    saveListeners.add(listener);
    return () => { saveListeners.delete(listener); };
};

export const staffPaymentSaveOwner = (orgId: string, invoiceId: string): object | undefined =>
    saves.get(slot(orgId, invoiceId));

export const staffPaymentSaveResult = (orgId: string, invoiceId: string): StaffPaymentSaveResult | undefined =>
    saveResults.get(slot(orgId, invoiceId));

export const settleStaffPaymentReceipt = (orgId: string, invoiceId: string, receipt: StaffPaymentReceipt): void => {
    const name = slot(orgId, invoiceId);
    const current = saveResults.get(name);
    if (current?.receipt !== receipt) return;
    if (current.refusal) saveResults.set(name, { refusal: current.refusal });
    else saveResults.delete(name);
    notify();
};

export const beginStaffPaymentSave = (orgId: string, invoiceId: string, owner: object): ((completion?: StaffPaymentCompletion) => void) | undefined => {
    const name = slot(orgId, invoiceId);
    if (saves.has(name)) return undefined;
    const epoch = viewerEpoch();
    saves.set(name, owner);
    const previous = saveResults.get(name);
    if (previous?.refusal) {
        if (previous.receipt) saveResults.set(name, { receipt: previous.receipt });
        else saveResults.delete(name);
    }
    notify();
    return completion => {
        if (saves.get(name) !== owner) return;
        if (completion && viewerEpoch() === epoch) {
            saveResults.set(name, { ...saveResults.get(name), ...completion });
        }
        saves.delete(name);
        notify();
    };
};

export const readPendingStaffPayment = (orgId: string, invoiceId: string): PendingStaffPayment | null => {
    const name = slot(orgId, invoiceId);
    try {
        const raw = stackLocalStorage.getItem(name);
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<PendingStaffPayment>;
        return typeof value.key === 'string' && typeof value.cents === 'number'
            ? { key: value.key, cents: value.cents, ...(isStaffPaymentMethod(value.method) ? { method: value.method } : {}) }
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

export const clearResolvedStaffPayment = (orgId: string, invoiceId: string, key: string): void => {
    if (readPendingStaffPayment(orgId, invoiceId)?.key === key) writePendingStaffPayment(orgId, invoiceId, null);
};
