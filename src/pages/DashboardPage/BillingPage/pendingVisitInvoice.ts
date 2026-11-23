import { stackLocalStorage } from '../../../utils/stackScopedStorage';
import { writeThroughViewer } from '../../../utils/writeThroughHold';

const inMemory = new Map<string, string>();
const keyPattern = /^[A-Za-z0-9-]{8,64}$/;

export function startVisitInvoiceSave(organizationId: string, appointmentIds: string[]) {
    const slot = `akashic.pendingVisitInvoice.${JSON.stringify([writeThroughViewer(), organizationId, ...appointmentIds])}`;
    let key = inMemory.get(slot);
    try {
        const stored = stackLocalStorage.getItem(slot);
        if (stored && keyPattern.test(stored)) key = stored;
    } catch {
        // A blocked browser storage area still permits a retry in this session.
    }
    const recovering = key !== undefined;
    key ??= crypto.randomUUID();
    inMemory.set(slot, key);
    try {
        stackLocalStorage.setItem(slot, key);
    } catch {
        // Keep using the in-memory key.
    }

    return {
        key,
        recovering,
        finish() {
            if (inMemory.get(slot) === key) inMemory.delete(slot);
            try {
                if (stackLocalStorage.getItem(slot) === key) stackLocalStorage.removeItem(slot);
            } catch {
                // The in-memory key has already been cleared.
            }
        },
    };
}
