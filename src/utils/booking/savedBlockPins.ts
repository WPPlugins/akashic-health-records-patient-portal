import type { Appointment, Schedule } from "fhir/r4";

/** The block an edit saved a visit on, held for the slots it was saved with until a read of those slots agrees. */
export interface SavedBlockPin {
    slots: string;
    schedule: Schedule;
}

export type SavedBlockPins = Record<string, SavedBlockPin>;

const slotsOf = (appointment: Appointment): string =>
    (appointment.slot ?? []).map((slot) => slot.reference ?? "").sort().join(",");

export const pinSavedBlock = (pins: SavedBlockPins, appointment: Appointment, schedule: Schedule): SavedBlockPins =>
    appointment.id ? { ...pins, [appointment.id]: { slots: slotsOf(appointment), schedule } } : pins;

/** The saved block while the visit still sits on the slots it was saved with; otherwise what the last read found. */
export const savedBlockFor = (
    pins: SavedBlockPins,
    appointment: Appointment | undefined,
    loaded: Schedule | undefined,
): Schedule | undefined => {
    const pin = appointment?.id ? pins[appointment.id] : undefined;
    return pin && pin.slots === slotsOf(appointment as Appointment) ? pin.schedule : loaded;
};

/** What a read found for a visit: the block it filed the visit under, and the visit as that read saw it. */
export interface LoadedBlock {
    scheduleId?: string;
    appointment?: Appointment;
}

/** Drops each pin a read has caught up with, on the same block and the same slots, so later reads speak for the visit again. */
export const confirmedPins = (pins: SavedBlockPins, loaded: (appointmentId: string) => LoadedBlock | undefined): SavedBlockPins => {
    const kept = Object.entries(pins).filter(([id, pin]) => {
        const read = loaded(id);
        return !(read?.appointment && read.scheduleId === pin.schedule.id && slotsOf(read.appointment) === pin.slots);
    });
    return kept.length === Object.keys(pins).length ? pins : Object.fromEntries(kept);
};
