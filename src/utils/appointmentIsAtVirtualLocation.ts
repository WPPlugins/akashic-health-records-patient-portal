import type { Appointment, Location } from 'fhir/r4';
import { appointmentLocationId } from './appointmentDirections';
import { isVirtualLocation } from './roomLocation';

export const appointmentIsAtVirtualLocation = (appointment: Appointment, locations: readonly Location[]): boolean => {
    const id = appointmentLocationId(appointment);
    const location = id ? locations.find(candidate => candidate.id === id) : undefined;
    return Boolean(location && isVirtualLocation(location));
};
