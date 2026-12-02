import { dayKeyOf, visitRowWhen, type RecordEvent } from './patientRecordStream';

// Several visits can fall on one day with the same clinician; the time is what tells them apart.
export const visitTimeOf = (event: Pick<RecordEvent, 'kind' | 'when'>): string | undefined => {
    if (event.kind !== 'visit' || !event.when || !event.when.includes('T')) return undefined;
    const at = new Date(event.when);
    return Number.isNaN(at.getTime()) ? undefined : at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};

export const visitRowTimes = (event: RecordEvent) => {
    const bookedTime = visitTimeOf({ kind: event.kind, when: event.bookedStart });
    const bookedOnAnotherDay = bookedTime && dayKeyOf(event.bookedStart) !== dayKeyOf(event.when);
    return {
        time: visitTimeOf({ kind: event.kind, when: visitRowWhen(event) }),
        otherDayBooking: bookedOnAnotherDay && event.bookedStart
            ? `Booked ${new Date(event.bookedStart).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} at ${bookedTime}`
            : undefined,
    };
};
