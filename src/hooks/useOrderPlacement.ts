import { useRef, useSyncExternalStore } from 'react';
import { useAuthServiceContext } from '../services';
import { useOwnEntryAnswer } from './useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, SaveRetiredError, SaveTimedOutError, useSaveScope, type SaveTransport } from '../utils/saveOperation';
import type { EntrySource } from '../utils/ownEntryBody';
import { useVisitNoteWriteAccess, withVisitNoteTransport } from '../pages/DashboardPage/ClinicianOverviewPage/visitNoteWriteAccess';

// Search cannot disprove an order whose POST answer was lost. Keep its hold when the dialog closes.
const sentOrders = new Map<string, object>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const ORDER_NOT_CONFIRMED = "We could not confirm that the order was placed. Check this patient's orders before ordering again.";

// Validated panel refusals resolve normally. A rejected server reply can follow a committed order.
export const orderOutcomeUnknown = (error: unknown): boolean => {
    const failure = error as { status?: unknown } | null;
    return typeof failure?.status === 'number' && failure.status >= 500 || outcomeUnknown(error);
};

export function useOrderPlacement(family: 'diagnostic' | 'referral', patientId: string, encounterId: string | undefined,
    open: boolean, owns: () => boolean = () => true) {
    const auth = useAuthServiceContext();
    const writeAccess = useVisitNoteWriteAccess();
    const paused = writeAccess?.allowed === false;
    const key = JSON.stringify([family, auth.currentUser?.fhir?.id,
        auth.currentOrganization?.id ?? auth.wpOrganization?.current?.id, auth.userRole, patientId, encounterId]);
    const opening = useRef({ key, open });
    if (opening.current.key !== key || opening.current.open !== open) opening.current = { key, open };
    const ours = opening.current;
    const isCurrent = () => open && opening.current === ours && owns();
    const ownEntry = useOwnEntryAnswer(open ? key : undefined, undefined, true, OWN_ENTRY_PRODUCERS.ServiceRequest);
    const scope = useSaveScope(open ? key : undefined);
    const held = useSyncExternalStore(subscribe, () => sentOrders.has(key));
    const preparing = useRef<object>();
    const place = async <T,>(send: (transport: SaveTransport, source: EntrySource | undefined) => Promise<T>): Promise<T> => {
        if (!open || !isCurrent() || preparing.current === ours || sentOrders.has(key)) throw new SaveRetiredError();
        writeAccess?.admit();
        const operation = scope.start();
        const source = ownEntry.source;
        const sent = {};
        let didSend = false;
        preparing.current = ours;
        const transport = withVisitNoteTransport({
            ...operation.transport,
            admit: () => {
                operation.admit();
                if (!isCurrent()) throw new SaveRetiredError();
            },
            onSend: () => {
                didSend = true;
                sentOrders.set(key, sent);
                notify();
            },
        }, writeAccess);
        try {
            const answer = await operation.step(() => send(transport, source), true);
            transport.admit('answer');
            if (sentOrders.get(key) === sent) { sentOrders.delete(key); notify(); }
            ownEntry.clear();
            return answer;
        } catch (error) {
            const uncertain = didSend && (orderOutcomeUnknown(error) || isSaveRetired(error) || operation.transport.signal.aborted);
            if (!uncertain && sentOrders.get(key) === sent) { sentOrders.delete(key); notify(); }
            if (!didSend && isSaveTimedOut(error)) throw new SaveTimedOutError(false);
            throw error;
        } finally {
            if (preparing.current === ours) preparing.current = undefined;
            operation.retire();
        }
    };
    return { ownEntry, held, paused, place, isCurrent, owner: key };
}
