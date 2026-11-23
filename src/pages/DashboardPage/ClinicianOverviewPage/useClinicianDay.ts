import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Encounter } from 'fhir/r4';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useAppointmentServiceContext } from '../../../services/AppointmentService';
import { useEncounterServiceContext, type ReadInitiator } from '../../../services/EncounterService';
import { useFhirServiceContext } from '../../../services/FhirService';
import { getLocalDayRange } from '../../../utils/localDayRange';
import { recentCheckInIds } from '../../../utils/recentCheckIns';
import { appointmentPatientId } from '../../../utils/appointmentParticipants';
import { rememberVisitRecords } from '../../../utils/knownVisitRecords';
import { describeFetchFailure, isRefusedRead, isRetryableFailure } from '../../../utils/fetchFailureMessage';
import { applyById, encounterBelongsToDay, keepsKnownBooking, withLaterWrites, DAY_FALLBACK_READ_MS, type DayEvent, type DayBooking } from '../../../utils/liveDayEvents';
import { useLiveDayEvents } from '../../../hooks/useLiveDayEvents';
import { asSearched, laterThan, newestById } from '../../../utils/writeThroughHold';
import {
  buildQueue, encounterAppointmentIds, practitionerReferenceSet,
  appointmentMatchesPractitioner, appointmentAtLocations, checkInsToRead,
  type QueueItem,
} from './encounterLifecycle';
import { useListOwner, type ListOwner } from '../../../hooks/useListOwner';

// Broadcasts carry the day; this read only catches an event the socket missed.
const REFRESH_MS = DAY_FALLBACK_READ_MS;

/**
 * (design-pass finding B47) - WHY THE BOARD NEEDS TO BE TOLD, NOT JUST REFRESHED.
 *
 * Pressing `Start encounter` produced NO visible change: the route stayed put, the patient stayed under
 * `LATER TODAY`, `IN PROGRESS` stayed 0 - while the encounter HAD been created server-side. Navigating
 * away and back rendered correctly.
 *
 * The action already called `onChanged` (this hook's `refresh`) in its `finally`. The refresh is not the
 * problem - what it reads is. `refresh` re-runs an Appointment SEARCH and a per-appointment Encounter
 * SEARCH, and **HealthLake is eventually consistent: a search is roughly 30s stale after a write**
 * reference-healthlake-search-traps, whose rule is exactly "verify writes by read-by-id, never by
 * search". So the refetch faithfully returned the PRE-WRITE world and the board redrew itself unchanged.
 *
 * The client already holds the authoritative answer - `createEncounter`/`updateEncounter` RETURN the
 * written resource. The board uses that resource immediately. A search can echo the write and then
 * return an older edition, so keep the confirmed revision during the catch-up interval.
 *
 * A newer revision takes over as soon as it arrives. The interval bounds how long the board can rely
 * on a write if subsequent reads lack comparable version information.
 */
const OVERLAY_MAX_AGE_MS = 60_000;

/** Hold the newest confirmed edition for each recent write through a lagging search. */
const liveOverlay = (
  local: Array<{ encounter: Encounter; atMs: number }>,
  fetched: Encounter[],
  now: number,
) => local.filter(({ atMs }) => now - atMs <= OVERLAY_MAX_AGE_MS).map((entry) => {
  const server = fetched.find((encounter) => encounter.id === entry.encounter.id);
  return server && laterThan(server, entry.encounter) ? { ...entry, encounter: server } : entry;
});

export interface ClinicianDay {
  queue: QueueItem[];
  loading: boolean;
  error: string | undefined;
  /**
 * (B46) - is `error` worth offering a Retry for? A 403 explicit deny is permanent, and a
 * Retry button on one is an affordance guaranteed to fail on every press. Defaults true, so an
 * ordinary fault keeps its retry.
 */
  errorIsRetryable: boolean;
  refresh: () => void;
  /**
 * Tell the board about an encounter this client just wrote, so the queue reflects it immediately
 * instead of waiting for an eventually-consistent search to catch up. Pass the resource the API
 * RETURNED, never a locally-assembled guess.
 */
  noteLocalEncounter: (encounter: Encounter) => void;
}

/** Seeing patients is the user's own day; rooming is the practice's (see `appointmentAtLocations`). */
export type DayScope = 'own' | 'practice';

type DayBoard = {
  owner: ListOwner;
  appointments: Appointment[];
  encounters: Encounter[];
  localEncounters: Array<{ encounter: Encounter; atMs: number }>;
  answered: boolean;
  loading: boolean;
  error?: string;
  errorIsRetryable: boolean;
};

const EMPTY_DAY = {
  appointments: [],
  encounters: [],
  localEncounters: [],
  answered: false,
  loading: false,
  errorIsRetryable: true,
} satisfies Omit<DayBoard, 'owner'>;

const knownEncounter = (board: DayBoard, id: string | undefined): Encounter | undefined =>
  board.localEncounters.find(({ encounter }) => encounter.id === id)?.encounter
  ?? board.encounters.find((encounter) => encounter.id === id);

const readEncounterResult = async <T,>(read: Promise<T>) => {
  try {
    return { data: await read, refused: false };
  } catch (error) {
    return { data: undefined, refused: isRefusedRead(error) };
  }
};

const encounterReadRefused = (encounter: Encounter, refusals: ReadonlySet<string>): boolean =>
  refusals.has(`Encounter/${encounter.id}`)
  || encounterAppointmentIds(encounter).some((id) => refusals.has(`Appointment/${id}`));

export const useClinicianDay = (scope: DayScope = 'own'): ClinicianDay => {
  const { currentUser, practitionerRoles } = useAuthServiceContext();
  const { fetchTodaysAppointmentsForOrg } = useAppointmentServiceContext();
  const { fetchEncounters, fetchEncounter } = useEncounterServiceContext();
  // Its identity follows the service's cached list; the board should not refetch when a chart loads.
  const fetchEncounterRef = useRef(fetchEncounter);
  fetchEncounterRef.current = fetchEncounter;
  const { unpackBundle } = useFhirServiceContext();

  const [board, setBoard] = useState<DayBoard>();
  const [tick, setTick] = useState<{ n: number; initiator: ReadInitiator }>({ n: 0, initiator: 'user' });

  const practitionerId = currentUser?.fhir?.id;
  const roleIds = (practitionerRoles ?? [])
    .map((r) => r.id)
    .filter((id): id is string => Boolean(id))
    .join(',');
  const locationIds = (practitionerRoles ?? [])
    .flatMap((r) => r.location ?? [])
    .map((l) => l.reference)
    .filter((ref): ref is string => Boolean(ref))
    .join(',');

  const { start, end } = getLocalDayRange();
  const startISO = start.toISOString();
  const endISO = end.toISOString();
  const { owner, live } = useListOwner(JSON.stringify([practitionerId, roleIds, locationIds, scope, startISO]));
  const reads = useMemo(() => ({
    owner, sequence: 0, completed: 0, bookings: new Map<string, DayBooking>(), encounterRefusals: new Set<string>(),
    refusedEncounterSearches: new Set<string>(),
  }), [owner]);
  const stillCurrent = useCallback(() => live(owner) && getLocalDayRange().start.toISOString() === startISO, [live, owner, startISO]);
  const updateBoard = useCallback((update: (previous: DayBoard) => DayBoard) => {
    if (!stillCurrent()) return;
    setBoard((previous) => update(previous?.owner === owner ? previous : { owner, ...EMPTY_DAY }));
  }, [owner, stillCurrent]);

  const noteLocalEncounter = useCallback((encounter: Encounter) => {
    if (!encounter?.id || encounterReadRefused(encounter, reads.encounterRefusals)) return;
    const local = { encounter, atMs: Date.now() };
    updateBoard((current) => {
      const known = knownEncounter(current, encounter.id);
      if (known && laterThan(known, encounter)) return current;
      return {
        ...current,
        localEncounters: [...current.localEncounters.filter((entry) => entry.encounter.id !== encounter.id), local],
      };
    });
  }, [reads, updateBoard]);

  /**
   * Today's visits for this board: the user's own (or at their sites), inside today. Cancelled, missed and
   * mistaken ones are kept so the queue can drop them together with any visit record that names them.
   */
  const keepAppointment = useCallback((a: Appointment): boolean => {
    if (!practitionerId || !a.start) return false;
    const inScope = scope === 'practice'
      ? appointmentAtLocations(a, new Set(locationIds ? locationIds.split(',') : []))
      : appointmentMatchesPractitioner(a, practitionerReferenceSet(practitionerId, roleIds ? roleIds.split(',') : []));
    if (!inScope) return false;
    // Defense-in-depth day guard (mirrors ReceptionistHomePage): an out-of-window appointment never
    // surfaces as "later today", even if the search or a broadcast returns one.
    const time = Date.parse(a.start);
    return time >= Date.parse(startISO) && time < Date.parse(endISO);
  }, [practitionerId, roleIds, locationIds, scope, startISO, endISO]);

  const refresh = useCallback(() => setTick((t) => ({ n: t.n + 1, initiator: 'user' })), []);
  /** The unattended one. Only the interval calls this. */
  const poll = useCallback(() => setTick((t) => ({ n: t.n + 1, initiator: 'background' })), []);

  useEffect(() => {
    if (!practitionerId || !stillCurrent()) return;

    const started = ++reads.sequence;
    // A newer request supersedes this answer only once that request has completed.
    const canPublish = () => stillCurrent() && started > reads.completed;
    updateBoard((current) => ({ ...current, loading: true, error: undefined, errorIsRetryable: true }));

    fetchTodaysAppointmentsForOrg(startISO, endISO)
      .then(async (apptBundle) => {
        if (!canPublish()) return;
        const fetchedAppointments = unpackBundle(apptBundle) as Appointment[];
        const appointments = fetchedAppointments.filter(keepAppointment);

        // Encounter searches require a patient subject. Each booking supplies one, so a failed
        // lookup affects only that booking.
        const searches = await Promise.all(appointments.map(async (appointment) => ({
          appointment,
          ...await readEncounterResult(fetchEncounters({ appointment, initiator: tick.initiator })),
        })));
        if (!canPublish()) return;
        // Once denied, this booking's search uses the server's rows. An empty reply can carry a local receipt.
        const fromSearch = ({ appointment, data }: (typeof searches)[number]): Encounter[] => {
          if (!data) return [];
          const useServerRows = appointment.id && reads.refusedEncounterSearches.has(appointment.id);
          return unpackBundle(useServerRows ? asSearched(data) : data) as Encounter[];
        };
        // Recent check-ins may not be searchable yet. Read their records by id.
        const found = searches.flatMap(fromSearch);
        const fallbackBookings = searches
          .filter(({ appointment, refused }) => !refused && !reads.encounterRefusals.has(`Appointment/${appointment.id}`))
          .map(({ appointment }) => appointment);
        const pointIds = new Set(checkInsToRead(fallbackBookings, found, recentCheckInIds()));
        // A search can include the browser's write hold. Only a fresh read by id clears a refusal for that id.
        for (const encounter of found) {
          if (encounter.id && reads.encounterRefusals.has(`Encounter/${encounter.id}`)) pointIds.add(encounter.id);
        }
        const checkIns = await Promise.all([...pointIds].map(async (id) => ({
          id, ...await readEncounterResult(fetchEncounterRef.current(id, true)),
        })));
        if (!canPublish()) return;

        // Keep a refusal through transient failures and delayed encounter events. A successful lookup can clear it.
        const refusals = new Set(reads.encounterRefusals);
        for (const { id, data, refused } of checkIns) {
          const ref = `Encounter/${id}`;
          if (refused) refusals.add(ref);
          else if (data) refusals.delete(ref);
        }
        const searchedEncounters = searches.flatMap((search) => {
          const { appointment, refused } = search;
          const id = appointment.id;
          const result = fromSearch(search);
          if (!id) return result;
          const ref = `Appointment/${id}`;
          if (refused) {
            reads.refusedEncounterSearches.add(id);
            refusals.add(ref);
            return [];
          }
          if (!refusals.has(ref)) return result;
          const patientId = appointmentPatientId(appointment);
          const verified = result.filter((encounter) => patientId && encounter.id
            && encounter.subject?.reference === `Patient/${patientId}`
            && encounterAppointmentIds(encounter).includes(id) && !refusals.has(`Encounter/${encounter.id}`));
          if (verified.length) refusals.delete(ref);
          return verified;
        });
        const readable = (encounter: Encounter) => !encounterReadRefused(encounter, refusals);
        const encounters = newestById([...searchedEncounters, ...checkIns.flatMap(({ data }) => data ? [data] : [])].filter(readable));
        const reconciled = withLaterWrites(fetchedAppointments, reads.bookings, started, keepAppointment);
        reads.encounterRefusals = refusals;
        reads.completed = started;
        updateBoard((current) => ({
          ...current,
          appointments: reconciled,
          encounters,
          localEncounters: liveOverlay(current.localEncounters.filter(({ encounter }) => readable(encounter)), encounters, Date.now()),
          answered: true,
          loading: false,
          error: undefined,
          errorIsRetryable: true,
        }));
      })
      .catch((err) => {
        if (!canPublish()) return;
        reads.completed = started;
        console.error('Failed to load clinician day', err);
        updateBoard((current) => ({
          ...current,
          loading: false,
          error: describeFetchFailure(err, 'Could not load your day'),
          errorIsRetryable: isRetryableFailure(err),
        }));
      });
  }, [practitionerId, startISO, endISO, tick, fetchTodaysAppointmentsForOrg, fetchEncounters, unpackBundle, keepAppointment, reads, stillCurrent, updateBoard]);

  const current = board?.owner === owner ? board : undefined;
  const { appointments, encounters, localEncounters } = current ?? EMPTY_DAY;

  // (B47) - what this client wrote or was told by a broadcast, over what the search has caught up to.
  const dayEncounters = useMemo<Encounter[]>(() => {
    const overlaid = new Map(encounters.map((e) => [e.id, e]));
    for (const { encounter } of liveOverlay(localEncounters, encounters, Date.now())) overlaid.set(encounter.id, encounter);
    // A linked visit follows the reconciled booking, including moves made while its read was pending.
    const admittedIds = new Set(appointments.map((appointment) => appointment.id));
    return [...overlaid.values()].filter((encounter) =>
      !encounter.appointment?.length || encounterAppointmentIds(encounter).some((id) => admittedIds.has(id)),
    );
  }, [appointments, encounters, localEncounters]);
  const queue = useMemo<QueueItem[]>(() => buildQueue({ appointments, encounters: dayEncounters }), [appointments, dayEncounters]);

  // Every record this board has read or written for one of its visits is known to its viewer, so a save of that visit
  // (Undo check-in, Check in) names it even when the server's search later misses it. Only the visit's own patient.
  useEffect(() => {
    const visits = new Map(appointments.map((appointment) => [appointment.id, appointment]));
    for (const encounter of dayEncounters) {
      const patientId = encounter.subject?.reference?.match(/^Patient\/(.+)$/)?.[1];
      for (const link of encounter.appointment ?? []) {
        const appointmentId = link.reference?.match(/^Appointment\/(.+)$/)?.[1];
        const visit = appointmentId ? visits.get(appointmentId) : undefined;
        const visitPatient = visit?.participant?.find((p) => p.actor?.reference?.startsWith('Patient/'))?.actor?.reference;
        if (visit && patientId && visitPatient === `Patient/${patientId}`) rememberVisitRecords({ patientId, appointmentId }, [encounter.id]);
      }
    }
  }, [appointments, dayEncounters]);

  const applyDayEvent = useCallback((event: DayEvent) => {
    if (!practitionerId || !stillCurrent()) return;
    if (event.kind === 'appointment') {
      const { resource, removed } = event;
      if (!resource.id) return;
      const known = reads.bookings.get(resource.id);
      const inScope = keepAppointment(resource);
      if (known && keepsKnownBooking(known, resource, removed)) return;
      // An event may move a booking out of this board while an older copy is still on its way.
      const item: Appointment = inScope ? resource : {
        resourceType: 'Appointment',
        id: resource.id,
        meta: resource.meta,
        status: resource.status,
        participant: [],
      };
      reads.bookings.set(resource.id, { item, removed, seq: ++reads.sequence });
      updateBoard((current) => ({
        ...current,
        appointments: applyById(current.appointments, resource, !removed && inScope),
      }));
      return;
    }
    const encounter = event.resource;
    if (encounterReadRefused(encounter, reads.encounterRefusals)) return;
    const local = { encounter, atMs: Date.now() };
    updateBoard((current) => {
      const known = knownEncounter(current, encounter.id);
      if (known && laterThan(known, encounter)) return current;
      const ids = new Set(current.appointments.map((appointment) => appointment.id).filter((id): id is string => Boolean(id)));
      const kept = !event.removed && encounterBelongsToDay(encounter, ids, current.encounters);
      const rest = current.localEncounters.filter((entry) => entry.encounter.id !== encounter.id);
      return {
        ...current,
        encounters: applyById(current.encounters, encounter, kept),
        localEncounters: kept ? [...rest, local] : rest,
      };
    });
  }, [keepAppointment, practitionerId, reads, stillCurrent, updateBoard]);

  useLiveDayEvents(applyDayEvent, poll);

  // The fallback read, and a read on window focus.
  useEffect(() => {
    const interval = window.setInterval(poll, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [refresh, poll]);

  return {
    queue,
    loading: Boolean(practitionerId && (!current || (current.loading && !current.answered))),
    error: current?.error,
    errorIsRetryable: current?.errorIsRetryable ?? true,
    refresh,
    noteLocalEncounter,
  };
};
