import { useEffect, useRef } from 'react';
import type { Slot } from 'fhir/r4';
import { useWebSocketServiceContext } from '../../../services';
import { readSlotBroadcast, SLOT_EVENTS } from '../../../utils/booking/slotBroadcast';

/** Tells the open booking form when the socket has received a Slot change. */
export function useHeldSlotBroadcast(onChange: (slot: Slot) => void): void {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const latest = useRef(onChange);
    latest.current = onChange;
    useEffect(() => {
        const handle = (cloudEvent: unknown) => {
            const slot = readSlotBroadcast(cloudEvent);
            if (slot) latest.current(slot);
        };
        SLOT_EVENTS.forEach((type) => subscribe(type, handle));
        return () => SLOT_EVENTS.forEach((type) => unsubscribe(type, handle));
    }, [subscribe, unsubscribe]);
}
