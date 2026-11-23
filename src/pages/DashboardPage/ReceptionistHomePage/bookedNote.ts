import type { Appointment } from 'fhir/r4';

const STILL_BOOKED: readonly string[] = ['proposed', 'pending', 'booked'];

/**
 * The "Booked ..." note after an answer about one visit: gone once that visit is removed or has moved past
 * booked (checked in, cancelled, seen). Any other visit, or a read that never mentions this one, leaves it.
 */
export const bookedNoteAfter = <T extends Pick<Appointment, 'id'>>(
    current: T | undefined,
    appointment: Pick<Appointment, 'id' | 'status'>,
    removed = false,
): T | undefined =>
    current?.id && current.id === appointment.id && (removed || !STILL_BOOKED.includes(appointment.status))
        ? undefined
        : current;
