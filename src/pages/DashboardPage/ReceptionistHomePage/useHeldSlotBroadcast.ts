import { useEffect, useRef } from 'react';
import type { Slot } from 'fhir/r4';
import { useWebSocketServiceContext } from '../../../services';
import { holdDelete, holdWrite } from '../../../utils/writeThroughHold';

const SLOT_DELETED = 'com.akashichealthrecords.fhir.slot.deleted';
const SLOT_EVENTS = ['com.akashichealthrecords.fhir.slot.created', 'com.akashichealthrecords.fhir.slot.updated', SLOT_DELETED];

/**
 * A Slot change the server saved, such as the time a confirmed cancellation frees, held over the lagging search as a
 * broadcast appointment is. A refused change is never broadcast, so its time stays as the search shows it.
 */
export function holdBroadcastSlot(cloudEvent: unknown, now = Date.now()): Slot | undefined {
    const event = cloudEvent as { type?: string; data?: Slot } | undefined;
    const slot = event?.data;
    if (slot?.resourceType !== 'Slot' || !slot.id) return undefined;
    if (event?.type === SLOT_DELETED) holdDelete({ resourceType: 'Slot', id: slot.id }, now);
    else holdWrite(slot, now);
    return slot;
}

/** Holds each broadcast Slot change, then tells the open booking form so it reads its times again. */
export function useHeldSlotBroadcast(onChange: (slot: Slot) => void): void {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const latest = useRef(onChange);
    latest.current = onChange;
    useEffect(() => {
        const handle = (cloudEvent: unknown) => {
            const slot = holdBroadcastSlot(cloudEvent);
            if (slot) latest.current(slot);
        };
        SLOT_EVENTS.forEach((type) => subscribe(type, handle));
        return () => SLOT_EVENTS.forEach((type) => unsubscribe(type, handle));
    }, [subscribe, unsubscribe]);
}
