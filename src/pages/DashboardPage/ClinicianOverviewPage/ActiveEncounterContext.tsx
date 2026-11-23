import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Encounter } from 'fhir/r4';
import { useEncounterServiceContext } from '../../../services/EncounterService';
import { switchActiveEncounter } from './activeEncounter';
import { useSaveScope } from '../../../utils/saveOperation';
import { deriveStatus, type QueueItem } from './encounterLifecycle';
import { useAuthServiceContext } from '../../../services/AuthService';
import { usePatientServiceContext } from '../../../services/PatientService';
import { useLiveDayEvents } from '../../../hooks/useLiveDayEvents';
import { compareVersions, onViewerChange, onWriteChange } from '../../../utils/writeThroughHold';

const closed = (encounter: Encounter) => ['finished', 'cancelled', 'entered-in-error'].includes(encounter.status);

/**
 * sub-task 0+1 - THE ONE ACTIVE ENCOUNTER, hoisted above the router.
 *
 * Spencer, 2026-08-05: *"the notes pane should only be for the active encounter the practitioner is in
 * currently and there should only ever be one 'active' encounter at a time even though they may have
 * several with the status of the practitioner coming back to them."*
 *
 * THE INVARIANT: "active" is THIS SLOT - explicit state, exactly one, **never derived from
 * `status === 'in-progress'`**. Deriving it from status re-creates the ambiguity the moment the data holds
 * two `in-progress` encounters, and the data can (that was the bug). Status is the *consequence* of a
 * switch, not the source of truth for which encounter is active.
 *
 * Mounted at App level (above `<Router>`) so the active encounter - and the note draft keyed to it -
 * survives navigation. Before the hoist both died the moment the practitioner left `/overview`.
 */
export interface ActiveEncounter {
  item: QueueItem;
  encounter: Encounter;
}

/** Where the ONE note editor currently lives. Exactly one site renders it. */
export type NotesLocation = 'docked' | 'floating' | 'meeting';

export interface ActiveEncounterApi {
  active: ActiveEncounter | undefined;
  /**
 * Enter another encounter, or pass `undefined` to leave to the switchboard.
 * **Parks the previously-active encounter as `onleave`** when it is still `in-progress`.
 * Never blocks: a failed park is reported, not thrown (see `switchActiveEncounter`).
 */
  setActive: (next: ActiveEncounter | undefined) => Promise<void>;
  /**
 * Clear the slot WITHOUT parking. Use ONLY when the caller has ALREADY written this encounter's
 * terminal/parked status itself (Finish `finished`, Set-on-leave `onleave`).
 *
 * WHY THIS EXISTS AND WHY IT IS NOT AN OPTIMISATION: the slot holds the encounter object as it was when
 * entered. After Finish writes `finished` to FHIR, this slot still holds the STALE copy saying
 * `in-progress` - so a parking clear would read the stale status, decide it is parkable, and PUT
 * `onleave` over a **just-finished visit**, reopening a closed clinical record. Terminal transitions
 * must clear, never park.
 */
  clearActive: () => void;
  /** Swap in a fresh object for the SAME encounter (e.g. Reopen) without treating it as a switch. */
  replaceActive: (next: ActiveEncounter) => void;
  /** Where the ONE note editor currently lives. Exactly one site renders it. */
  notesLocation: NotesLocation;
  setNotesLocation: (next: NotesLocation) => void;
}

export function useActiveEncounterStore(): ActiveEncounterApi {
  const { changeEncounter, readEncounter } = useEncounterServiceContext();
  const { currentUser, wpOrganization, selectedPractitionerRole } = useAuthServiceContext();
  const signedIn = Boolean(currentUser);
  const chart = usePatientServiceContext();
  const [active, setActiveState] = useState<ActiveEncounter | undefined>();
  const [notesLocation, setNotesLocationState] = useState<NotesLocation>('docked');
  // Mirror in a ref so a switch reads the true previous value rather than a stale closure, and so two
  // rapid switches cannot both read the same "previous" and park it twice.
  const activeRef = useRef<ActiveEncounter | undefined>(undefined);
  // A park belongs to the person and practice that switched: another signing in retires it before it is written.
  const parkScope = useSaveScope('active-encounter');
  const identity = `${currentUser?.fhir?.resourceType}/${currentUser?.fhir?.id}|${wpOrganization?.current?.id ?? ''}|${selectedPractitionerRole?.id ?? ''}`;
  const refreshScope = useSaveScope(`${identity}|${active?.item.patientId ?? ''}|${active?.encounter.id ?? ''}`);
  const current = useRef({ identity, chart });
  current.current = { identity, chart };
  const activeOwner = useRef(identity);

  const commit = useCallback((next: ActiveEncounter | undefined) => {
    // A -> B -> A also retires A's first read, even when React batches the selections.
    refreshScope.renew();
    activeOwner.current = current.current.identity;
    // A notes pane with NO active encounter has nothing to write to, and leaving it non-docked
    // would let it reappear against the next unrelated encounter, pointed at a different patient.
    // EVERY path that empties the slot funnels through `commit`, so the reset lives HERE.
    if (!next) setNotesLocationState('docked');
    activeRef.current = next;
    setActiveState(next);
  }, [refreshScope]);

  const setActive = useCallback(async (next: ActiveEncounter | undefined) => {
    const previous = activeRef.current;
    commit(next); // switch the UI first - the park is bookkeeping and must not gate responsiveness
    const operation = parkScope.start();
    await switchActiveEncounter({
      previous: previous?.encounter,
      next: next?.encounter,
      changeEncounter: (id, change) => operation.step(() => changeEncounter(id, change, { transport: operation.transport }), true),
    });
  }, [commit, changeEncounter, parkScope]);

  const clearActive = useCallback(() => {
    // The notesLocation reset is authoritative inside `commit` (gated on `!next`) - see its comment.
    // Nothing to repeat here; this call alone covers it.
    commit(undefined);
  }, [commit]);

  const replaceActive = useCallback((next: ActiveEncounter) => commit(next), [commit]);

  useEffect(() => onViewerChange(() => commit(undefined)), [commit]);
  useEffect(() => {
    if (activeOwner.current !== identity) commit(undefined);
  }, [identity, commit]);

  const adoptFresh = useCallback((encounter: Encounter) => {
    const held = activeRef.current;
    if (!held || activeOwner.current !== current.current.identity || encounter.resourceType !== 'Encounter'
      || encounter.id !== held.encounter.id || encounter.subject?.reference !== `Patient/${held.item.patientId}`) return;
    const showing = current.current.chart;
    const sameChart = showing.patientState?.id === held.item.patientId && showing.encounterState?.id === encounter.id;
    // A returned write may already have moved the chart ahead of this read or broadcast.
    if (sameChart && showing.encounterState?.subject?.reference === encounter.subject?.reference
      && compareVersions(showing.encounterState, encounter) === 1) encounter = showing.encounterState;
    const order = compareVersions(encounter, held.encounter);
    // An unversioned old event must not revive a finished visit. A newer explicit Reopen can.
    if (order !== 1 && !(order === undefined && closed(encounter) && !closed(held.encounter))) return;
    commit({ encounter, item: { ...held.item, encounter, status: deriveStatus(held.item.appointment, encounter) } });
    // Browsing another patient's chart must not move its encounter selection behind the clinician's back.
    if (sameChart) showing.setEncounterState(encounter);
  }, [commit]);

  const refreshNow = useRef<() => void>(() => {});
  useLiveDayEvents((event) => {
    if (event.kind === 'encounter' && (!event.removed || closed(event.resource))) adoptFresh(event.resource);
  }, () => refreshNow.current());

  useEffect(() => {
    const id = active?.encounter.id;
    // This provider wraps the app. An authenticated read belongs only to an explicitly opened visit.
    if (!signedIn || !id) return;
    let live = true;
    let reading: ReturnType<typeof refreshScope.start> | undefined;
    const refresh = async () => {
      if (!live || reading || document.visibilityState === 'hidden' || activeOwner.current !== identity || activeRef.current?.encounter.id !== id) return;
      const operation = refreshScope.start(10_000);
      reading = operation;
      try {
        const encounter = await operation.step(() => readEncounter(id, operation.transport));
        adoptFresh(encounter);
      } catch {
        // A failed read says nothing about the visit's status; the next event, focus or fallback retries it.
      } finally {
        operation.retire();
        if (reading === operation) reading = undefined;
      }
    };
    refreshNow.current = () => { void refresh(); };
    void refresh();
    const stopWrite = onWriteChange((type) => { if (type === 'Encounter') void refresh(); });
    const onFocus = () => { void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = window.setInterval(() => {
      if (activeRef.current && !closed(activeRef.current.encounter)) void refresh();
    }, 15_000);
    return () => {
      live = false;
      reading?.retire();
      refreshNow.current = () => {};
      stopWrite();
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [active?.encounter.id, active?.item.patientId, identity, signedIn, readEncounter, refreshScope, adoptFresh]);

  const setNotesLocation = useCallback((next: NotesLocation) => setNotesLocationState(next), []);

  return useMemo(
    () => ({ active, setActive, clearActive, replaceActive, notesLocation, setNotesLocation }),
    [active, setActive, clearActive, replaceActive, notesLocation, setNotesLocation],
  );
}

const ActiveEncounterContext = createContext<ActiveEncounterApi | undefined>(undefined);
export const ActiveEncounterProvider = ActiveEncounterContext.Provider;

/** The slot when mounted, undefined otherwise - for surfaces that also render outside a clinician session. */
export function useOptionalActiveEncounterContext(): ActiveEncounterApi | undefined {
  return useContext(ActiveEncounterContext);
}

export function useActiveEncounterContext(): ActiveEncounterApi {
  const ctx = useContext(ActiveEncounterContext);
  if (!ctx) throw new Error('useActiveEncounterContext must be used within an ActiveEncounterProvider');
  return ctx;
}
