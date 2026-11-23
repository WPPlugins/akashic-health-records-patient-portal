import { parseReturnSessionId } from './paymentFlow';

type Binding = { epoch: string; viewer: string };
export type PaymentReturnEntry = {
    id: string; sessionId: string; mount: string; binding?: Binding; invoiceId?: string; operationId?: string; practiceId?: string;
};
const PREFIX = 'akashic.payment-entry.v1:';
const held = new Map<string, PaymentReturnEntry | undefined>();
const mount = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('session_id'); url.searchParams.delete('ak_arrival');
    return url.origin + url.pathname + url.search;
};
const read = (key: string): PaymentReturnEntry | undefined => {
    if (held.has(key)) return held.get(key);
    try {
        const raw = sessionStorage.getItem(PREFIX + key);
        if (!raw) return undefined;
        const value = JSON.parse(raw) as PaymentReturnEntry;
        if (!value || value.mount !== key || typeof value.id !== 'string' || !value.id
            || !/^cs_[A-Za-z0-9_-]+$/.test(value.sessionId)
            || typeof value.binding?.epoch !== 'string' || !value.binding.epoch
            || typeof value.binding.viewer !== 'string' || !value.binding.viewer
            || (value.invoiceId !== undefined && !/^[A-Za-z0-9.-]{1,64}$/.test(value.invoiceId))
            || (value.operationId !== undefined && typeof value.operationId !== 'string')
            || (value.practiceId !== undefined && !/^[A-Za-z0-9.-]{1,64}$/.test(value.practiceId))) return undefined;
        held.set(key, value); return value;
    } catch { return undefined; }
};

/** Called before routing; this is return-work custody, never authentication or proof of payment. */
export function capturePaymentReturnEntry(): PaymentReturnEntry | undefined {
    const key = mount(), previous = read(key);
    let sessionId: string | null = null;
    let practiceId: string | null = null;
    try {
        if (/^#\/dashboard\/my-invoices(?:\?|$)/.test(window.location.hash)) {
            sessionId = parseReturnSessionId(window.location.href);
            practiceId = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('practice');
        }
    } catch { /* Malformed provider input does not break bootstrap. */ }
    if (!sessionId || !/^cs_[A-Za-z0-9_-]+$/.test(sessionId)) return previous;
    if (previous?.sessionId === sessionId) return previous;
    const entry: PaymentReturnEntry = { id: crypto.randomUUID(), sessionId, mount: key,
        ...(practiceId && /^[A-Za-z0-9.-]{1,64}$/.test(practiceId) ? { practiceId } : {}) };
    held.set(key, entry); return entry;
}

/** Bind only once the auth profile and shared viewer scope agree. A new account cannot adopt old work. */
export function claimPaymentReturnEntry(entry: PaymentReturnEntry, binding: Binding,
    attempt?: { invoiceId: string; operationId: string; sessionId?: string } | null): PaymentReturnEntry | undefined {
    const current = read(mount());
    if (current?.id !== entry.id || !binding.epoch || !binding.viewer
        || (current.binding && (current.binding.epoch !== binding.epoch || current.binding.viewer !== binding.viewer))) return undefined;
    const matching = attempt?.sessionId === current.sessionId ? attempt : undefined;
    const claimed = { ...current, binding,
        invoiceId: current.invoiceId ?? matching?.invoiceId, operationId: current.operationId ?? matching?.operationId };
    held.set(current.mount, claimed);
    try { sessionStorage.setItem(PREFIX + current.mount, JSON.stringify(claimed)); } catch { /* Same-document remounts still retain memory custody. */ }
    return claimed;
}

export const isPaymentReturnEntryCurrent = (entry: PaymentReturnEntry): boolean => read(mount())?.id === entry.id;

/** Closing a sheet retires only its own return, including a late close after another checkout arrived. */
export function dismissPaymentReturnEntry(id: string | undefined): void {
    const key = mount();
    if (!id || read(key)?.id !== id) return;
    held.delete(key);
    try { sessionStorage.removeItem(PREFIX + key); } catch { /* Keep a memory tombstone if storage cannot clear. */
        held.set(key, undefined);
    }
}
