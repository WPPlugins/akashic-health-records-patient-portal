import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Appointment, Encounter } from 'fhir/r4';
import { useEncounterServiceContext, type ReadInitiator } from '../../../services/EncounterService';
import { useFhirServiceContext } from '../../../services/FhirService';
import { buildQueue, type QueueItem } from '../ClinicianOverviewPage/encounterLifecycle';
import { applyById, encounterBelongsToDay, DAY_FALLBACK_READ_MS, type DayEvent } from '../../../utils/liveDayEvents';
import { useLiveDayEvents } from '../../../hooks/useLiveDayEvents';
import { useListOwner, type ListOwner } from '../../../hooks/useListOwner';
import { isArchived } from '../../../utils/archivedResource';
import { isRetryableFailure } from '../../../utils/fetchFailureMessage';
import { getLocalDayRange } from '../../../utils/localDayRange';
import { visitFor } from '../../../utils/visitState';
import { compareVersions, newestById } from '../../../utils/writeThroughHold';
import {
  appointmentsNeedingEncounters,
  encountersForAppointment,
  frontDeskBoardAppointments,
} from './frontDeskDay';

/**
 * - the React half of the front desk's day. The scope rules it obeys are pure and live
 * in `frontDeskDay.ts`; this file is the fan-out, the staleness overlay and the refresh clock.
 */

/**
 * How often the encounters are re-read. Encounter broadcasts move the board; this read only catches an
 * event the socket missed. Local writes and broadcasts update the known visit immediately.
 */
export const FRONT_DESK_ENCOUNTER_REFRESH_MS = DAY_FALLBACK_READ_MS;

type VisitRead = { kind: 'read'; encounters: Encounter[] } | { kind: 'failed' | 'refused' };

/**
 * Why a visit is hidden, as the rule table in this fix's receipt names it. `archive`: a confirmed archived edition is
 * the floor. `refused`: a 403 or 404 hid it, and the saved copy names no revision. `unlinked`: a reply or notice moved
 * it off today's bookings; that edition is the floor. Archive and refused clear only through a by-ID read.
 */
interface RemovedVisit {
  encounter: Encounter;
  reason: 'archive' | 'refused' | 'unlinked';
  /** The edition the board last showed, so a later refusal of its booking is still recognised. */
  shown?: Encounter;
}

const needsDirectRead = (entry: RemovedVisit | undefined): boolean => Boolean(entry && entry.reason !== 'unlinked');

interface BoardVisits {
  owner: ListOwner;
  encounters: Encounter[];
  removed: ReadonlyMap<string, RemovedVisit>;
}

const NO_ENCOUNTERS: Encounter[] = [];

// The rule per visit is written out in the receipt for this fix. A copy saved at a refusal names no revision, so it
// never holds back a fresh by-ID answer (access may now permit only an earlier edition) or a confirmed archive, which
// becomes the floor. An active edition on the board, or a confirmed archive, still does.
const isOlderThanKnownVisit = (board: BoardVisits, incoming: Encounter, directRead = false): boolean => {
  if (!incoming.id) return false;
  const known = board.encounters.find(encounter => encounter.id === incoming.id);
  const entry = board.removed.get(incoming.id);
  const yields = entry?.reason === 'refused' && (directRead || isArchived(incoming));
  const withdrawn = yields ? undefined : entry?.encounter;
  return [known, withdrawn].some(encounter => {
    if (!encounter) return false;
    const order = compareVersions(incoming, encounter);
    // The archived revision can only be superseded by a provably newer revision.
    return order === -1 || (isArchived(encounter) && order !== 1);
  });
};

export interface FrontDeskDay {
  /** The merged appointment+encounter queue the four front-desk queues re-bucket. */
  items: QueueItem[];
  detailsVisitStatus?: Encounter['status'];
  loadingEncounters: boolean;
  /** A read has come back at least once; later reads refresh a board that is already showing. Nothing
   * to read is not an answer: before the appointments arrive there is always nothing to read. */
  encountersAnswered: boolean;
  /**
 * A failed encounter read is REPORTED, never swallowed into "nobody is here". Without this the
 * queues degrade silently to appointment-only states and an occupied waiting room renders as an empty
 * one - the shape of false-clean this project keeps getting bitten by.
 */
  encounterError?: string;
  /** Tell the board about an encounter this client just wrote. Pass the resource the API RETURNED. */
  noteLocalEncounter: (encounter: Encounter) => void;
  refreshEncounters: () => void;
}

export const useFrontDeskDay = (
  appointments: readonly Appointment[],
  now: number,
  detailsAppointment?: Appointment,
): FrontDeskDay => {
  const { fetchEncounters, readEncounter } = useEncounterServiceContext();
  const { unpackBundle } = useFhirServiceContext();

  const day = getLocalDayRange(new Date(now)).start.getTime();
  const { owner, live } = useListOwner(day);
  const visitChecks = useMemo(() => ({
    pending: new Map<string, { encounter: Encounter }>(),
    admittedAppointments: new Set<string>(),
  }), [owner]);
  const [boardVisits, setBoardVisits] = useState<BoardVisits>();
  const currentBoard = boardVisits?.owner === owner ? boardVisits : undefined;
  const encounters = currentBoard?.encounters ?? NO_ENCOUNTERS;
  const [detailsEncounters, setDetailsEncounters] = useState<Encounter[]>([]);
  const cancelledDetails = detailsAppointment?.status === 'cancelled' && detailsAppointment.id
    ? detailsAppointment
    : undefined;
  const cancelledDetailsId = cancelledDetails?.id;
  const [loadingEncounters, setLoadingEncounters] = useState(false);
  const [answeredOwner, setAnsweredOwner] = useState<ListOwner>();
  const encountersAnswered = answeredOwner === owner;
  const [encounterError, setEncounterError] = useState<string | undefined>();
  /**
   * THE TICK CARRIES ITS OWN REASON, and a plain counter could not.
   *
   * Two different things bump this: the sixty-second timer below, and the window `focus` listener
   * beside it. A person coming back to the tab IS asking for fresh data; a timer firing at 3am is not.
   * `tick > 0` would have called both of them background and put a false label on a real read - the
   * mirror image of the defect this exists to fix.
   */
  const [tick, setTick] = useState<{ n: number; initiator: ReadInitiator }>({ n: 0, initiator: 'user' });
  const runToken = useRef(0);
  const answered = useRef<ListOwner>();

  const updateBoardVisits = useCallback((update: (previous: BoardVisits) => BoardVisits) => {
    if (!live(owner)) return;
    setBoardVisits(previous => live(owner)
      ? update(previous?.owner === owner ? previous : { owner, encounters: NO_ENCOUNTERS, removed: new Map() })
      : previous);
  }, [live, owner]);

  const refreshEncounters = useCallback(
    () => setTick((value) => ({ n: value.n + 1, initiator: 'user' })),
    [],
  );
  /** The unattended one. Only the interval calls this. */
  const pollEncounters = useCallback(
    () => setTick((value) => ({ n: value.n + 1, initiator: 'background' })),
    [],
  );

  const noteLocalEncounter = useCallback((encounter: Encounter) => {
    const id = encounter?.id;
    if (!id || !live(owner)) return;
    visitChecks.pending.delete(id);
    updateBoardVisits(previous => {
      if (isOlderThanKnownVisit(previous, encounter)) return previous;
      const removed = new Map(previous.removed);
      if (isArchived(encounter)) {
        removed.set(id, { encounter, reason: 'archive' });
        return { ...previous, removed, encounters: applyById(previous.encounters, encounter, false) };
      }
      removed.delete(id);
      return { ...previous, removed, encounters: newestById([encounter, ...previous.encounters]) };
    });
  }, [live, owner, visitChecks, updateBoardVisits]);

  const boardAppointments = useMemo(
    () => frontDeskBoardAppointments(appointments, day),
    [appointments, day],
  );

  // Only the IDS are a dependency. `boardAppointments` is a fresh array on every parent render, and
  // depending on it directly would re-run the fan-out on each one.
  const encounterAppointmentIds = useMemo(
    () =>
      appointmentsNeedingEncounters(boardAppointments, day)
        .map((appointment) => appointment.id)
        .filter((id): id is string => Boolean(id))
        .join(','),
    [boardAppointments, day],
  );

  const shown = useRef({ encounterAppointmentIds, encounters, removed: currentBoard?.removed });
  shown.current = { encounterAppointmentIds, encounters, removed: currentBoard?.removed };

  const readVisits = useCallback(
    (appointment: Appointment, initiator: ReadInitiator): Promise<VisitRead> => fetchEncounters({ appointment, initiator })
      .then((bundle): VisitRead => ({ kind: 'read', encounters: encountersForAppointment(appointment.id, unpackBundle(bundle) as Encounter[]) }))
      .catch((error): VisitRead => ({ kind: isRetryableFailure(error) ? 'failed' : 'refused' })),
    [fetchEncounters, unpackBundle],
  );

  useEffect(() => {
    const ids = encounterAppointmentIds ? encounterAppointmentIds.split(',') : [];
    if (ids.length === 0) {
      runToken.current++;
      visitChecks.admittedAppointments.clear();
      updateBoardVisits(previous => ({ ...previous, encounters: NO_ENCOUNTERS }));
      setEncounterError(undefined);
      setLoadingEncounters(false);
      return;
    }

    const token = ++runToken.current;
    const byId = new Map(boardAppointments.map((appointment) => [appointment.id, appointment]));
    if (answered.current !== owner) setLoadingEncounters(true);
    setEncounterError(undefined);

    void Promise.all(ids.map((id) => {
      const appointment = byId.get(id);
      return appointment ? readVisits(appointment, tick.initiator) : { kind: 'failed' } satisfies VisitRead;
    })).then((results) => {
      if (token !== runToken.current || !live(owner)) return;
      const failed = results.filter(result => result.kind !== 'read').length;
      const refused = new Set(ids.filter((_, index) => results[index].kind === 'refused'));
      const allowed = new Set(ids.filter(id => !refused.has(id)));
      const answeredIds = new Set(ids.filter((_, index) => results[index].kind === 'read'));
      visitChecks.admittedAppointments = allowed;
      const lostAccess = (encounter: Encounter) => encounterBelongsToDay(encounter, refused, [])
        && !encounterBelongsToDay(encounter, allowed, []);
      for (const [id, check] of visitChecks.pending) {
        if (lostAccess(check.encounter)) visitChecks.pending.delete(id);
      }
      const found = results.flatMap(result => result.kind === 'read' ? result.encounters : []);
      const seen = new Set(found.map(encounter => encounter.id));
      const omitted = shown.current.encounters.filter(encounter => encounter.id && !seen.has(encounter.id)
        && encounterBelongsToDay(encounter, answeredIds, []));
      // A search hit can ask us to check a withheld visit again. Only the direct read can restore it.
      const recheck = found.filter(encounter => encounter.id && needsDirectRead(shown.current.removed?.get(encounter.id))
        && !isArchived(encounter));
      // Publish the search now. A direct lookup for an omitted visit only settles that visit.
      updateBoardVisits(previous => {
        const kept = previous.encounters.filter(encounter => encounterBelongsToDay(encounter, allowed, []));
        const removed = new Map(previous.removed);
        for (const encounter of previous.encounters) {
          if (encounter.id && lostAccess(encounter)) removed.set(encounter.id, { encounter, reason: 'refused', shown: encounter });
        }
        for (const [id, entry] of previous.removed) {
          if (entry.reason === 'unlinked' && entry.shown && lostAccess(entry.shown)) removed.set(id, { ...entry, reason: 'refused' });
        }
        const latest = newestById([...found, ...kept]);
        const encounters = latest.filter(encounter => {
          if (isArchived(encounter)) {
            if (encounter.id && !isOlderThanKnownVisit(previous, encounter)) {
              removed.set(encounter.id, { encounter, reason: 'archive' });
            }
            return false;
          }
          const withdrawn = encounter.id ? removed.get(encounter.id) : undefined;
          return !withdrawn || (withdrawn.reason === 'unlinked' && compareVersions(encounter, withdrawn.encounter) === 1);
        });
        return { ...previous, encounters, removed };
      });
      setEncounterError(
        failed === 0
          ? undefined
          : `Could not read the visit status for ${failed} of ${ids.length} of today's appointments.`,
      );
      setLoadingEncounters(false);
      setAnsweredOwner(owner);
      answered.current = owner;

      for (const known of [...omitted, ...recheck]) {
        const id = known.id;
        if (!id || visitChecks.pending.has(id)) continue;
        const check = { encounter: known };
        visitChecks.pending.set(id, check);
        const isCurrent = () => visitChecks.pending.get(id) === check && live(owner);
        // `reply`: the edition the by-ID read answered with; a refusal or missing visit has none.
        const hide = (reason: RemovedVisit['reason'], reply?: Encounter) => {
          updateBoardVisits(previous => {
            const withdrawn = previous.removed.get(id);
            const onBoard = previous.encounters.find(visit => visit.id === id);
            // Only an archive changes a visit already hidden as archive or refused; nothing goes below a newer edition.
            if (reason !== 'archive' && needsDirectRead(withdrawn)) return previous;
            if (reply && isOlderThanKnownVisit(previous, reply, true)) return previous;
            // A refusal or missing response has no revision of its own. Save the edition the board already knows.
            const encounter = reply ?? onBoard ?? withdrawn?.encounter ?? known;
            const removed = new Map(previous.removed);
            removed.set(id, { encounter, reason, shown: onBoard ?? withdrawn?.shown ?? known });
            return { ...previous, removed, encounters: applyById(previous.encounters, known, false) };
          });
        };
        void readEncounter(id, undefined, tick.initiator).then(current => {
          if (!isCurrent()) return;
          if (current.id === id && isArchived(current)) {
            hide('archive', current);
          } else if (current.id === id && current.subject?.reference === known.subject?.reference
            && encounterBelongsToDay(current, visitChecks.admittedAppointments, [])) {
            updateBoardVisits(previous => {
              if (isOlderThanKnownVisit(previous, current, true)) return previous;
              const removed = new Map(previous.removed);
              if (!removed.has(id) && !previous.encounters.some(visit => visit.id === id)) return previous;
              removed.delete(id);
              return { ...previous, removed, encounters: newestById([current, ...previous.encounters]) };
            });
          } else {
            hide('unlinked', current.id === id ? current : undefined);
          }
        }, (error: unknown) => {
          if (!isCurrent()) return;
          const status = (error as { status?: number } | undefined)?.status;
          if (status === 404 || status === 410 || !isRetryableFailure(error)) hide('refused');
        }).finally(() => {
          if (visitChecks.pending.get(id) === check) visitChecks.pending.delete(id);
        });
      }
    });
  }, [encounterAppointmentIds, boardAppointments, readVisits, readEncounter, tick, owner, live, visitChecks, updateBoardVisits]);

  useEffect(() => {
    setDetailsEncounters((previous) => previous.length ? [] : previous);
  }, [cancelledDetailsId]);

  useEffect(() => {
    if (!cancelledDetails?.id) return;

    // Keep the visit already shown by Home while the cancelled booking is read again.
    const detailsId = cancelledDetails.id;
    const knownVisit = visitFor(shown.current.encounters, detailsId);
    if (knownVisit) {
      setDetailsEncounters((previous) => newestById([...previous, knownVisit]));
    }

    let current = true;
    void readVisits(cancelledDetails, tick.initiator).then((result) => {
      if (!current || !live(owner)) return;
      if (result.kind === 'read') {
        // A search can return a version older than a live update.
        setDetailsEncounters((previous) => newestById([...previous, ...result.encounters]));
      } else if (result.kind === 'refused') setDetailsEncounters(NO_ENCOUNTERS);
    });
    return () => { current = false; };
  }, [cancelledDetails, readVisits, tick, owner, live]);

  const applyDayEvent = useCallback((event: DayEvent) => {
    if (event.kind !== 'encounter' || !live(owner)) return;
    const encounter = event.resource;
    if (cancelledDetailsId) {
      const linked = encountersForAppointment(cancelledDetailsId, [encounter]).length > 0;
      setDetailsEncounters((previous) => {
        if (!linked && !previous.some((known) => known.id === encounter.id)) return previous;
        // Keep a removal without its link so a late search cannot bring it back to the dialog.
        const update = event.removed ? { ...encounter, appointment: [] } : encounter;
        return newestById([update, ...previous]);
      });
    }

    const ids = new Set(shown.current.encounterAppointmentIds ? shown.current.encounterAppointmentIds.split(',') : []);
    const id = encounter.id;
    if (!id) return;
    updateBoardVisits(previous => {
      const withdrawn = previous.removed.get(id);
      const known = previous.encounters.find(entry => entry.id === id);
      const archived = isArchived(encounter);
      if (isOlderThanKnownVisit(previous, encounter)) return previous;
      if (needsDirectRead(withdrawn) && !archived) return previous;
      if (!known && withdrawn && !archived && compareVersions(encounter, withdrawn.encounter) !== 1) return previous;
      const linked = encounterBelongsToDay(encounter, ids, []);
      if (!known && !linked && !withdrawn) return previous;
      const removed = new Map(previous.removed);
      if (archived) removed.set(id, { encounter, reason: 'archive' });
      else if (event.removed || !linked) {
        removed.set(id, { encounter: encounter.meta ? encounter : known ?? encounter, reason: 'unlinked', shown: known ?? withdrawn?.shown });
      }
      else removed.delete(id);
      return { ...previous, removed, encounters: applyById(previous.encounters, encounter, !removed.has(id)) };
    });
  }, [cancelledDetailsId, live, owner, updateBoardVisits]);

  useLiveDayEvents(applyDayEvent, pollEncounters);

  useEffect(() => {
    const interval = window.setInterval(pollEncounters, FRONT_DESK_ENCOUNTER_REFRESH_MS);
    window.addEventListener('focus', refreshEncounters);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshEncounters);
    };
  }, [refreshEncounters, pollEncounters]);

  const items = useMemo(() => {
    const ids = new Set(encounterAppointmentIds ? encounterAppointmentIds.split(',') : []);
    return buildQueue({
      appointments: [...boardAppointments],
      encounters: encounters.filter(encounter => !encounter.appointment?.length || encounterBelongsToDay(encounter, ids, [])),
      // Cancelled bookings are off the board, even if the selected booking has left today's list.
      endedAppointments: cancelledDetails ? [...appointments, cancelledDetails] : appointments,
    });
  }, [boardAppointments, appointments, cancelledDetails, encounters, encounterAppointmentIds]);

  const detailsId = detailsAppointment?.id;
  const detailsCandidates = cancelledDetailsId
    ? newestById([...detailsEncounters, ...encounters]).filter(encounter =>
      !encounter.id || !needsDirectRead(currentBoard?.removed.get(encounter.id)))
    : encounters;
  const detailsVisitStatus = detailsId ? visitFor(detailsCandidates, detailsId)?.status : undefined;
  return { items, detailsVisitStatus, loadingEncounters, encountersAnswered, encounterError, noteLocalEncounter, refreshEncounters };
};
