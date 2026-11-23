import type { Appointment, Bundle, Slot } from 'fhir/r4';

export function groupBoardAppointmentsBySchedule(
    bundle: Bundle<Slot | Appointment>,
    scheduleIds: string[],
): Map<string, Appointment[]> | undefined {
    if (bundle.resourceType !== 'Bundle' || bundle.type !== 'searchset') return undefined;

    const scheduleByReference = new Map(scheduleIds.map(id => [`Schedule/${id}`, id]));
    const appointments = new Map<string, Appointment[]>(scheduleIds.map(id => [id, []]));
    const slotSchedule = new Map<string, string>();
    for (const { resource } of bundle.entry ?? []) {
        if (resource?.resourceType !== 'Slot') continue;
        const id = scheduleByReference.get(resource.schedule?.reference ?? '');
        if (!id || !resource.id) return undefined;
        slotSchedule.set(`Slot/${resource.id}`, id);
    }

    for (const { resource } of bundle.entry ?? []) {
        if (resource?.resourceType === 'Slot') continue;
        if (resource?.resourceType !== 'Appointment') return undefined;
        const matched = new Set<string>();
        for (const slot of resource.slot ?? []) {
            const id = slotSchedule.get(slot.reference ?? '');
            if (id) matched.add(id);
        }
        if (matched.size === 0) return undefined;
        for (const id of matched) appointments.get(id)?.push(resource);
    }
    return appointments;
}
