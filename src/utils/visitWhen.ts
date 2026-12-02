import type { Appointment, Encounter } from 'fhir/r4';
import { referenceTarget } from './referenceTarget';

export type AppointmentStartOf = (reference: string | undefined) => string | undefined;

/** Looks up a booked start by "Appointment/<id>", for visits whose own record carries no time. */
export const appointmentStartOf = (appointments: readonly Appointment[] | undefined): AppointmentStartOf => {
    const starts = new Map<string, string>((appointments ?? []).flatMap((appointment) =>
        appointment.id && appointment.start ? [[appointment.id, appointment.start] as const] : []));
    return (reference) => {
        const id = referenceTarget(reference, 'Appointment')?.id;
        return id ? starts.get(id) : undefined;
    };
};

/**
 * When the visit was: care began, else the latest check-in, else its booked start. The last covers visits checked
 * in before check-in recorded its time; a visit checked in but not started has no period.
 */
export const visitWhen = (encounter: Encounter, startOf?: AppointmentStartOf): string | undefined =>
    encounter.period?.start
    ?? [...(encounter.statusHistory ?? [])].reverse().find((entry) => entry.status === "arrived" && entry.period?.start)?.period?.start
    ?? (startOf ? (encounter.appointment ?? []).map((link) => startOf(link.reference)).find(Boolean) : undefined);
