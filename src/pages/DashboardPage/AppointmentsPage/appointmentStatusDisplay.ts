import type { Appointment, Encounter } from 'fhir/r4';
import { getAppointmentArrivalTimeliness } from '../ReceptionistHomePage/receptionistAppointmentStatus.ts';
import { endedBookingWords, visitState } from '../../../utils/visitState';
import type { VisitStatusCheck } from '../../../hooks/useVisitRecords';

export type AppointmentStatusDisplay = {
    key: string;
    label: string;
};

/** A booking's words on the schedule, with its visit record's status when one has been read. */
export const getAppointmentStatusDisplay = (
    appointment: Appointment,
    visit?: Encounter['status'],
    check?: VisitStatusCheck,
): AppointmentStatusDisplay => {
    // The visit record outranks the booking once care is recorded, as on every other screen.
    const state = visitState(appointment.status, visit);
    if (state === 'needs-checking') return { key: 'needs-checking', label: 'Seen, but ' + endedBookingWords(appointment.status) };
    if (state === 'completed') return { key: 'fulfilled', label: 'Completed' };
    if (state === 'in-progress') {
        return { key: getAppointmentArrivalTimeliness(appointment) === 'late' ? 'arrived-late' : 'arrived-on-time', label: 'In progress' };
    }
    switch (appointment.status) {
        case 'booked':
            if (check === 'checking') return { key: 'unknown', label: 'Checking visit status…' };
            if (check === 'unavailable') return { key: 'unknown', label: 'Visit status unavailable' };
            return { key: 'booked', label: 'Booked' };
        case 'arrived': {
            const timeliness = getAppointmentArrivalTimeliness(appointment);
            return timeliness === 'late'
                ? { key: 'arrived-late', label: 'Checked in — late' }
                : { key: 'arrived-on-time', label: 'Checked in — on time' };
        }
        case 'cancelled':
            return { key: 'cancelled', label: 'Cancelled' };
        case 'noshow':
            return { key: 'no-show', label: 'No Show' };
        case 'checked-in':
            return { key: 'checked-in', label: 'Checked In' };
        // - "Completed", the word the receptionist's own status control and the appointment
        // details dialog both use. `Fulfilled` was FHIR's term leaking onto a staff screen, and a third
        // spelling of one status is how two people describing the same appointment disagree.
        case 'fulfilled':
            return { key: 'fulfilled', label: 'Completed' };
        case 'pending':
            return { key: 'pending', label: 'Requested' };
        case 'proposed':
            return { key: 'proposed', label: 'Requested' };
        case 'waitlist':
            return { key: 'waitlisted', label: 'Waitlisted' };
        case 'entered-in-error':
            return { key: 'entered-in-error', label: 'Entered in Error' };
        default:
            return { key: 'unknown', label: 'Unknown' };
    }
};
