import type { Appointment, Encounter } from 'fhir/r4';
import { endedBookingWords, visitState } from './visitState';

/** The line across the top of a past visit's details: what actually happened to it. */
export const pastAppointmentBand = (status: Appointment['status'] | undefined): string => {
    switch (status) {
        case 'cancelled':
            return 'Appointment cancelled';
        case 'noshow':
            return 'Missed appointment';
        case 'fulfilled':
        case 'arrived':
        case 'checked-in':
            return 'Appointment completed';
        case 'booked':
            return 'Attendance unconfirmed';
        default:
            return 'Past appointment';
    }
};

/**
 * A visit's line once its visit record is read, so it says what the desk and the clinician see. Only staff are
 * told that a cancelled or missed booking has care recorded; the patient keeps the booking's own words.
 * Returns undefined when the visit record adds nothing to the booking.
 */
export const visitBand = (status: Appointment['status'] | undefined, visit: Encounter['status'] | undefined, staff: boolean): string | undefined => {
    const state = visitState(status, visit);
    if (state === 'needs-checking') return staff ? `Seen, but the booking is ${endedBookingWords(status)}. Check which is right.` : undefined;
    if (state === 'in-progress') return 'Visit in progress';
    if (state === 'completed') return 'Appointment completed';
    if (visit && (status === 'arrived' || status === 'checked-in')) return 'Checked in';
    return undefined;
};

/** The patient's own words for why they booked, when they gave any. */
export const bookingReasonOf = (appointment: Appointment): string | undefined =>
    appointment.reasonCode?.map((reason) => reason.text?.trim()).find((text): text is string => Boolean(text));
