import type { Appointment, Location, Reference } from "fhir/r4";
import { isVirtualLocation } from "./roomLocation";

export const APPOINTMENT_LOCATION_NOT_LISTED = "Location not listed";
export const APPOINTMENT_LOCATION_CHECKING = "Checking location…";

// FHIR R4 has no `Appointment.location` element - the site rides in `participant[].actor` as a
// `Location/<id>` reference, next to the Practitioner, PractitionerRole and Patient actors. The
// patient-facing appointment cards used to ignore it entirely and print the logged-in
// organization's name in the location slot, so an appointment booked at "West Burlington Hospital"
// displayed as "Great River Health Center" (the org). The data was always correct; nothing read it.
//
// This matters beyond tidiness now that a telehealth visit IS a Location: showing the
// org there would tell a patient booked into a Video Visit to attend a physical building.

export const VIDEO_VISIT_LABEL = "Video visit";

/** The `Location/...` participant on an appointment, if it has one. */
const findLocationParticipant = (appointment: Appointment) =>
  appointment.participant?.find((participant) =>
    // Anchored on the prefix on purpose. The sibling practitioner lookup in these cards matches with
    // `reference.includes("Practitioner")`; copying that here would let any reference that merely
    // CONTAINS "Location" win.
    participant.actor?.reference?.startsWith("Location/"),
  );

/** Patient-facing label for a location reference and its matching record, when available. */
export const getAppointmentLocationDisplay = (
  locationRef: Reference | undefined,
  locations: readonly Location[] = [],
): string | undefined => {
  const id = locationRef?.reference?.split("/")[1];
  const location = id ? locations.find((candidate) => candidate.id === id) : undefined;
  if (location && isVirtualLocation(location)) return VIDEO_VISIT_LABEL;

  const display = locationRef?.display?.trim();
  // Older appointments can be displayed before the matching Location record is available.
  if (!location && display && /^video visits?$/i.test(display)) return VIDEO_VISIT_LABEL;
  return display || location?.name?.trim() || undefined;
};

/** Names the appointment's location, falling back to its practice when needed. */
export const getAppointmentLocationName = (
  appointment: Appointment,
  organizationName: string | undefined,
  locations: readonly Location[] = [],
): string => getAppointmentLocationDisplay(findLocationParticipant(appointment)?.actor, locations)
  ?? organizationName?.trim()
  ?? "";
