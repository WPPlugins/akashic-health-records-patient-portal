import type { Appointment, Location } from 'fhir/r4';

export const ALL_LOCATIONS_KEY = 'all-locations';

/** The `Location/<id>` ids an appointment names as participants. */
const locationIdsOf = (appointment: Appointment): string[] =>
    (appointment.participant ?? [])
        .map((participant) => participant.actor?.reference)
        .filter((reference): reference is string => Boolean(reference?.startsWith('Location/')))
        .map((reference) => reference.slice('Location/'.length));

/** No location chosen means no filter. */
export const filterAppointmentsToLocation = (
    appointments: Appointment[],
    locationId: string | undefined,
): Appointment[] =>
    locationId
        ? appointments.filter((appointment) => locationIdsOf(appointment).includes(locationId))
        : appointments;

export interface LocationFilterOption {
    key: string;
    name: string;
}

/** "All locations" first, then the practice's named, non-inactive locations by name. */
export const locationFilterOptions = (locations: Location[]): LocationFilterOption[] => [
    { key: ALL_LOCATIONS_KEY, name: 'All locations' },
    ...locations
        .filter((location): location is Location & { id: string } =>
            Boolean(location.id) && location.status !== 'inactive' && Boolean(location.name?.trim()))
        .map((location) => ({ key: location.id, name: (location.name as string).trim() }))
        .sort((left, right) => left.name.localeCompare(right.name)),
];
