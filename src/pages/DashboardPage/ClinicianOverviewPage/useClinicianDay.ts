import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Bundle, Encounter } from 'fhir/r4';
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
import { asSearched, holdAppointmentBroadcast, laterThan, markSearchStarted, newestById, overlayHeldBundle, reconcileAppointmentRows, searchStartedOf } from '../../../utils/writeThroughHold';
import { isSearchTruncated } from '../../../utils/fetchAllPagesAsBundle';
import { isAsOfIncomplete, isCutoffBound } from '../../../utils/searchTruncation';
import { mayMissRecentWrite } from '../../../utils/recentWritesUnresolved';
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
  patientReadQueue: QueueItem[];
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
  appointmentsAtCutoff: boolean;
  bookingReads?: { sequence: number; appointments: Appointment[]; cutoff: boolean };
  encounters: Encounter[];
  localEncounters: Array<{ encounter: Encounter; atMs: number }>;
  answered: boolean;
  loading: boolean;
  error?: string;
  errorIsRetryable: boolean;
};

const EMPTY_DAY = {
  appointments: [],
  appointmentsAtCutoff: false,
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

export const useClinicianDay = (scope: DayScope = 'own', enabled = true): ClinicianDay => {
  const { currentUser, practitionerRoles } = useAuthServiceContext();
  const { fetchTodaysAppointmentsForOrg } = useAppointmentServiceContext();
  const { fetchEncounters, fetchEncounter, fetchVisitsForBookings } = useEncounterServiceContext();
  // Its identity follows the service's cached list; the board should not refetch when a chart loads.
  const fetchEncounterRef = useRef(fetchEncounter);
  fetchEncounterRef.current = fetchEncounter;
  const readingDay = useRef(enabled);
  readingDay.current = enabled;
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
    owner, sequence: 0, completed: 0, discovered: 0, bookings: new Map<string, DayBooking>(), encounterRefusals: new Set<string>(),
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
    if (!enabled || !practitionerId || !stillCurrent()) return;

    const started = ++reads.sequence;
    // A newer request supersedes this answer only once that request has completed.
    const canPublish = () => readingDay.current && stillCurrent() && started > reads.completed;
    updateBoard((current) => ({ ...current, loading: true, error: undefined, errorIsRetryable: true }));

    fetchTodaysAppointmentsForOrg(startISO, endISO)
      .then(async (apptBundle) => {
        if (!canPublish()) return;
        const fetchedAppointments = unpackBundle(apptBundle) as Appointment[];
        const cutoff = isCutoffBound(apptBundle);
        const scopedAppointments = fetchedAppointments.filter(keepAppointment);
        // Both publications use the original cutoff, even if a write arrived during the visit reads.
        const currentBookings = (bookings: Map<string, DayBooking>) => reconcileAppointmentRows(
          cutoff ? scopedAppointments : withLaterWrites(fetchedAppointments, bookings, started, keepAppointment),
          keepAppointment, cutoff,
        );
        const appointments = cutoff ? currentBookings(reads.bookings) : scopedAppointments;
        if (started > reads.discovered) {
          reads.discovered = started;
          // The patient reads can start as soon as the booking identifies the patient.
          // The visible queue still waits for its checked Encounter status.
          const discoveredBookings = cutoff ? appointments : currentBookings(new Map(reads.bookings));
          updateBoard((current) => ({
            ...current,
            bookingReads: { sequence: started, appointments: discoveredBookings, cutoff },
          }));
        }

        const readBooking = async (appointment: Appointment) => ({
          appointment,
          ...await readEncounterResult(fetchEncounters({ appointment, initiator: tick.initiator })),
        });
        const byPatient = new Map<string, Appointment[]>();
        const ungrouped: Appointment[] = [];
        for (const appointment of appointments) {
          const patientId = appointmentPatientId(appointment);
          if (!patientId || !appointment.id) {
            ungrouped.push(appointment);
            continue;
          }
          const group = byPatient.get(patientId) ?? [];
          group.push(appointment);
          byPatient.set(patientId, group);
        }
        // Group only bookings of the same patient. A partial or failed group leaves the
        // individual checks in charge, including each booking's access refusal.
        const readGroup = async (patientId: string, group: Appointment[]) => {
          if (group.length === 1) return [await readBooking(group[0])];
          const ids = group.map(({ id }) => id as string);
          const { data } = await readEncounterResult(fetchVisitsForBookings(patientId, ids, tick.initiator));
          if (!canPublish()) return [];
          if (!data || isSearchTruncated(data) || isAsOfIncomplete(data) || mayMissRecentWrite(data)) {
            return Promise.all(group.map(readBooking));
          }
          const searchStarted = searchStartedOf(data);
          return group.map((appointment) => {
            const matches = (encounter: Encounter) => encounter.subject?.reference === `Patient/${patientId}`
              && encounterAppointmentIds(encounter).includes(appointment.id as string);
            const scoped = { ...data, entry: data.entry?.filter(({ resource }) => resource && matches(resource as Encounter)) };
            if (searchStarted !== undefined) markSearchStarted(scoped, searchStarted);
            return { appointment, refused: false, data: overlayHeldBundle('Encounter', scoped, matches) as Bundle<Encounter> };
          });
        };
        const readsByBooking = [
          ...ungrouped.map(async (appointment) => [await readBooking(appointment)]),
          ...Array.from(byPatient).flatMap(([patientId, group]) => {
            const batches: ReturnType<typeof readGroup>[] = [];
            for (let offset = 0; offset < group.length; offset += 40) {
              batches.push(readGroup(patientId, group.slice(offset, offset + 40)));
            }
            return batches;
          }),
        ];
        const searches = (await Promise.all(readsByBooking)).flat();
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
        const reconciled = currentBookings(reads.bookings);
        reads.encounterRefusals = refusals;
        reads.completed = started;
        updateBoard((current) => ({
          ...current,
          appointments: reconciled,
          appointmentsAtCutoff: cutoff,
          bookingReads: current.bookingReads && current.bookingReads.sequence > started ? current.bookingReads : undefined,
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
          bookingReads: current.bookingReads && current.bookingReads.sequence > started ? current.bookingReads : undefined,
          error: describeFetchFailure(err, 'Could not load your day'),
          errorIsRetryable: isRetryableFailure(err),
        }));
      });
  }, [enabled, practitionerId, startISO, endISO, tick, fetchTodaysAppointmentsForOrg, fetchEncounters, fetchVisitsForBookings, unpackBundle, keepAppointment, reads, stillCurrent, updateBoard]);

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
  const bookingReads = current?.bookingReads;
  const patientReadQueue = useMemo(() => bookingReads
    ? [...buildQueue({ appointments: bookingReads.appointments, encounters: [] }), ...queue.filter((item) => !item.appointment)]
    : queue, [bookingReads, queue]);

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
      if ((removed || inScope || known) && !holdAppointmentBroadcast(resource, removed)) return;
      // An event may move a booking out of this board while an older copy is still on its way.
      const item: Appointment = inScope ? resource : {
        resourceType: 'Appointment',
        id: resource.id,
        meta: resource.meta,
        status: resource.status,
        participant: [],
      };
      reads.bookings.set(resource.id, { item, removed, seq: ++reads.sequence });
      const publishEvent = (appointments: Appointment[], cutoff: boolean): Appointment[] => cutoff
        ? reconcileAppointmentRows(
          appointments.filter(appointment => appointment.id !== resource.id || !laterThan(resource, appointment)),
          keepAppointment, true,
        )
        : applyById(appointments, resource, !removed && inScope);
      updateBoard((current) => ({
        ...current,
        appointments: publishEvent(current.appointments, current.appointmentsAtCutoff || current.bookingReads?.cutoff === true),
        bookingReads: current.bookingReads && {
          ...current.bookingReads,
          appointments: publishEvent(current.bookingReads.appointments, current.bookingReads.cutoff),
        },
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

  useLiveDayEvents(applyDayEvent, poll, enabled);

  // The fallback read, and a read on window focus.
  useEffect(() => {
    if (!enabled) return;
    const interval = window.setInterval(poll, REFRESH_MS);
    window.addEventListener('focus', refresh);
    return () => { window.clearInterval(interval); window.removeEventListener('focus', refresh); };
  }, [enabled, refresh, poll]);

  return {
    queue,
    patientReadQueue,
    loading: Boolean(enabled && practitionerId && (!current || (current.loading && !current.answered))),
    error: enabled ? current?.error : undefined,
    errorIsRetryable: current?.errorIsRetryable ?? true,
    refresh,
    noteLocalEncounter,
  };
};
