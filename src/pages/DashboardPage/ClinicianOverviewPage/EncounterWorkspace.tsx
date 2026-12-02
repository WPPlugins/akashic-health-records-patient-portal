import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Encounter, Patient } from 'fhir/r4';
import { Activity, Pause, CheckCircle2, Clock, Loader2, Plus, Video } from 'lucide-react';
import './EncounterWorkspace.css';
import PresenceDot from '../../../components/PresenceDot/PresenceDot';
import { Card } from '../../../components/ui/card';
import { usePatientSnapshot } from '../../../hooks/usePatientSnapshot';
import { EncounterChartPanel } from './EncounterChartPanel';
import { PrescriptionAllergySummary } from '../../../components/PrescriptionAllergy/PrescriptionAllergyPanel';
import { deriveSinceLastVisit, SINCE_LAST_VISIT_SNAPSHOT_TYPES } from './sinceLastVisit';
import { SinceLastVisit } from './SinceLastVisitCard';
import { EncounterDocumentation } from './EncounterDocumentation';
import { useEncounterNotesContext } from './EncounterNotesContext';
import { hasSavedVisitNote, useSavedVisitNote } from './useSavedVisitNote';
import { ConditionModal } from '../../../modals/ConditionModal';
import { LiveFinishConfirmDialog } from './LiveFinishConfirmDialog';
import { EncounterVideoPane } from '../../../components/video/EncounterVideoPane';
import { useVideoServiceContext } from '../../../services/VideoService';
import { useEncounterServiceContext } from '../../../services/EncounterService';
import { HttpError } from '../../../services/HttpService';
import { moveEncounter } from '../../../utils/encounterChange';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { encounterContext } from '../../../services/video/videoContract';
import { registerEncounterFinisher, SAVE_VISIT_NOTE_FIRST } from '../../../components/video/encounterFinish';
import {
  admitFinish, finishBlockedMessage, isFinishRefusal, recordingTarget, unsettledRecording, useViewerEpoch,
  type FinishAdmission, type FinishRefusal,
} from '../../../services/scribe/recordingDisposition';
import { encounterIsVirtual } from '../../../utils/encounterClass';
import { isVideoPrevisit } from '../../../utils/videoPrevisit';
import { usePrevisitAppointment } from './usePrevisitAppointment';
import { useWebSocketServiceContext } from '../../../services/WebSocketService';
import { useActiveEncounterContext } from './ActiveEncounterContext';
import { deriveStatus, type QueueItem } from './encounterLifecycle';
import { VisitStatus } from './queueItemDisplay';
import { endedBookingWords, visitState } from '../../../utils/visitState';
import { useReopenReason } from './askReopenReason';
import { formatFhirHumanName } from '../../../utils/fhirHumanName';

const ageSex = (patient?: Patient): string => {
  const sex = patient?.gender ? patient.gender[0].toUpperCase() : '';
  if (!patient?.birthDate) return sex;
  const age = Math.floor((Date.now() - new Date(patient.birthDate).getTime()) / (365.25 * 864e5));
  return [String(age), sex].filter(Boolean).join(' · ');
};

interface Props {
  item: QueueItem;
  patient?: Patient;
  patientRead?: 'loading' | 'failed';
  onRetryPatient?: () => void;
  encounter: Encounter;
  /** Awaited: the visit stays held for this Finish until it resolves. */
  onFinish: (admission?: FinishAdmission) => void | Promise<void>;
  finishNoteNotice?: string;
  onSetOnLeave: () => void;
  onBringBackIn: () => void;
  /** - the reason is optional to the CALLER; the prompt below is what collects it. */
  onReopen: (reopenReason?: string) => void;
  busy?: boolean;
}

const ENCOUNTER_UPDATED = 'com.akashichealthrecords.fhir.encounter.updated';

const WITHHELD_START: Record<string, string> = {
  'agreements-outstanding': "The visit has not started: this patient's agreements are not all in place.",
  'agreements-unreadable': "The visit has not started: the patient's agreements could not be checked.",
  'agreements-changed': "The visit has not started: the patient's agreements changed as it was starting.",
  'basis-not-retained': 'The visit has not started yet. Check agreements to start it.',
};
const SESSION_REREAD_MS = 15_000;

const refusalOf = (error: unknown): string => {
  const said = error instanceof HttpError ? (error.body as { message?: unknown } | undefined)?.message : undefined;
  return typeof said === 'string' && said ? said : 'The visit could not be started. Try again in a moment.';
};

// The deliberate recheck for a held start: the clinician's own start of this visit, which the server admits afresh on
// the agreements in force now. Nothing here starts the visit on a timer or on a read. Each press belongs to this
// opening of this practice's visit and this viewer: once it closes or moves on, its answer or refusal is not shown.
const HeldStartRecheck: React.FC<{ item: QueueItem; encounterId: string; practiceRef?: string; onRefused: () => void }> = ({
  item, encounterId, practiceRef, onRefused,
}) => {
  const { replaceActive } = useActiveEncounterContext();
  const { changeEncounter } = useEncounterServiceContext();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const scope = useSaveScope(`${practiceRef ?? ''}|${encounterId}`, () => {
    setBusy(false);
    setRefusal(undefined);
  });
  const start = async () => {
    const operation = scope.start();
    setBusy(true);
    setRefusal(undefined);
    try {
      const started = await operation.step(() => changeEncounter(encounterId, moveEncounter(['planned', 'arrived', 'triaged'], 'in-progress',
        (current) => ({ period: { ...current.period, start: current.period?.start ?? new Date().toISOString() } })),
        { transport: operation.transport }), true);
      if (!operation.belongs()) return;
      replaceActive({ item: { ...item, status: 'in-progress', encounter: started }, encounter: started });
    } catch (error) {
      if (isSaveRetired(error) || !operation.belongs()) return;
      setRefusal(refusalOf(error));
      onRefused();
    } finally {
      if (operation.belongs()) setBusy(false);
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-blue" onClick={() => void start()} disabled={busy}>
        {busy ? 'Checking agreements…' : 'Check agreements and start'}
      </button>
      {refusal && <span>{refusal}</span>}
    </div>
  );
};

// The server starts a video visit once both people are in the video; this unlocks the workspace in place.
// Mounted only for a previsit, so an ordinary workspace needs no socket. A start the server held back is said
// here, read from the participants' session record; reading it never starts the visit.
const PrevisitStartWatch: React.FC<{ item: QueueItem; encounterId: string; practiceRef?: string }> = ({ item, encounterId, practiceRef }) => {
  const { replaceActive } = useActiveEncounterContext();
  const { subscribe, unsubscribe } = useWebSocketServiceContext();
  const { call: videoCall, startWithheld, refreshSession } = useVideoServiceContext();
  const inThisCall = videoCall.phase !== 'idle' && videoCall.context === encounterContext(encounterId);
  useEffect(() => {
    if (!inThisCall) return;
    refreshSession();
    const timer = window.setInterval(refreshSession, SESSION_REREAD_MS);
    return () => window.clearInterval(timer);
  }, [inThisCall, refreshSession]);
  useEffect(() => {
    const onUpdated = (event: { data?: Encounter }) => {
      const next = event?.data;
      if (next?.id !== encounterId || next.status !== 'in-progress') return;
      replaceActive({ item: { ...item, status: 'in-progress', encounter: next }, encounter: next });
    };
    subscribe(ENCOUNTER_UPDATED, onUpdated);
    return () => unsubscribe(ENCOUNTER_UPDATED, onUpdated);
  }, [encounterId, item, replaceActive, subscribe, unsubscribe]);
  if (!inThisCall || !startWithheld) return null;
  return (
    <div className="mb-3 rounded-md border border-[var(--amber-line)] bg-amber-soft px-4 py-3 text-sm text-amber-ink">
      <p role="status">{WITHHELD_START[startWithheld.code] ?? 'The visit has not started yet.'}</p>
      <HeldStartRecheck item={item} encounterId={encounterId} practiceRef={practiceRef} onRefused={refreshSession} />
    </div>
  );
};

export const EncounterWorkspace: React.FC<Props> = ({ item, patient, patientRead, onRetryPatient, encounter, onFinish, finishNoteNotice, onSetOnLeave, onBringBackIn, onReopen, busy }) => {
  const { notesLocation, setNotesLocation } = useActiveEncounterContext();
  const previsit = isVideoPrevisit(encounter);
  // The booking as it stands now, so a cancel at the desk while the visit is open shows here.
  const booking = usePrevisitAppointment(encounter, item.patientId, item.appointment);
  const scheduled = previsit ? booking : item.appointment;
  // Read the record again whenever the visit itself changes (finish, reopen, on-leave), or the snapshot
  // goes on showing the visit as it stood when the panel opened.
  const [vitalsRevision, setVitalsRevision] = useState(0);
  const asOf = useMemo(() => new Date().toISOString(), [item.patientId, item.status, item.encounter?.meta?.versionId, vitalsRevision]);
  // The visit as this page last wrote it, which the record's history can trail by a minute or more.
  const knownVisit = useMemo(() => (item.encounter ? [item.encounter] : undefined), [item.encounter]);
  // `running` WAS DROPPED HERE and the sibling `EncounterFocusPanel` takes it - so on the workspace
  // the card never showed "Checking what's changed..." at all and painted a settled answer for the whole
  // load. Two mounts of one card, one of them silently in the wrong state.
  const { results, running } = usePatientSnapshot(
    patient, patient ? asOf : undefined, knownVisit, undefined, SINCE_LAST_VISIT_SNAPSHOT_TYPES,
  );
  const since = useMemo(() => deriveSinceLastVisit(results), [results]);
  const [diagnosisOpen, setDiagnosisOpen] = useState(false);

  // The dialog lives in `askReopenReason` and is shared with the queue's focus panel, which carries a
  // button with the identical label and used to reopen without asking anything at all. Dismissing it
  // never calls `onReopen`, so a cancel writes nothing.
  const { ask: promptThenReopen, dialog: reopenReasonDialog } = useReopenReason(onReopen);

  // SPEC §4.1 - THE VIDEO CALL ENDS BEFORE THE ENCOUNTER IS FINISHED. The server
  // trips the CARE-VIEW ANCHOR on the status flip, so finishing first would anchor an encounter whose
  // video is still running. That anchor IS the evidentiary record, which is why the ORDER is the
  // requirement and not a tidiness preference.
  const { endCallIfActive, call } = useVideoServiceContext();
  // Anchored on `idle` rather than a list of live phases, mirroring `EncounterVideoPane`: a phase added
  // later then fails SAFE - it keeps the in-call affordances rather than silently hiding them.
  const callIsThisEncounter = call.phase !== 'idle'
    && call.context === encounterContext(encounter.id ?? '');
  const notes = useEncounterNotesContext();
  const hasSavedNote = useSavedVisitNote(notes, callIsThisEncounter ? item.patientId : undefined, encounter.id);
  const [finishing, setFinishing] = useState(false);
  const [finishRefused, setFinishRefused] = useState<string | null>(null);
  // Each press belongs to its opening: another visit, viewer or practice, or leaving, ends it, and its pending
  // Finish no longer greys out the button for the opening that follows.
  const viewerEpoch = useViewerEpoch();
  const openingRef = useRef(0);
  useLayoutEffect(() => {
    openingRef.current += 1;
    setFinishing(false);
    return () => { openingRef.current += 1; };
  }, [item.patientId, encounter.id, viewerEpoch]);

  // A confirmation belongs to the visit and viewer who opened it; changing either retires it.
  const finishKey = `${viewerEpoch}|${item.patientId}|${encounter.id}`;
  const [confirmFinishKey, setConfirmFinishKey] = useState<string>();
  useLayoutEffect(() => setConfirmFinishKey(undefined), [finishKey]);
  const requestFinish = () => {
    // Refused before the live-call question too: there is nothing to confirm while the recording is undecided.
    const unsettled = unsettledRecording(recordingTarget(item.patientId, encounter.id));
    if (unsettled) { setFinishRefused(finishBlockedMessage(unsettled)); return; }
    setConfirmFinishKey(finishKey);
  };

  const handleFinish = async (): Promise<FinishRefusal | undefined> => {
    if (callIsThisEncounter && !hasSavedVisitNote(notes, item.patientId, encounter.id)) {
      setFinishRefused(SAVE_VISIT_NOTE_FIRST);
      return;
    }
    setConfirmFinishKey(undefined);
    // Checked and held before anything ends: the call, the note and the visit stay as they are on a refusal.
    const opening = openingRef.current;
    const admission = admitFinish(recordingTarget(item.patientId, encounter.id), () => openingRef.current === opening);
    if (isFinishRefusal(admission)) {
      const said = finishBlockedMessage(admission.blocked);
      if (said) setFinishRefused(said);
      return admission;
    }
    setFinishRefused(null);
    try {
      return await endThenFinish(admission);
    } finally {
      admission.release();
    }
  };
  const endThenFinish = async (admission: FinishAdmission): Promise<undefined> => {
    setFinishing(true);
    try {
      try {
        // The context also ends a meeting the practitioner has already left; idle alone is not proof it ended.
        await endCallIfActive(encounterContext(encounter.id ?? ''));
      } catch {
        // A failed teardown must not finish a possibly live visit. CallOverlay reports the provider error.
        return undefined;
      }
      // A newer opening while the call ended must not start another write for this one.
      if (!admission.holds()) return undefined;
      await onFinish(admission);
      return undefined;
    } finally {
      // Progress spans the note and visit writes too; an old completion cannot clear a newer opening's progress.
      if (admission.holds()) setFinishing(false);
    }
  };
  // Derive from the authoritative encounter (item.status is a stale queue snapshot - e.g. after a
  // queue-reopen or a scheduled->in-progress start it lags the real Encounter.status).
  const onLeave = encounter.status === 'onleave';
  const finished = encounter.status === 'finished';
  const stopped = encounter.status === 'cancelled' || encounter.status === 'entered-in-error';
  const started = encounter.status === 'in-progress';
  // Care already recorded outranks a later cancel or no-show: nothing ends here, staff check it.
  const needsChecking = visitState(booking?.status, encounter.status) === 'needs-checking';
  useLayoutEffect(() => {
    if (finished || stopped) setConfirmFinishKey(undefined);
  }, [finished, stopped]);

  // Board 15: on a phone the call covers this page, so its host finishes from inside the call - through
  // this same finish, so the call still ends before the encounter flips.
  const finishRef = useRef(handleFinish);
  finishRef.current = handleFinish;
  // A waiting room has nothing to finish, so the call offers no End visit until the visit starts.
  useEffect(() => {
    if (!callIsThisEncounter || finished || stopped || previsit) return undefined;
    return registerEncounterFinisher(encounterContext(encounter.id ?? ''), {
      finish: () => finishRef.current(),
      hasSavedNote,
    });
  }, [callIsThisEncounter, finished, stopped, previsit, encounter.id, hasSavedNote]);

  // A visit opened from the record or the open-visits list arrives with no reason on its item; the Encounter has it.
  const reason = item.reason ?? encounter.reasonCode?.[0]?.text;

  return (
    <Card flush className="gap-0 overflow-hidden">
      {previsit && encounter.id && <PrevisitStartWatch item={item} encounterId={encounter.id} practiceRef={encounter.serviceProvider?.reference} />}
      {/* header + lifecycle */}
      <div className="px-4 py-3 border-b border-line flex items-start gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1">
            {previsit
              ? <span className="ak-pill ak-pill--info gap-1.5"><Clock className="w-3.5 h-3.5" />Waiting room</span>
              : finished
              ? <span className="ak-pill gap-1.5"><CheckCircle2 className="w-3.5 h-3.5" />Finished</span>
              : stopped
              ? <span className="ak-pill gap-1.5">{encounter.status === 'cancelled' ? 'Visit cancelled' : 'Visit recorded in error'}</span>
              : onLeave || started
              ? <span className={`ak-pill gap-1.5 ${onLeave ? 'ak-pill--info' : 'ak-pill--warn'}`}>
                  {onLeave ? <><Pause className="w-3.5 h-3.5" />On hold</> : <><Activity className="w-3.5 h-3.5" />In progress</>}
                </span>
              // Opened before it was started: the words the queue and the focus panel use for it.
              : <VisitStatus item={{ ...item, status: deriveStatus(undefined, encounter) }} />}
            {needsChecking && <span className="ak-pill ak-pill--warn">Needs checking</span>}
            {/* A video visit says so before the call, as the deck's "Before the call" draws it. */}
            {encounterIsVirtual(encounter) && (
              <span className="enc-video-chip"><Video className="w-3.5 h-3.5" />Video visit</span>
            )}
            <PresenceDot reference={`Patient/${item.patientId}`} showOffline />
          </div>
          <div className="flex items-baseline gap-3 flex-wrap">
            <h1 className="ak-page-title">{item.patientName ?? patient?.name?.[0]?.text ?? 'Patient'}</h1>
            <span className="text-sm text-ink-muted tabular-nums">{ageSex(patient)}</span>
          </div>
          {reason && <p className="mt-1"><span className="enc-reason-label">Reason</span>{reason}</p>}
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto sm:gap-2.5">
          {previsit || stopped ? null : finished
            ? <button type="button" className="btn btn-green flex-1 sm:flex-none" disabled={busy} onClick={promptThenReopen}>
                <Activity className="w-4 h-4" />Reopen visit
              </button>
            : <>
                <button type="button"
                  className={onLeave ? 'btn btn-green flex-1 sm:flex-none' : 'btn bg-amber-100 text-amber-800 border border-amber-300 hover:bg-amber-200 flex-1 sm:flex-none'}
                  disabled={busy || finishing} onClick={onLeave ? onBringBackIn : onSetOnLeave}>
                  {onLeave
                    ? <><Activity className="w-4 h-4" aria-hidden="true" />Bring back in</>
                    : <><Pause className="w-4 h-4" aria-hidden="true" />Put on hold</>}
                </button>
                {/* Awaiting the teardown opens a window the old synchronous handler did not have —
                    a second click would fire a second `/end` at the same meeting and finish twice. */}
                <button type="button" className="btn btn-blue flex-1 sm:flex-none" disabled={busy || finishing} onClick={requestFinish}>
                  {finishing ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="w-4 h-4" aria-hidden="true" />}{finishing ? 'Finishing…' : 'Finish visit'}
                </button>
              </>}
        </div>
      </div>

      {needsChecking && (
        <p role="status" className="ak-notice mx-4 mt-3">
          This visit&apos;s booking is {endedBookingWords(booking?.status)}, but care is recorded here. Check with the front desk. The visit stays as it is.
        </p>
      )}
      {finishing && <p role="status" className="ak-notice mx-4 mt-3">Finishing the visit…</p>}
      {finishNoteNotice && <p role="alert" className="ak-notice ak-notice--error mx-4 mt-3">{finishNoteNotice}</p>}
      {finishRefused && (
        <div role="alert" className="ak-notice ak-notice--error mx-4 mt-3">
          {finishRefused}
          {notesLocation === 'meeting' && ' The recording is in the video meeting window.'}
          {notesLocation === 'floating' && ' The recording is in the floating notes window.'}
        </div>
      )}
      <div className="p-3 sm:p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* left: documentation */}
        <div className="space-y-4">
          {previsit && (
            <div className="ak-notice" data-testid="previsit-notice">
              This visit starts when you and the patient are both in the video. Notes, diagnoses and
              Finish open then.
            </div>
          )}
          {!previsit && notesLocation !== 'docked' && (
            <div className="rounded-xl border border-dashed border-line p-6 text-center">
              {/* 🔴 NAME THE RIGHT WINDOW. There are TWO places the note can be, and until card 128
                  sub-task 5a there was only one — so this line said "a floating window" unconditionally
                  and became FACTUALLY WRONG the day the meeting window could hold the note. A placeholder
                  that points at the wrong window is worse than a vague one: the practitioner goes looking
                  for a pane that is not open. Written as a switch on the location rather than generic
                  copy, because "it's somewhere else" does not help someone find it. */}
              <p className="text-sm text-ink-muted">
                {notesLocation === 'meeting'
                  ? 'Notes are open in the video meeting window.'
                  : 'Notes are open in a floating window.'}
              </p>
              <button type="button" className="btn btn-blue mt-3" onClick={() => setNotesLocation('docked')}>
                Dock back
              </button>
            </div>
          )}
          {/* 🚨 CARD 263 E6 — "Pop out notes" is a WINDOW UTILITY, not an action, and it used to be a
              full solid-blue button in its own row: 4,559px² of the same fill as "Finish encounter",
              sitting 147px above and 283px right of the card it controls (card 261, B64). It is now an
              icon in that card's own header, where what it acts on is unambiguous.
              ⭐ That also deletes one of B63's seven identical blues for free. */}
          {!previsit && notesLocation === 'docked' && (
              patientRead === 'loading' ? (
              <p role="status" className="p-3 text-sm text-ink-muted">Loading patient and visit note…</p>
            ) : patientRead === 'failed' ? (
              <p role="status" className="p-3 text-sm text-ink-muted">
                We could not load the patient’s record.{' '}
                <button type="button" className="btn btn-blue-ghost-sm" onClick={onRetryPatient}>Try again</button>
              </p>
            ) : <EncounterDocumentation
              patient={patient}
              encounter={encounter}
              onPopOut={() => setNotesLocation('floating')}
              onVitalsSaved={() => setVitalsRevision(revision => revision + 1)}
            />
          )}
          {/* Tonal, not solid: E6 demotes everything that is not "Finish encounter". Same role, lower
              priority — ⛔ NOT ghost, which reads as optional. */}
          {!previsit && !stopped && (
            <button type="button" className="btn btn-blue-tonal" onClick={() => setDiagnosisOpen(true)}>
              <Plus className="w-4 h-4" />Add diagnosis
            </button>
          )}
          {/* THERE IS DELIBERATELY NO "ADD TO THE RECORD" CONTROL HERE, AND IT IS NOT AN OVERSIGHT.
              A hand-built menu of three things - diet, glasses, risk - stood here, each opening a
              bespoke form of one or two invented fields. It was built ahead of the design and removed
              once the design existed.
              ⇒ WHAT REPLACES IT IS NOT A BUTTON. Adding to the record is NOTE-LED: saving the note
              proposes the items it described, each opening the real form condensed - what the note
              gave you, then what is still required, then the rest - and an Epic-style search is the
              fallback for anything the note did not cover. It fires on save rather than from a
              control somebody has to know to press, which is the whole reason a menu was wrong.
              ⛔ So do not re-add a button here. If the encounter needs an on-demand door before the
              note is saved, it belongs to that flow and shares its overlay, not a second one. */}
        </div>
        {/* right: patient picture */}
        <div className="space-y-4">
          {/* 🚨 E5 (card 263) — VIDEO IS NOT PART OF AN IN-PERSON VISIT'S SCREEN.
              📏 Measured on the live encounter: `class: AMB`, no location, no mention of telehealth
              anywhere in it — and "Start video" was still the largest control on the page (404px,
              full-width, 2.4× the painted area of anything else). For a clinician seeing patients in the
              room all day, the most prominent button on every encounter was the one they will never press.
              🔑 Telehealth is a LOCATION ⇒ [[project-booking-config-chain]], and the Encounter's own class
              already carries that answer — stamped at creation from the appointment's virtual Location,
              and again server-side by card 078 when a video session starts.
              ⚠️ OR A LIVE CALL, and that half is load-bearing: this pane also carries "this visit is
              running in the meeting window" and the care-team INVITE, which needs a patientId that exists
              nowhere else. Hiding it on a call that became video by the server-side path would strand a
              participant inside a meeting with no invite control — the same rule the ship gate already
              states in this file: gate the ENTRY POINT, never an in-call affordance. */}
          {(encounterIsVirtual(encounter) || callIsThisEncounter) && (
            <EncounterVideoPane
              encounterId={encounter.id!}
              encounterStatus={encounter.status}
              patientId={item.patientId}
              previsit={previsit}
              previsitSlot={scheduled}
            />
          )}
          {/* The deck's patient reference: one heading over what changed and the patient's problems. */}
          <h2 className="ak-section-title enc-ref-heading">Patient reference</h2>
          <PrescriptionAllergySummary patientId={item.patientId} />
          <SinceLastVisit result={since} running={running} />
          {/* 📐 CARD 772 — what replaced `Chart snapshot`, and why the heading changed with it.
              📏 Measured on a real visit: the six FHIR groups rendered as one line — "Nothing recorded
              currently in: Clinical · Diagnostics · Medications · Device · Care · Records." Honest, and
              the whole problem: it answers *which resource types hold something*, which is not a question
              anyone in a room is asking. ⇒ The problems the patient actually has, and touching one opens
              everything the record holds about it, across every practice — the SAME About lens the
              patient's own record renders, never a second clinician-side summary. */}
          <div>
            <EncounterChartPanel />
          </div>
        </div>
      </div>

      {diagnosisOpen && (
        <ConditionModal
          isOpen={diagnosisOpen}
          visitDiagnosis={{ encounter }}
          onClose={() => setDiagnosisOpen(false)}
          title="Add diagnosis"
          onSuccess={() => setDiagnosisOpen(false)}
        />
      )}

      {/* 🚨 CARD 307 — the confirmation that stands between a misclick and ending a live visit for
          everyone in it. Spencer's "accidentally end the meeting" case, which the grace window cannot
          reach because `/end` is an explicit destroy rather than a room emptying. */}
      {reopenReasonDialog}

      <LiveFinishConfirmDialog
        open={confirmFinishKey === finishKey}
        onOpenChange={(open) => { if (!open) setConfirmFinishKey(undefined); }}
        patientName={item.patientName || (patient?.id === item.patientId ? formatFhirHumanName(patient.name) : undefined) || encounter.subject?.display}
        liveCall={callIsThisEncounter}
        hasSavedNote={hasSavedNote}
        finishing={finishing}
        onConfirm={() => { if (confirmFinishKey === finishKey) void handleFinish(); }}
      />
    </Card>
  );
};
