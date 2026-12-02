import type { Appointment, Encounter, PractitionerRole } from 'fhir/r4';
import type { ClinicalTier } from '../../../utils/roleTier';
import { visitFor, visitState } from '../../../utils/visitState';

// Local copy (keeps this module dependency-free - the receptionist's copy lives in a React-coupled hook file).
const getAppointmentPatientId = (appointment: Appointment): string | undefined =>
  appointment.participant
    ?.find((p) => p.actor?.reference?.startsWith('Patient/'))
    ?.actor?.reference?.split('/')[1];

export type QueueStatus =
  | 'in-progress' | 'onleave' | 'triaged' | 'arrived' | 'scheduled' | 'finished';
export type BucketKey =
  | 'in-progress' | 'ready' | 'later' | 'seen' | 'to-room' | 'roomed' | 'with-provider';

export interface QueueItem {
  key: string;              // stable react key
  patientId: string;
  patientName?: string;
  appointment?: Appointment;
  encounter?: Encounter;
  status: QueueStatus;
  reason?: string;
  room?: string;            // Encounter.location room (Slice 2); undefined in S1
  atISO?: string;           // appointment.start or encounter.period.start
}

const ENCOUNTER_STATUS_TO_QUEUE: Record<string, QueueStatus> = {
  'in-progress': 'in-progress',
  onleave: 'onleave',
  triaged: 'triaged',
  arrived: 'arrived',
  finished: 'finished',
};

// The encounter is the source of truth for status; an appointment with no encounter is 'scheduled'.
export const deriveStatus = (_appointment?: Appointment, encounter?: Encounter): QueueStatus => {
  if (encounter?.status && ENCOUNTER_STATUS_TO_QUEUE[encounter.status]) {
    return ENCOUNTER_STATUS_TO_QUEUE[encounter.status];
  }
  return 'scheduled';
};

// A room is not readiness: an arrived patient with a room is Roomed until someone marks them ready. Where the
// practice uses rooms, a patient marked ready without one still waits for a room; elsewhere ready is Prepared.
export const statusToBucket = (status: QueueStatus, tier: ClinicalTier = 'provider', hasRoom = false, rooming = true): BucketKey => {
  if (tier === 'support') {
    if (status === 'arrived') return hasRoom ? 'roomed' : 'to-room';
    if (status === 'triaged') return hasRoom || !rooming ? 'roomed' : 'to-room';
    if (status === 'in-progress' || status === 'onleave') return 'with-provider';
    if (status === 'finished') return 'seen';
    return 'later';
  }
  if (status === 'in-progress' || status === 'onleave') return 'in-progress';
  if (status === 'arrived' || status === 'triaged') return 'ready';
  if (status === 'finished') return 'seen';
  return 'later';
};

/** Today's booking can be complete while its encounter is still open for documentation. */
export const dayBucketFor = (item: QueueItem, tier: ClinicalTier, rooming = true): BucketKey =>
  item.appointment?.status === 'fulfilled' ? 'seen' : statusToBucket(item.status, tier, encounterHasRoom(item.encounter), rooming);

export const completedBeforeCare = (item: QueueItem): boolean =>
  item.appointment?.status === 'fulfilled'
    && (item.status === 'scheduled' || item.status === 'arrived' || item.status === 'triaged');

export const practitionerReferenceSet = (
  practitionerId: string,
  practitionerRoleIds: string[] = [],
): Set<string> => new Set<string>([
  `Practitioner/${practitionerId}`,
  ...practitionerRoleIds.map((id) => `PractitionerRole/${id}`),
]);

export const appointmentMatchesPractitioner = (
  appointment: Appointment,
  refs: Set<string>,
): boolean => Boolean(appointment.participant?.some(
  (p) => p.actor?.reference && refs.has(p.actor.reference),
));

/**
 * Rooming staff room the practice's patients, not their own, so their day is the practice's visits: those
 * at one of the user's locations when their roles name any, and those that name no location at all.
 */
export const appointmentAtLocations = (
  appointment: Appointment,
  locationRefs: Set<string>,
): boolean => {
  if (locationRefs.size === 0) return true;
  const named = (appointment.participant ?? [])
    .map((p) => p.actor?.reference)
    .filter((ref): ref is string => Boolean(ref?.startsWith('Location/')));
  return named.length === 0 || named.some((ref) => locationRefs.has(ref));
};

export const encounterMatchesPractitioner = (
  encounter: Encounter,
  refs: Set<string>,
): boolean => Boolean(encounter.participant?.some(
  (p) => p.individual?.reference && refs.has(p.individual.reference),
));

/**
 * The reference HOSTING this encounter, or undefined if it names none: the first participant naming a Practitioner
 * or a PractitionerRole, as every producer writes it. A later participant is never taken in its place.
 */
export const encounterHostReference = (encounter?: Encounter): string | undefined =>
  encounter?.participant
    ?.map((p) => p.individual?.reference)
    .find((ref): ref is string => Boolean(ref?.startsWith('Practitioner/') || ref?.startsWith('PractitionerRole/')));

/**
 * May this practitioner write the CLINICAL note for this encounter?
 *
 * > Spencer, 2026-08-13: *"Only the practitioner hosting the encounter should be using the actual clinical
 * > notes piece, all other practitioners should just have private notes all separate from each other."*
 *
 * The server refuses anyone else, so a visit that names no host is written by nobody here.
 */
const dayEnd = (value: string): number => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) + 86_400_000 : Date.parse(value));

const ORGANIZATION_TAG = 'https://akashichealthrecords.com/fhir/tags/organization';

// Every practice fact the role and visit carry names one practice, as the server's own check requires: the visit's
// provider, the role's organization and each of the role's practice tags. A malformed fact names none.
const practiceFactsAgree = (role: PractitionerRole, encounter: Encounter | undefined): boolean => {
  const references = [encounter?.serviceProvider?.reference, role.organization?.reference].filter((ref) => ref !== undefined);
  const tags = (role.meta?.tag ?? []).filter((tag) => tag.system === ORGANIZATION_TAG).map((tag) => tag.code);
  if (references.some((ref) => !/^Organization\/[^/]+$/.test(ref as string)) || tags.some((code) => !code)) return false;
  return new Set([...references.map((ref) => (ref as string).slice('Organization/'.length)), ...tags]).size <= 1;
};

/** The caller's roles that can host this visit now: in force, theirs, and with no practice fact naming another practice. */
export const hostingRoleIds = (
  roles: PractitionerRole[],
  practitionerId: string | undefined,
  encounter: Encounter | undefined,
  now: Date = new Date(),
): string[] => roles.filter((role) => {
  if (!role.id || role.active === false || role.practitioner?.reference !== `Practitioner/${practitionerId}`) return false;
  if (!practiceFactsAgree(role, encounter)) return false;
  if (role.period?.start && !(Date.parse(role.period.start) <= now.getTime())) return false;
  return !(role.period?.end && !(dayEnd(role.period.end) > now.getTime()));
}).map((role) => role.id as string);

export const mayWriteClinicalNote = (
  encounter: Encounter | undefined,
  practitionerId: string | undefined,
  practitionerRoleIds: string[] = [],
): boolean => {
  const host = encounterHostReference(encounter);
  if (!host || !practitionerId) return false;
  return practitionerReferenceSet(practitionerId, practitionerRoleIds).has(host);
};

/**
 * Awaiting a receptionist's approval: a patient self-booked into an org running review or
 * request-only mode.
 *
 * IT LIVES HERE RATHER THAN IN THE QUEUE MODULE because both need it and the queue module already
 * imports from this one. Defining it there and importing it up would be a cycle.
 */
export const AWAITING_APPROVAL_STATUSES = new Set<Appointment['status']>([
  'pending',
  'proposed',
  'waitlist',
]);

export const encounterAppointmentIds = (encounter: Encounter): string[] =>
  (encounter.appointment ?? [])
    .map((ref) => ref.reference?.split('/')[1])
    .filter((id): id is string => Boolean(id));

// The server creates the check-in's Encounter at this id, and a search lags the write by ~30s.
// `recent` holds check-ins this tab made, which the Appointment search may still report as booked.
export const checkInsToRead = (appointments: Appointment[], encounters: Encounter[], recent: Set<string> = new Set()): string[] => {
  const paired = new Set(encounters.flatMap(encounterAppointmentIds));
  return appointments
    .filter((a) => a.id && !paired.has(a.id) && (a.status === 'arrived' || a.status === 'checked-in' || recent.has(a.id)))
    .map((a) => `checkin-${a.id}`);
};

const encounterPatientId = (encounter: Encounter): string | undefined =>
  encounter.subject?.reference?.split('/')[1];

const appointmentReason = (a?: Appointment): string | undefined =>
  a?.reasonCode?.[0]?.text
  ?? a?.reasonCode?.[0]?.coding?.[0]?.display
  ?? a?.description;

const appointmentPatientName = (a?: Appointment): string | undefined =>
  a?.participant?.find((p) => p.actor?.reference?.startsWith('Patient/'))?.actor?.display;

// The visit's active room assignment, named or not. A clinic site is not a room.
const assignedRoom = (encounter?: Encounter) =>
  (encounter?.location ?? []).find((l) => (l.status ?? 'active') === 'active'
    && Boolean(l.location?.reference)
    && (l.physicalType?.coding ?? []).some((c) => c.code === 'ro'));

/** Whether the visit holds a room: the one rule for the pill, the queue column and the Room action. */
export const encounterHasRoom = (encounter?: Encounter): boolean => Boolean(assignedRoom(encounter));

const encounterRoomLabel = (encounter?: Encounter): string | undefined => assignedRoom(encounter)?.location?.display;

/**
 * Merge today's appointments + active encounters into one queue. An encounter joins only the booking it
 * names, for the same patient (encounter wins for status). Encounters that name no booking on the list
 * stay their own rows (e.g. a walk-in started from the chart). A cancelled, missed or mistaken booking is
 * not live work: it leaves the queue, and so does every encounter that names it, even one held locally.
 */
export const buildQueue = ({
  appointments, encounters, endedAppointments = [],
}: { appointments: Appointment[]; encounters: Encounter[]; endedAppointments?: readonly Appointment[] }): QueueItem[] => {
  const usedEncounterIds = new Set<string>();
  const items: QueueItem[] = [];
  const isEnded = (appointment: Appointment) => visitState(appointment.status) === 'ended';
  const endedIds = new Set([...appointments, ...endedAppointments].filter(isEnded)
    .map((appointment) => appointment.id).filter((id): id is string => Boolean(id)));
  for (const encounter of encounters) {
    if (encounter.id && encounterAppointmentIds(encounter).some((id) => endedIds.has(id))) usedEncounterIds.add(encounter.id);
  }

  for (const appointment of appointments) {
    const patientId = getAppointmentPatientId(appointment);
    if (!patientId || isEnded(appointment)) continue;
    // Only the exact link, for this patient. Matching on the patient alone once put one open visit on
    // every booking that patient held, and a pending booking cannot have been attended at all.
    const linked = appointment.id && !AWAITING_APPROVAL_STATUSES.has(appointment.status)
      ? encounters.filter((encounter) => encounterPatientId(encounter) === patientId
        && encounterAppointmentIds(encounter).includes(appointment.id as string))
      : [];
    linked.forEach((encounter) => { if (encounter.id) usedEncounterIds.add(encounter.id); });
    const encounter = appointment.id ? visitFor(linked, appointment.id) : undefined;
    const status = deriveStatus(appointment, encounter);
    items.push({
      key: appointment.id ?? encounter?.id ?? patientId,
      patientId,
      patientName: appointmentPatientName(appointment),
      appointment,
      encounter,
      status,
      reason: appointmentReason(appointment),
      room: encounterRoomLabel(encounter),
      atISO: appointment.start ?? encounter?.period?.start,
    });
  }

  // Active encounters with no appointment on the schedule (walk-ins).
  for (const encounter of encounters) {
    if (encounter.id && usedEncounterIds.has(encounter.id)) continue;
    const patientId = encounterPatientId(encounter);
    if (!patientId) continue;
    items.push({
      key: encounter.id ?? patientId,
      patientId,
      patientName: encounter.subject?.display,
      encounter,
      status: deriveStatus(undefined, encounter),
      reason: encounter.reasonCode?.[0]?.text,
      room: encounterRoomLabel(encounter),
      atISO: encounter.period?.start,
    });
  }

  return items.sort((a, b) => (a.atISO ?? '').localeCompare(b.atISO ?? ''));
};

/**
 * sub-task 0 - ONE ACTIVE ENCOUNTER AT A TIME.
 *
 * Spencer, 2026-08-05: *"there should only ever be one 'active' encounter at a time even though they may
 * have several with the status of the practitioner coming back to them."* That parked status is `onleave`.
 *
 * Decides whether entering `nextEncounterId` must park the previously-active encounter. Returns the id to
 * demote to `onleave`, or `undefined` when nothing should be written.
 *
 * ONLY `in-progress` is demotable, and that guard is load-bearing: demoting a `finished` encounter would
 * REOPEN a closed visit (a status regression on a completed clinical record, and it trips a fresh care-view
 * anchor). `arrived`/`triaged` were never started, and `onleave` is already parked.
 *
 * "Active" is EXPLICIT STATE, never derived from status. This function is the *consequence* of a switch,
 * not a way to infer which encounter is active - read the active slot for that. Deriving activeness from
 * `status === 'in-progress'` re-creates the ambiguity this exists to remove the moment the data holds two.
 */
export const DEMOTABLE_ACTIVE_STATUS = 'in-progress';

export function planEncounterDemotion(
  previous: Encounter | undefined,
  nextEncounterId: string | undefined,
): { demoteId: string } | undefined {
  if (!previous?.id) return undefined;                       // nothing addressable to PUT
  if (previous.status !== DEMOTABLE_ACTIVE_STATUS) return undefined;
  if (previous.id === nextEncounterId) return undefined;     // re-entering the same one is not a switch
  return { demoteId: previous.id };
}

export type EncounterActionKind =
  | 'start' | 'resume' | 'set-onleave' | 'bring-back' | 'finish' | 'open-chart' | 'preview' | 'reopen'
  | 'room' | 'mark-ready' | 'prepare-video' | 'view-encounter';

export interface ActionDescriptor {
  kind: EncounterActionKind;
  label: string;
  variant: 'go' | 'primary' | 'outline' | 'amber';
  primary: boolean;
}

/**
 * `hasRoom` only affects the triaged label. Mark ready reaches triaged WITHOUT choosing a room, so
 * both paths land here and one of them has no room to change.
 */
// Booking leaves consent pending until the desk checks the patient in; a visit started before that
// opened a note the server refused.
export const NOT_CHECKED_IN_NOTE = 'Not checked in yet. The visit can start once the front desk checks the patient in.';
// A video visit is never checked in at the desk: the server starts it once both are in the call.
export const VIDEO_STARTS_NOTE = 'The video visit starts when you and the patient both join the call.';

/** A desk completion blocks Start and prep actions. An open encounter still owns its note actions. */
export const dayVisitActions = (
  item: QueueItem,
  tier: ClinicalTier,
  rooming = true,
  virtual = false,
): ActionDescriptor[] => completedBeforeCare(item)
  ? [{ kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: true }]
  : availableActions(item.status, tier, encounterHasRoom(item.encounter), rooming, virtual);

export const availableActions = (
  status: QueueStatus,
  tier: ClinicalTier = 'provider',
  hasRoom = false,
  rooming = true,
  virtual = false,
): ActionDescriptor[] => {
  // A practice that does not room patients is never offered a room; Mark ready is the step.
  if (tier === 'support' && !rooming) {
    if (status === 'arrived') {
      return [
        { kind: 'mark-ready', label: 'Mark ready', variant: 'go', primary: true },
        { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
      ];
    }
    if (status === 'triaged') return [{ kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: true }];
  }
  if (tier === 'support') {
    switch (status) {
      // The deck's order: to room is Room patient then Open chart; once roomed, Mark ready then
      // Change room. Rooming records the room only, so Mark ready is still the step to take.
      case 'arrived':
        return hasRoom
          ? [
            { kind: 'mark-ready', label: 'Mark ready', variant: 'outline', primary: true },
            { kind: 'room', label: 'Change room', variant: 'outline', primary: false },
          ]
          : [
            { kind: 'room', label: 'Room patient', variant: 'go', primary: true },
            { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
          ];
      case 'triaged':
        return [
          { kind: 'room', label: hasRoom ? 'Change room' : 'Room patient', variant: 'outline', primary: true },
          { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
        ];
      case 'scheduled':
        return [
          { kind: 'preview', label: 'Preview chart', variant: 'outline', primary: true },
        ];
      case 'in-progress':
      case 'onleave':
        return [
          { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: true },
        ];
      case 'finished':
        return [
          { kind: 'view-encounter', label: 'View visit', variant: 'outline', primary: true },
        ];
      default:
        return [];
    }
  }
  // A virtual visit has no Start: the server starts it once clinician and patient are both in the video.
  if (virtual && (status === 'scheduled' || status === 'arrived' || status === 'triaged')) {
    return [
      { kind: 'prepare-video', label: 'Prepare video visit', variant: 'go', primary: true },
      status === 'scheduled'
        ? { kind: 'preview', label: 'Preview chart', variant: 'outline', primary: false }
        : { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
    ];
  }
  switch (status) {
    case 'in-progress':
      return [
        { kind: 'resume', label: 'Resume documentation', variant: 'primary', primary: true },
        { kind: 'set-onleave', label: 'Put on hold', variant: 'amber', primary: false },
        { kind: 'finish', label: 'Finish visit', variant: 'outline', primary: false },
      ];
    case 'onleave':
      return [
        { kind: 'bring-back', label: 'Bring back in', variant: 'go', primary: true },
        { kind: 'finish', label: 'Finish visit', variant: 'outline', primary: false },
      ];
    case 'triaged':
      return [
        { kind: 'start', label: 'Start visit', variant: 'go', primary: true },
        { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
      ];
    case 'arrived':
      return [
        { kind: 'start', label: 'Start visit', variant: 'go', primary: true },
        { kind: 'open-chart', label: 'Open chart', variant: 'outline', primary: false },
      ];
    case 'scheduled':
      return [
        { kind: 'preview', label: 'Preview chart', variant: 'outline', primary: true },
      ];
    case 'finished':
      return [
        { kind: 'reopen', label: 'Reopen visit', variant: 'go', primary: true },
        { kind: 'open-chart', label: 'View visit', variant: 'outline', primary: false },
      ];
    default:
      return [];
  }
};
