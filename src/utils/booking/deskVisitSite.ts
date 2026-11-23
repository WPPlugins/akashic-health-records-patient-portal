import type { AppointmentParticipant, Location, PractitionerRole, Reference, Schedule } from 'fhir/r4';
import { isSiteLocation } from '../roomLocation';
import { getScheduleLocationReferences, scheduleHasOwnHours } from '../scheduleLocations';
import { firstPhysicalSite } from './physicalSite';
import { resolveBookingLocationRef, withLocationDisplay } from './bookingAppointmentLocation';

const idOf = (ref: Reference): string | undefined => ref.reference?.split('/').pop() || undefined;

/** Only a legacy block derives its locations from the clinician's role. */
export const deskScheduleLocationRefs = (schedule: Schedule, role?: PractitionerRole): Reference[] => {
    const actors = getScheduleLocationReferences(schedule);
    return actors.length || scheduleHasOwnHours(schedule) ? actors : role?.location ?? [];
};

/** An explicitly chosen All locations block carries a site only if the desk chose a physical one. */
export const siteForChosenBlock = (
    bookedSite: string | undefined,
    blockRefs: readonly Reference[],
    locations: Location[],
    filteredSite: string,
): string => {
    const blockSites = blockRefs.map(idOf).filter((id): id is string => Boolean(id));
    if (blockSites.length === 0) {
        return locations.some((location) => location.id === filteredSite && isSiteLocation(location)) ? filteredSite : '';
    }
    if (blockSites.includes(filteredSite)) return filteredSite;
    if (bookedSite && blockSites.includes(bookedSite)) return bookedSite;
    return firstPhysicalSite([...blockRefs], locations)?.id ?? blockSites[0];
};

/** Where shows the block's first site as its default option; choosing it records that site, not "any". */
export const siteForWhere = (value: string, defaultValue: string, options: readonly { id: string }[]): string =>
    value === defaultValue ? options[0]?.id ?? '' : value;

/**
 * The Location a desk booking records. The slot's block decides first, then a physical site
 * chosen for an All locations block.
 */
export const deskBookingLocation = (
    blockRefs: readonly Reference[],
    chosenSite: string,
    role: PractitionerRole | null | undefined,
    locations: Location[],
): Reference | undefined => {
    const blockLocation = resolveBookingLocationRef(blockRefs, chosenSite || undefined);
    if (blockLocation) return withLocationDisplay(blockLocation, locations);
    const chosen = chosenSite ? locations.find((loc) => loc.id === chosenSite && isSiteLocation(loc)) : undefined;
    if (!chosen?.id) return undefined;
    const roleLocation = role?.location?.find((location) => idOf(location) === chosen.id);
    return withLocationDisplay(roleLocation ?? { reference: `Location/${chosen.id}` }, locations);
};

/** An explicit move with no resolved site clears Location participants. Other participants stay in place. */
export const replaceDeskVisitLocation = (
    participants: AppointmentParticipant[],
    location: Reference | undefined,
): AppointmentParticipant[] => {
    const matching = location?.reference
        ? participants.find((participant) => participant.actor?.reference === location.reference)
        : undefined;
    const next = participants.filter((participant) =>
        participant === matching || !participant.actor?.reference?.startsWith('Location/'));
    if (location?.reference && !matching) next.push({ actor: location, status: 'accepted' });
    return next;
};
