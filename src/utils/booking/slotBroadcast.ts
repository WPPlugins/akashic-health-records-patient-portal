import type { Slot } from 'fhir/r4';
import { holdDelete, holdWrite } from '../writeThroughHold';

const SLOT_DELETED = 'com.akashichealthrecords.fhir.slot.deleted';
export const SLOT_EVENTS = ['com.akashichealthrecords.fhir.slot.created', 'com.akashichealthrecords.fhir.slot.updated', SLOT_DELETED];

export function readSlotBroadcast(cloudEvent: unknown): Slot | undefined {
    const slot = (cloudEvent as { data?: Slot } | undefined)?.data;
    return slot?.resourceType === 'Slot' && slot.id ? slot : undefined;
}

/** Keep confirmed Slot changes for a booking form that opens before the search catches up. */
export function holdSlotBroadcast(action: string, cloudEvent: unknown): void {
    if (!SLOT_EVENTS.includes(action) || (cloudEvent as { type?: unknown } | undefined)?.type !== action) return;
    const slot = readSlotBroadcast(cloudEvent);
    if (!slot) return;
    if (action === SLOT_DELETED) holdDelete(slot);
    else holdWrite(slot);
}
