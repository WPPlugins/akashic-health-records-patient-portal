import type { PractitionerRole, Schedule } from 'fhir/r4';
import { isOrgWideRole, STAFF_ALL_LOCATIONS_EXTENSION_URL } from '../../../utils/locationAssignments';
import { getScheduleLocationIds } from '../../../utils/scheduleLocations';

const idOf = (reference?: string): string | undefined => reference?.split('/').pop();

/**
 * The locations named on a person's own schedule blocks, or undefined when this reader's schedule list is not the
 * practice's whole list (still loading, failed, or narrowed to their own): an absent block is then no evidence.
 */
export const scheduleLocationIdsFor = (practitionerId: string | undefined, schedules: Schedule[], complete: boolean): string[] | undefined => {
    if (!complete) return undefined;
    if (!practitionerId) return [];
    const own = schedules.filter((s) => (s.actor ?? []).some((a) => a.reference === 'Practitioner/' + practitionerId));
    return [...new Set(own.flatMap(getScheduleLocationIds))];
};

// A role with no location and no stated all-locations mark is placed by the person's schedules, as the staff record is.
export const directoryRoleLocations = (role: PractitionerRole, scheduleLocationIds: string[] | undefined): string[] | 'all' | 'unknown' => {
    const own = (role.location ?? []).map((loc) => idOf(loc.reference)).filter((id): id is string => Boolean(id));
    if (own.length > 0) return own;
    const stated = (role.extension ?? []).some((e) => e.url === STAFF_ALL_LOCATIONS_EXTENSION_URL && e.valueBoolean === true);
    if (stated) return 'all';
    if (scheduleLocationIds === undefined) return 'unknown';
    if (scheduleLocationIds.length > 0) return scheduleLocationIds;
    return isOrgWideRole(role) ? 'all' : [];
};

/** Whether a role is at the chosen location. A role this reader cannot place is at none. */
export const matchesLocationFilter = (role: PractitionerRole, scheduleLocationIds: string[] | undefined, locationFilter: string): boolean => {
    const locations = directoryRoleLocations(role, scheduleLocationIds);
    return locations === 'all' || (locations !== 'unknown' && locations.includes(locationFilter));
};
