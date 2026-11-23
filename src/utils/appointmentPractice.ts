import type { Appointment, Location, Organization, Reference } from "fhir/r4";
import type { PractitionerWithRoles } from "../services/PractitionerService.tsx";
import { appointmentClinicianOrgRef, appointmentOrgRef, participantActor } from "./patientOrganizations";
import { appointmentLocationId } from "./appointmentDirections";
import { isVirtualLocation } from "./roomLocation";
import { locationTimeZoneOf } from "./practiceTimezone";
import { ORGANIZATION_TAG_SYSTEM } from "./carePlanAuthorship";

// A patient can book at several practices, so each appointment names its own; the portal's
// practice is never a stand-in for one the record does not prove.

const organizationIdOf = (reference?: string): string | undefined =>
  reference?.startsWith("Organization/") ? reference.slice("Organization/".length) || undefined : undefined;

/** The appointment's site from the loaded Locations, or undefined when it names none we hold. */
const siteOf = (appointment: Appointment, locations: readonly Location[]): Location | undefined => {
  const locationId = appointmentLocationId(appointment);
  return locationId ? locations.find((candidate) => candidate.id === locationId) : undefined;
};

/** The recorded practice wins. Patient callers pass their complete linked rosters for person-only inference. */
export const appointmentPracticeRef = (
  appointment: Appointment,
  practitioners: readonly PractitionerWithRoles[],
  locations: readonly Location[],
  legacyClinicians?: readonly PractitionerWithRoles[],
): Reference | undefined => {
  const managing = siteOf(appointment, locations)?.managingOrganization;
  const named = participantActor(appointment, "Organization");
  const recorded = organizationIdOf(managing?.reference) ? managing : named;
  const recordedId = organizationIdOf(recorded?.reference);
  const requireBookedRole = Boolean(participantActor(appointment, "PractitionerRole"));
  if (recorded && recordedId) {
    if (recorded.display?.trim()) return recorded;
    const clinicianPractice = appointmentClinicianOrgRef(appointment, practitioners, { requireBookedRole, practiceId: recordedId });
    const display = clinicianPractice?.display?.trim();
    return display && organizationIdOf(clinicianPractice?.reference) === recordedId ? { ...recorded, display } : recorded;
  }

  const owner = appointmentOwningPracticeId(appointment);
  if (owner) {
    const clinicianPractice = appointmentClinicianOrgRef(appointment, practitioners, { requireBookedRole, practiceId: owner });
    return organizationIdOf(clinicianPractice?.reference) === owner ? clinicianPractice : { reference: `Organization/${owner}` };
  }
  if (legacyClinicians === undefined) return appointmentOrgRef(appointment, practitioners);
  const booked = appointmentClinicianOrgRef(appointment, practitioners, { requireBookedRole: true });
  return booked?.reference || booked?.display ? booked : appointmentOrgRef(appointment, legacyClinicians);
};

export const appointmentPracticeId = (
  appointment: Appointment,
  practitioners: readonly PractitionerWithRoles[],
  locations: readonly Location[],
  legacyClinicians?: readonly PractitionerWithRoles[],
): string | undefined => organizationIdOf(appointmentPracticeRef(appointment, practitioners, locations, legacyClinicians)?.reference);

export type AppointmentPractice = { organization?: Organization; zone: string | null };

/**
 * The practice and clock one appointment is proven to belong to. The clock is its physical site's,
 * else its practice's (primary location, then organization); a virtual room has no clock of its own.
 * Anything unproven or still being read comes back empty.
 */
export const appointmentPractice = (
  appointment: Appointment,
  known: {
    practitioners: readonly PractitionerWithRoles[];
    locations: readonly Location[];
    organizations: readonly Organization[];
    legacyClinicians?: readonly PractitionerWithRoles[];
    zoneOf: (organizationId: string) => string | null;
  },
): AppointmentPractice => {
  const reference = appointmentPracticeRef(appointment, known.practitioners, known.locations, known.legacyClinicians);
  const id = organizationIdOf(reference?.reference);
  const display = reference?.display?.trim();
  const matching = id ? known.organizations.filter((candidate) => candidate.id === id) : [];
  const loaded = matching.find((candidate) => candidate.name?.trim()) ?? matching[0];
  const organization: Organization | undefined = display && !loaded?.name?.trim()
    ? { ...(loaded ?? { resourceType: "Organization", ...(id ? { id } : {}) }), name: display }
    : loaded;

  const site = siteOf(appointment, known.locations);
  const siteZone = site && !isVirtualLocation(site) ? locationTimeZoneOf(site) : null;
  return { organization, zone: siteZone ?? (id ? known.zoneOf(id) : null) };
};

/**
 * Whether a visit is at this practice: by the practice the server stamped on the booking, else by its site or
 * clinician. A visit at another practice never stands in for one here, so booking here never waits on it.
 */
export const appointmentIsAtPractice = (
  appointment: Appointment,
  practiceId: string,
  practitioners: readonly PractitionerWithRoles[],
  locations: readonly Location[],
  legacyClinicians?: readonly PractitionerWithRoles[],
): boolean => (appointmentOwningPracticeId(appointment) ?? appointmentPracticeId(appointment, practitioners, locations, legacyClinicians)) === practiceId;

/**
 * The practice that owns the visit, for a WRITE: the one practice tag the server stamped on the booking.
 * Never the site's manager, a participant or the portal's practice, which can name another. Missing, or two
 * different stamps, is no owner.
 */
export const appointmentOwningPracticeId = (appointment: Appointment): string | undefined => {
  const owners = new Set((appointment.meta?.tag ?? [])
    .filter((tag) => tag.system === ORGANIZATION_TAG_SYSTEM && tag.code)
    .map((tag) => tag.code as string));
  return owners.size === 1 ? [...owners][0] : undefined;
};
