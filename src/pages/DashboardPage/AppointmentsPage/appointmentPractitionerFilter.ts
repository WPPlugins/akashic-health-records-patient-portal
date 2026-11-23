import type { Appointment, Schedule } from 'fhir/r4';

/**
 * Which appointments belong to the practitioner chosen in the Appointments filter.
 *
 * Matches on the PERSON, not the selected schedule id, for two reasons: a practitioner holds one
 * schedule per site, so a schedule-id compare would hide their day everywhere else; and an appointment
 * with no slot has no schedule at all, which is the population the page's org-wide fetch exists for.
 *
 * An appointment naming nobody is excluded when a filter is applied - fail closed, on a screen a
 * clinician reads as their own day. With no selection the predicate is never consulted, so the front
 * desk still sees the whole practice.
 */

export interface PractitionerSelection {
    /** `Practitioner/{id}` - the human. */
    practitionerId?: string;
    /**
 * EVERY `PractitionerRole/{id}` this selection covers - the hats, plural.
 *
 * One human can hold more than one role at one organization, and the filter's own list now shows
 * them ONCE. Carrying a single role id would then quietly drop any appointment written against the
 * OTHER one: appointments are recorded against either shape, so a person merged in the dropdown and
 * matched on one hat loses half their day and the screen still looks right.
 */
    practitionerRoleIds?: string[];
}

const referenceIds = (appointment: Appointment): { practitionerIds: string[]; roleIds: string[] } => {
    const practitionerIds: string[] = [];
    const roleIds: string[] = [];

    for (const participant of appointment.participant ?? []) {
        const reference = participant.actor?.reference;
        if (!reference) continue;

        if (reference.startsWith('Practitioner/')) {
            practitionerIds.push(reference.slice('Practitioner/'.length));
        } else if (reference.startsWith('PractitionerRole/')) {
            roleIds.push(reference.slice('PractitionerRole/'.length));
        }
    }

    return { practitionerIds, roleIds };
};

/**
 * Both participant shapes count: some paths write a PractitionerRole participant, others a bare
 * Practitioner. A filter accepting only one would drop real appointments while looking like it worked.
 */
export const appointmentNamesPractitioner = (
    appointment: Appointment,
    selection: PractitionerSelection,
): boolean => {
    const { practitionerId } = selection;
    const selectedRoleIds = selection.practitionerRoleIds ?? [];
    if (!practitionerId && selectedRoleIds.length === 0) return false;

    const { practitionerIds, roleIds } = referenceIds(appointment);

    return (
        (Boolean(practitionerId) && practitionerIds.includes(practitionerId as string))
        || selectedRoleIds.some((roleId) => roleIds.includes(roleId))
    );
};

/**
 * The person a selected schedule belongs to, read off `Schedule.actor` - the same reference the page's
 * `findScheduleForAppointment` matches on, and it costs no React dependency. Returns both ids when the
 * schedule names both.
 */
export const schedulesActorSelection = (schedules: Schedule[]): PractitionerSelection => {
    const selection: PractitionerSelection = {};
    const roleIds: string[] = [];

    for (const schedule of schedules) {
        for (const actor of schedule.actor ?? []) {
            const reference = actor.reference;
            if (!reference) continue;

            if (!selection.practitionerId && reference.startsWith('Practitioner/')) {
                selection.practitionerId = reference.slice('Practitioner/'.length);
            } else if (reference.startsWith('PractitionerRole/')) {
                const roleId = reference.slice('PractitionerRole/'.length);
                // EVERY role, deduplicated. The whole reason this takes a list is that one person's
                // schedules can name different hats, and an appointment recorded against the one this
                // dropped would vanish from their day.
                if (roleId && !roleIds.includes(roleId)) roleIds.push(roleId);
            }
        }
    }

    if (roleIds.length > 0) selection.practitionerRoleIds = roleIds;

    return selection;
};

/** One schedule, expressed through the plural reader so there is only ever one definition of this. */
export const scheduleActorSelection = (schedule: Schedule): PractitionerSelection =>
    schedulesActorSelection([schedule]);

/**
 * WHICH PERSON A SCHEDULE BELONGS TO, as a key the option list can group on.
 *
 * The human first, because that is what "one human is one account" means and it is what makes two rows
 * for one doctor collapse. The role second, for a schedule that names only a hat.
 *
 * -> AND A SCHEDULE THAT NAMES NEITHER GETS ITS OWN KEY. Grouping those together would merge unrelated
 * schedules under one row and hide exactly the data problem somebody needs to see - the card that asked
 * for this said so: do not deduplicate the display over a data problem.
 */
export const schedulePersonKey = (schedule: Schedule & { id: string }): string => {
    const { practitionerId, practitionerRoleIds } = scheduleActorSelection(schedule);

    if (practitionerId) return `Practitioner/${practitionerId}`;
    if (practitionerRoleIds && practitionerRoleIds[0]) return `PractitionerRole/${practitionerRoleIds[0]}`;

    return `Schedule/${schedule.id}`;
};

/**
 * One entry per PERSON, from a list that has one per schedule.
 *
 * Order is preserved by first appearance, so a caller that sorted its input keeps that order.
 */
export const groupSchedulesByPerson = <T extends Schedule & { id: string }>(schedules: T[]): T[][] => {
    const byKey = new Map<string, T[]>();
    const order: string[] = [];

    for (const schedule of schedules) {
        const key = schedulePersonKey(schedule);
        if (!byKey.has(key)) {
            byKey.set(key, []);
            order.push(key);
        }
        byKey.get(key)!.push(schedule);
    }

    return order.map((key) => byKey.get(key)!);
};

/** No selection means no filter: the front desk's job is the whole practice's day. */
export const filterAppointmentsToPractitioner = (
    appointments: Appointment[],
    selection: PractitionerSelection | undefined,
): Appointment[] => {
    if (!selection || (!selection.practitionerId && (selection.practitionerRoleIds ?? []).length === 0)) {
        return appointments;
    }

    return appointments.filter((appointment) => appointmentNamesPractitioner(appointment, selection));
};
