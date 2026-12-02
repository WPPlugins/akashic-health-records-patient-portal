import { recordingTarget, useFinishReserved } from '../../../services/scribe/recordingDisposition';
import { OwnEntryQuestion } from '../../../components/ui/own-entry-question';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { formatFhirHumanName } from '../../../utils/fhirHumanName';
import { formatFhirDateTimeForDisplay } from '../../../utils/fhirDateTimeDisplay';
import { visitWhen } from '../../../utils/visitWhen';
import type { Encounter, Patient } from 'fhir/r4';
import { Check, Loader2, TriangleAlert, PencilLine, Save } from 'lucide-react';
import {
  useEncounterClinicalNote,
  type NoteSaveStatus,
  type NoteDraftStatus,
} from './useEncounterClinicalNote';
import { ScribeDraftPanel } from './ScribeDraftPanel';
import { ScribeConsentControl } from './ScribeConsentControl';
import { ScribeRecorderPanel } from './ScribeRecorderPanel';
import { useScribeRecordingSession } from '../../../services/scribe/ScribeRecordingOwner';
import { useOptionalScribeService, type DraftResolution } from '../../../services/ScribeService';
import { useOptionalBillingContext } from '../../../services/BillingContext';
import { useOptionalAuthServiceContext } from '../../../services/AuthService';
import { useNoteRecordProposals, type AlreadyFiled } from './useNoteRecordProposals';
import { useFiledToEncounter } from './useFiledToEncounter';
import { RECORD_ACTIONS } from '../../../utils/recordActions';
import { toast } from 'sonner';
import type { RecordProposal } from '../../../utils/recordProposals';
import { describeWhereAddedItemsGo } from '../../../utils/describeFilingTarget';
import { AddAnythingElse, RecordProposals } from './RecordProposals';
import { FileProposedItem } from './FileProposedItem';
import { AddSomethingElse } from './AddSomethingElse';
import { DocumentReferenceModal } from '../../../modals/DocumentReferenceModal';
import { usePatientServiceContext } from '../../../services/PatientService';
import { CheckTheNote } from './CheckTheNote';
import { useFrequentRecordItems } from './useFrequentRecordItems';
import { RecordVitalsSheet } from './RecordVitalsSheet';
import { vitalsVisit } from '../../../utils/vitalsVisit';

const SAVE_LABEL: Record<NoteSaveStatus, React.ReactNode> = {
  saving: <span className="inline-flex items-center gap-1 text-ink-muted"><Loader2 className="w-3 h-3 animate-spin" />Saving note to the patient's record…</span>,
  saved: <span className="inline-flex items-center gap-1 font-medium text-sage-ink"><Check className="w-3 h-3" />Note saved to record</span>,
  unsaved: <span className="inline-flex items-center gap-1 text-ink-muted"><PencilLine className="w-3 h-3" />Draft · not in the patient's record</span>,
  error: <span className="inline-flex items-center gap-1 text-destructive"><TriangleAlert className="w-3 h-3" />The note was not saved to the patient's record. Your text is still here.</span>,
  // Neither is offered again: the saved note is reviewed first, and the text and its draft stay as they are.
  conflict: <span className="inline-flex items-center gap-1 text-destructive font-medium"><TriangleAlert className="w-3 h-3" />The saved note was changed in another window or by someone else. Your text was not saved, but it is still here.</span>,
  unconfirmed: <span className="inline-flex items-center gap-1 text-destructive font-medium"><TriangleAlert className="w-3 h-3" />We are not sure your note was saved. Your text is still here. Check the saved note before you save again.</span>,
  // An untouched note is still a draft, and the deck says so before anything is typed.
  idle: <span className="inline-flex items-center gap-1 text-ink-muted"><PencilLine className="w-3 h-3" />Draft · not in the patient's record</span>,
};

/**
 * E3 - what the autosave has done, said while the note is NOT yet in the record.
 *
 * EVERY ONE OF THESE ALSO SAYS "not in the record yet", and that repetition is deliberate. The tab
 * above this editor shouts `VISIBLE IN PATIENT'S RECORD` - which describes the MODE, not this text - and
 * with the draft now durable and readable by a colleague, "saved" on its own would be read as "filed".
 *
 * `draft-failed` must never be quiet. E3's whole promise is that the clinician stops thinking about
 * saving, so an unreported failure is worse than no autosave at all: they have been taught to trust it,
 * and they will close the tab.
 */
const DRAFT_LABEL: Record<NoteDraftStatus, React.ReactNode> = {
  'draft-saving': <span className="inline-flex items-center gap-1 text-faint"><Loader2 className="w-3 h-3 animate-spin" />Saving draft…</span>,
  'draft-saved': <span className="inline-flex items-center gap-1 text-ink-muted"><Check className="w-3 h-3" />Draft saved · not in the patient's record</span>,
  'draft-failed': <span className="inline-flex items-center gap-1 text-destructive font-medium"><TriangleAlert className="w-3 h-3" />Draft not saved. Your text is only on this computer. Copy it or use Save to record before you leave.</span>,
  // Says "another window", never "someone else". Since the draft is keyed per author this can only be
  // the same practitioner in two places, and blaming a colleague would send them chasing a person who is
  // not there.
  'draft-conflict': <span className="inline-flex items-center gap-1 text-destructive font-medium"><TriangleAlert className="w-3 h-3" />This note changed in another window. Autosave is off. Copy your text before leaving.</span>,
  // An untouched note is still a draft, and the deck says so before anything is typed.
  idle: <span className="inline-flex items-center gap-1 text-ink-muted"><PencilLine className="w-3 h-3" />Draft · not in the patient's record</span>,
};

interface Props { patient?: Patient; encounter?: Encounter; onVitalsSaved?: () => void; }

// The document form files to the patient the page has open, so it opens only when that is this note's patient.
const AddDocumentFor: React.FC<{ patient: Patient; encounter?: Encounter; onClose: () => void }> = ({ patient, encounter, onClose }) => {
  const { patientState } = usePatientServiceContext();
  if (patientState?.id !== patient.id) return null;
  const when = encounter ? visitWhen(encounter) : undefined;
  return <DocumentReferenceModal
    isOpen
    title="Add a document"
    visitContext={{ patientName: formatFhirHumanName(patient.name), when: when ? formatFhirDateTimeForDisplay(when) : undefined }}
    onClose={onClose}
  />;
};

/** A user-paced retry, bounded: past this the draft is left to its retention rather than asked about again. */
const DRAFT_CLEANUP_ATTEMPTS = 3;
type OwedCleanup = { jobId: string; working: boolean; attempts: number; why: 'unconfirmed' | 'already-saved' };

export const ClinicalNoteEditor: React.FC<Props> = ({ patient, encounter, onVitalsSaved }) => {
  // WHERE AN OPENED ITEM BELONGS. This editor is not remounted when the practice, patient or visit changes, so an
  // item is held with the place it was opened in and is open only while that place holds: a form opened for one is
  // never shown, or filed, as another's.
  const auth = useOptionalAuthServiceContext();
  const finishing = useFinishReserved(recordingTarget(patient?.id, encounter?.id));
  const practiceId = auth?.currentOrganization?.id;
  const openedIn = `${practiceId ?? ''}|${patient?.id ?? ''}|${encounter?.id ?? ''}`;
  // A draft cleanup belongs to the viewer too. Each opening, and leaving, moves the number, so a late answer from
  // an earlier opening is ignored even after a return to the same visit.
  const cleanupScope = `${auth?.currentUser?.fhir?.id ?? ''}|${openedIn}`;
  const openingRef = useRef(0);
  useLayoutEffect(() => {
    openingRef.current += 1;
    return () => { openingRef.current += 1; };
  }, [cleanupScope]);

  const {
    text, onChange, status, saveToRecord, mergeDraft, appendDraft, committedHolds, loaded, loadFailed, retryLoad,
    draftStatus, conflictingServerText, reviewSaved, reviewing, savedText, source, setSource, editing, onExternalInput,
  } = useEncounterClinicalNote(patient, encounter, cleanupScope);
  // The OPTIONAL accessor, deliberately. This is the primary surface a clinician writes a note on;
  // the scribe is a paid add-on layered onto it, and an add-on must never be able to take down note
  // writing. Absent no panel, no resolve, and a one-time console error - see useOptionalScribeService.
  const scribe = useOptionalScribeService();
  // The AI Notes add-on. Only it reads a just-saved note with a model; unknown is not entitled.
  const aiNotesEnabled = useOptionalBillingContext()?.entitlements?.aiNotesEnabled === true;
  // Until the saved note is read, an empty box would pass for a note not yet started.
  const reading = Boolean(patient?.id && encounter?.id) && !loaded && !loadFailed;
  // Nothing may edit a note whose saved text is not in hand: still reading, or the read failed.
  const unread = reading || loadFailed;
  const canSave = !finishing && !loadFailed && !reading && (status === 'unsaved' || status === 'error');

  // WHAT THE NOTE JUST SAVED OFFERS TO PUT ON THE RECORD. It fires on save rather than behind a button
  // - Spencer: "on-demand-only means the practitioners who most need it are the ones who never press
  // the button." Nothing is filed by any of it; the clinician decides each item, one at a time.
  const filedToEncounter = useFiledToEncounter();
  const filedEncounterId = encounter?.id;
  const alreadyFiled = useCallback<AlreadyFiled>(
    (kinds) => (patient && filedEncounterId ? filedToEncounter(kinds, patient, filedEncounterId) : Promise.resolve(new Set<string>())),
    [filedToEncounter, patient, filedEncounterId],
  );
  const recordProposals = useNoteRecordProposals(text, cleanupScope, alreadyFiled);

  // WHAT THIS CLINICIAN ADDS MOST, kept on the server so it follows them between machines - Spencer's
  // ruling of 2026-09-04. Read through a tolerant accessor like everything else layered onto this
  // editor: absent its provider there is simply no shortcut group.
  const frequent = useFrequentRecordItems();


  // The one item being added, if any. Held here rather than inside the list because the overlay that
  // files it reaches nine resource services, and mounting it only while an item is open keeps those out
  // of the note editor's own dependencies.
  const [addingId, setAddingId] = useState<{ id: string; openedIn: string } | undefined>();
  // An item picked from the search rather than offered by the note. It is a proposal like any other -
  // the same overlay, the same required rule, the same write - it simply has nothing prefilled.
  const [chosen, setChosen] = useState<{ proposal: RecordProposal; openedIn: string } | undefined>();
  const [documentOpenedIn, setDocumentOpenedIn] = useState<string | undefined>();
  const [vitalsOpen, setVitalsOpen] = useState(false);
  const recordingVisit = !finishing && !loadFailed && encounter?.status === 'in-progress'
    ? vitalsVisit(encounter, patient?.id, encounter.id)
    : undefined;
  // A DEPARTURE RETIRES WHAT WAS OPEN. Hiding an opening while elsewhere is not enough: coming back to the same
  // practice, patient and visit would match it again and revive the old form. So leaving retires both selections, in
  // the render that sees the change, and returning asks for a new choice.
  const [openingsFor, setOpeningsFor] = useState(openedIn);
  if (openingsFor !== openedIn) {
    setOpeningsFor(openedIn);
    setChosen(undefined);
    setAddingId(undefined);
    setVitalsOpen(false);
  }
  if (vitalsOpen && !recordingVisit) setVitalsOpen(false);
  // Filed and offering suggestions: the note compacts to leave them room.
  const filed = status === 'saved' && recordProposals.attempted;

  const chosenHere = chosen?.openedIn === openedIn ? chosen.proposal : undefined;
  const addingIdHere = addingId?.openedIn === openedIn ? addingId.id : undefined;
  const adding = chosenHere
    ?? recordProposals.proposals.find((entry) => entry.proposal.id === addingIdHere)?.proposal;

  // S6. The scribe draft is scaffolding: it is deleted once its content has actually reached
  // the chart, and NOT before. `acceptedDraft` is the recording this note's text came (partly) from, by
  // its job: a practitioner who never touched a draft does not destroy one by saving a note they typed,
  // and cleanup names that recording, never a newer one now at the same visit.
  const acceptedDraft = useRef<{ jobId: string; body?: string; opening: number } | null>(null);
  // A draft not added because the saved note may already hold an edited copy. Its cleanup stays unconfirmed.
  const [heldDraft, setHeldDraft] = useState<{ jobId: string; text: string } | null>(null);
  const [resolvedJobId, setResolvedJobId] = useState<string | null>(null);
  // The panel closes only when the recording it shows is the one resolved.
  const [panelJobId, setPanelJobId] = useState<string | null>(null);
  // Kept apart from the note's save status: a saved note stays saved whatever its cleanup does.
  const [owedCleanup, setOwedCleanup] = useState<OwedCleanup | null>(null);
  // The draft was already in the note - a reopened visit - rather than just added to it.
  const [draftRestored, setDraftRestored] = useState<boolean | 'held'>(false);
  // Owned here rather than fetched twice: the consent control does the lookup and the recorder reads its
  // answer, so the two can never disagree on screen.
  const [recordingPermitted, setRecordingPermitted] = useState(false);
  // Owned here because it crosses BOTH scribe panels: the recorder knows audio was sent, and only the
  // draft panel can tell the practitioner what became of it. Without this the draft panel fetched once on
  // mount, so a note that arrives 60-90s later never appeared - watched a clinician wait 151
  // seconds at an empty panel while the finished note sat on the server.
  const [recordingSentAt, setRecordingSentAt] = useState<number | null>(null);
  const patientId = patient?.id;
  const encounterId = encounter?.id;
  // Where a host holds the recording (the meeting window), the send can finish while this editor is not
  // mounted; the session keeps when, so a reopened note still waits for its draft.
  const recordingSession = useScribeRecordingSession(encounterId, patientId);

  // E2 - the draft arrives on its own, so the arrival and the merge are two separate moments.
  // The merge must wait for the committed note to load (see `loaded` on the hook), and a draft can easily
  // land first: it is fetched by a sibling panel on its own schedule.
  const [arrivedDraft, setArrivedDraft] = useState<{ jobId: string; text: string; createdAtMs?: number; opening: number } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const caretRef = useRef<{ start: number; end: number; scrollTop: number } | null>(null);

  useEffect(() => {
    acceptedDraft.current = null;
    setResolvedJobId(null);
    setPanelJobId(null);
    setOwedCleanup(null);
    setHeldDraft(null);
    setDraftRestored(false);
    setArrivedDraft(null);
    // Cleared with the rest: a pending recording belongs to the encounter it was made in, and carrying it
    // across would promise the NEXT patient's note a draft that is being written for the previous one.
    setRecordingSentAt(null);
  }, [cleanupScope]);

  const onDraftReady = useCallback((jobId: string, draftText: string, createdAtMs?: number) => {
    setArrivedDraft({ jobId, text: draftText, createdAtMs, opening: openingRef.current });
    setPanelJobId(jobId);
  }, []);

  useEffect(() => {
    if (!arrivedDraft || !loaded) return;
    if (arrivedDraft.opening !== openingRef.current) { setArrivedDraft(null); return; }

    /*
 THE CARET IS SAVED BEFORE THE MERGE, NOT AFTER. The draft lands 60-90 seconds after Finish, so
 the clinician is quite likely typing when it does - and a controlled <textarea> whose `value` prop
 changes has its selection reset by the DOM. Appending at the END means the offsets stay valid, so
 restoring the same two numbers puts them back exactly where they were, mid-word if that is where
 they were. `scrollTop` too: jumping the viewport to the bottom of a long note is the same
 interruption wearing different clothes.
 */
    const el = textareaRef.current;
    if (el && typeof document !== 'undefined' && document.activeElement === el) {
      caretRef.current = { start: el.selectionStart, end: el.selectionEnd, scrollTop: el.scrollTop };
    }

    const merged = mergeDraft(arrivedDraft.jobId, arrivedDraft.text, arrivedDraft.createdAtMs);
    // Nothing moved nothing to restore. Leaving a stale snapshot here would make the NEXT text change
    // yank the caret to a position from minutes ago.
    if (merged !== 'appended') caretRef.current = null;
    // A draft already in the note counts too: a reopened visit must still clean it up.
    if (merged === 'appended' || merged === 'present') {
      acceptedDraft.current = { jobId: arrivedDraft.jobId, body: arrivedDraft.text, opening: arrivedDraft.opening };
    }
    if (merged === 'held') setHeldDraft({ jobId: arrivedDraft.jobId, text: arrivedDraft.text });
    // Reopened with this draft already in the saved note: the earlier cleanup did not land, so offer it.
    if (merged === 'present' && committedHolds(arrivedDraft.jobId, arrivedDraft.text)) {
      const jobId = arrivedDraft.jobId;
      setOwedCleanup((owed) => owed ?? { jobId, working: false, attempts: 0, why: 'already-saved' });
    }
    setDraftRestored(merged === 'held' ? 'held' : merged !== 'appended');

    setArrivedDraft(null);
  }, [arrivedDraft, loaded, mergeDraft, committedHolds]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    const saved = caretRef.current;
    if (!el || !saved) return;
    caretRef.current = null;
    el.setSelectionRange(saved.start, saved.end);
    el.scrollTop = saved.scrollTop;
  }, [text]);

  const insertFromDraft = useCallback((next: string, jobId: string) => {
    if (unread) return;
    if (acceptedDraft.current?.jobId !== jobId) acceptedDraft.current = { jobId, opening: openingRef.current };
    onChange(next);
  }, [onChange, unread]);

  const addHeldDraft = useCallback(() => {
    if (!heldDraft || unread) return;
    appendDraft(heldDraft.jobId, heldDraft.text.trim());
    acceptedDraft.current = { jobId: heldDraft.jobId, body: heldDraft.text, opening: openingRef.current };
    setHeldDraft(null);
    setDraftRestored(false);
  }, [heldDraft, appendDraft, unread]);

  // A newer draft that arrived meanwhile keeps its panel and its pending state.
  const resolveAccepted = useCallback(async (jobId: string, opening: number, why: OwedCleanup['why']) => {
    if (!scribe || !patientId || !encounterId) return;
    setOwedCleanup((owed) => ({ jobId, working: true, why, attempts: (owed?.jobId === jobId ? owed.attempts : 0) + 1 }));
    let result: DraftResolution;
    try {
      result = await scribe.resolveDraft(patientId, encounterId, jobId, 'accepted');
    } catch (error) {
      // Non-fatal by design: the note IS in the record. The draft stays until a retry or its retention TTL.
      console.error('Failed to resolve the scribe draft after saving the note', error);
      result = 'unconfirmed';
    }
    if (openingRef.current !== opening) return;
    if (result === 'unconfirmed') {
      setOwedCleanup((owed) => (owed?.jobId === jobId ? { ...owed, working: false, why: 'unconfirmed' } : owed));
      return;
    }
    setOwedCleanup((owed) => (owed?.jobId === jobId ? null : owed));
    if (acceptedDraft.current?.jobId === jobId) acceptedDraft.current = null;
    if (result === 'superseded') return;
    setResolvedJobId(jobId);
    scribe.notifyDraftsChanged?.();
  }, [scribe, patientId, encounterId]);

  const save = useCallback(async () => {
    // Frozen before the save: committing can clear the merged marker, and a newer recording can arrive while it waits.
    const opening = openingRef.current;
    const accepted = acceptedDraft.current;
    const saved = await saveToRecord();

    // ONLY ON A CONFIRMED SAVE, for the same reason the scribe resolve below is: offering to add items
    // from a note that did not reach the record would invite the clinician to file pieces of a note
    // that does not exist. Deliberately NOT awaited - reading the note takes a model call, and the save
    // is finished; making the button wait on a suggestion would make the fast path pay for the slow one.
    //
    // AND ONLY WITH THE AI NOTES ADD-ON. The read is a metered model call; a practice without the add-on
    // gets the same reading on demand from Check the note (deck "Without the scribe add-on"), never on
    // every save.
    if (saved && aiNotesEnabled && openingRef.current === opening) void recordProposals.offerFrom(text, 'save');

    // ONLY ON A CONFIRMED SAVE. The audio is already deleted by the time a draft exists, so resolving
    // one after a failed save would destroy the generated note with nothing left to retry from. This is
    // the single ordering constraint the whole draft lifecycle rests on.
    if (!saved || !accepted || accepted.opening !== opening || !scribe || openingRef.current !== opening) return;
    await resolveAccepted(accepted.jobId, opening, 'unconfirmed');
  }, [saveToRecord, scribe, text, recordProposals, aiNotesEnabled, committedHolds, resolveAccepted]);

  return (
    <div className="flex flex-col gap-1.5">
      {/*
        Consent first, then the draft — the order on screen matches the order in the pipeline, and a
        practitioner who has not yet asked the patient should see that before anything else about
        recording. Both are behind the same optional-service guard: the scribe is an add-on and must never
        be able to take down note writing.
      */}
      {scribe && (
        <ScribeConsentControl
          patientId={patientId}
          encounterId={encounterId}
          onPermittedChange={setRecordingPermitted}
        />
      )}
      {scribe && (
        <ScribeRecorderPanel
          patientId={patientId}
          encounterId={encounterId}
          encounterStatus={encounter?.status}
          permitted={recordingPermitted}
          onRecordingSent={() => setRecordingSentAt(Date.now())}
        />
      )}
      {scribe && !(resolvedJobId && resolvedJobId === panelJobId) && (
        <ScribeDraftPanel
          key={cleanupScope}
          patientId={patientId}
          encounterId={encounterId}
          noteText={text}
          onInsert={insertFromDraft}
          insertLocked={unread || finishing}
          onDraftReady={onDraftReady}
          pendingSince={recordingSession?.sentAt ?? recordingSentAt}
          restored={draftRestored}
        />
      )}
      {/*
        The pre-load collision: they were already typing here when a DIFFERENT draft of their own arrived
        from the server — the same practitioner having left this note open somewhere else.

        🔻 This used to also cover a COLLEAGUE's draft arriving, alongside a banner saying so. Spencer
        ruled on 2026-08-13 that practitioners do not share the clinical note at all, so the draft is now
        keyed per author and that state cannot occur. What remains is the two-windows case.
        ⛔ Still nothing is merged — splicing two prose drafts fabricates a note nobody wrote, even when
        both halves came from the same person — so both are shown and the human decides.
      */}
      {scribe && heldDraft && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-ink-muted">
          <span className="flex-1">
            This recording's draft may already be in your saved note, so we did not add it again.
          </span>
          <button type="button" className="btn btn-blue-ghost" onClick={addHeldDraft} disabled={finishing || unread}>Add it to the note</button>
        </div>
      )}
      {scribe && owedCleanup && !owedCleanup.working && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs text-ink-muted">
          <span className="flex-1">
            {owedCleanup.why === 'already-saved'
              ? 'This recorded draft is already in the saved note.'
              : 'The note is saved. The recording’s draft may still be stored.'}
            {owedCleanup.attempts >= DRAFT_CLEANUP_ATTEMPTS && ' It is deleted automatically later.'}
          </span>
          {owedCleanup.attempts < DRAFT_CLEANUP_ATTEMPTS && (
            <button
              type="button"
              className="btn btn-blue-ghost"
              onClick={() => void resolveAccepted(owedCleanup.jobId, openingRef.current, owedCleanup.why)}
            >
              Remove the draft
            </button>
          )}
        </div>
      )}
      {loadFailed && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-red-soft px-3 py-2 text-sm text-destructive">
          <TriangleAlert className="w-4 h-4" />
          <span className="flex-1">We could not load this visit's note, so you can't edit it yet.</span>
          <button type="button" className="btn btn-blue-ghost" onClick={retryLoad}>Try again</button>
        </div>
      )}
      {(status === 'conflict' || status === 'unconfirmed') && reviewSaved && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-red-soft px-3 py-2 text-sm text-destructive">
          <TriangleAlert className="w-4 h-4" />
          <span className="flex-1">See the note as it is saved now. Your text stays here. If you save after that, your text replaces the saved note.</span>
          <button type="button" className="btn btn-blue-ghost" onClick={() => void reviewSaved()} disabled={reviewing || finishing}>
            {reviewing ? 'Reading…' : 'Review the saved note'}
          </button>
        </div>
      )}
      {savedText !== undefined && (
        <details className="rounded-lg border border-border bg-blue-soft px-3 py-2 text-sm text-ink" open>
          <summary className="cursor-pointer font-medium">The note as it is saved now</summary>
          <pre className="whitespace-pre-wrap mt-2 max-h-48 overflow-y-auto text-xs">{savedText}</pre>
          <p className="mt-1 text-xs text-ink-muted">Compare this with your draft before you save again.</p>
        </details>
      )}
      {conflictingServerText !== undefined && (
        <details className="rounded-lg border border-border bg-red-soft px-3 py-2 text-sm text-ink">
          <summary className="cursor-pointer font-medium text-destructive">View the other saved draft</summary>
          <pre className="whitespace-pre-wrap mt-2 max-h-48 overflow-y-auto text-xs">{conflictingServerText}</pre>
        </details>
      )}

      {/*
        🚨 CARD 263 E6 — the height comes from `ak-prose-field--note` in index.css, NOT from a Tailwind
        utility. A utility was here all along and was INERT: `#…root textarea` sets a fixed `height` at
        specificity (1,0,1) and a class is (0,1,0), so this field rendered at the single-line 42px
        whatever the JSX asked for. ⛔ Do not "simplify" it back to a utility — it reads as equivalent and
        does nothing ⇒ `proseFieldHeight.test.ts`.
      */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/*
          🚨 THE DRAFT STATE WINS WHENEVER THE NOTE IS NOT IN THE RECORD, and "Unsaved changes" is what it
          replaces. That label was true and useless once autosave exists — it says nothing about whether
          the work is safe, which is now the only question the clinician has. Only `saved` (the text IS
          the committed text) and the commit's own in-flight and error states outrank it.
          `aria-live` because this is the one place a silent autosave failure gets announced.
        */}
        <div className="text-xs" aria-live="polite">
          {reading
            ? <span className="inline-flex items-center gap-1 text-faint"><Loader2 className="w-3 h-3 animate-spin" />Loading the saved note…</span>
            : status === 'unsaved' && draftStatus !== 'idle' ? DRAFT_LABEL[draftStatus] : SAVE_LABEL[status]}
        </div>
        {recordingVisit && (
          <button type="button" className="btn btn-blue-tonal" onClick={() => setVitalsOpen(true)}>
            Record vitals
          </button>
        )}
        {/* As the deck draws it: once the note is in the record, the row says whose note for which visit and
            there is nothing left to press. An edit after that makes it a draft again, and Save returns. */}
        {status === 'saved' ? (
          <div className="text-xs text-ink-muted">
            {[patient ? formatFhirHumanName(patient.name) : undefined, 'this visit'].filter(Boolean).join(' · ')}
          </div>
        ) : (
          <button type="button" className="btn btn-green" disabled={!canSave} onClick={save}>
            <Save className="w-4 h-4" />{status === 'saving' ? 'Saving…' : status === 'error' ? 'Retry save' : 'Save to record'}
          </button>
        )}
      </div>
      {auth?.currentUser?.fhir?.resourceType === 'Practitioner' && (
        <OwnEntryQuestion name="clinical-note-source" value={source} onChange={setSource} editing={editing} unansweredNote={status === 'saved' ? '' : undefined} disabled={status === 'saving' || finishing || unread} />
      )}
      <label htmlFor="clinical-note-editor" className="text-xs font-medium text-ink-muted">
        Clinical note
      </label>
      <textarea
        id="clinical-note-editor"
        ref={textareaRef}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onPaste={onExternalInput}
        onDrop={onExternalInput}
        // An empty box over a note that failed to load reads as "no note yet"; typing there would be lost.
        disabled={loadFailed || reading || finishing}
        aria-busy={reading || undefined}
        placeholder={reading ? 'Loading the saved note…' : 'Document this visit — assessment, plan and findings.'}
        // Once filed, the note compacts so the suggestions below have the room, as the deck draws it.
        data-filed={filed || undefined}
        className="w-full ak-prose-field--note resize-y rounded-lg border border-border bg-surface p-3 text-sm text-ink-strong focus:outline-none focus:ring-2 focus:ring-ring"
      />

      {/*
        WHAT THE NOTE DESCRIBED, offered after it reached the record.

        Nothing is drawn while the note is being read. A heading that appeared before there was anything
        under it would say the note described something and then show nothing, which reads as a failure
        on a save that worked.

        AND AN EMPTY EXTRACTION STILL REACHES THE MANUAL SEARCH, which is the case most worth getting
        right: a note nothing could be read out of belongs to the clinician who most needs the manual
        door. So this renders whenever a round has been offered, not only when it found something.
      */}
      {/*
        SHOWN ONCE A ROUND HAS RUN, NOT ONCE IT FOUND SOMETHING.

        WALKED AND FOUND, 2026-09-04. Gating on "are there any proposals" hides this whole panel when
        the extraction returns nothing - and the manual search lives inside it, so the clinician whose
        note nobody could read anything out of is the one left with no door at all. That is the case
        this flow calls the one most worth getting right, and the list component already handles it:
        it says "Nothing to add from this note" and offers the search. Only the call site was wrong.

        It is not hypothetical. The extraction route was refused on staging this afternoon, so every
        round came back empty - and with it the fallback disappeared from the product entirely.
      */}
      {/*
        THE ON-DEMAND DOOR, for before the note has been saved. The deck: "the same extraction, run on
        demand - a typed note is text too, so the practice without the add-on gets the same help from a
        button rather than continuously."

        It does NOT replace firing on save - Spencer: "on-demand-only means the practitioners who most
        need it are the ones who never press the button." Once a round has run this gives way to it.
      */}
      {text.trim() !== '' && (!recordProposals.attempted
        || (recordProposals.reading && recordProposals.origin === 'check')) && (
        <CheckTheNote
          checking={recordProposals.reading}
          onCheck={() => { void recordProposals.offerFrom(text); }}
        />
      )}

      {recordProposals.reading && recordProposals.origin === 'save' && (
        <div className="rounded-lg border border-border bg-blue-soft px-3 py-2 text-sm text-ink" role="status">
          <p>Checking the saved note for suggested record items…</p>
          <p className="text-ink-muted">Your note is saved. Suggestions are only added if you accept them.</p>
        </div>
      )}

      {!recordProposals.reading && recordProposals.attempted && (
        <RecordProposals
          proposals={recordProposals.proposals}
          failed={recordProposals.failed}
          onRetry={() => { void recordProposals.offerFrom(text, recordProposals.origin); }}
          // Add OPENS the item; it does not decide it. The decision is recorded once the write has
          // actually landed, because a decision cannot be taken back and a failed write would otherwise
          // leave the item reading as filed.
          onAdd={(id) => setAddingId({ id, openedIn })}
          onDecline={recordProposals.decline}
          // READ AT RENDER, not held in state. The wording turns over at midnight - "this visit -
          // today" becomes yesterday's - and a clinician writing up late is exactly who is on screen
          // when it does.
          filedTo={describeWhereAddedItemsGo(encounter, new Date())}
        />
      )}

      {/*
        MANUAL ENTRY, ONCE, WITH OR WITHOUT A ROUND. Remembered items and the by-kind forms are the clinician's own
        entry, not something the note was read for, so they open from an empty or unchanged note with no model
        call, after a reload too, and stay the one disclosure beside a round's suggestions. Keyed by where it was
        opened, so another practice, patient or visit starts it closed.
      */}
      {!loadFailed && (
        <AddAnythingElse key={openedIn}>
          <AddSomethingElse
            mostAdded={frequent.mostAdded}
            onAddDocument={patient ? () => setDocumentOpenedIn(openedIn) : undefined}
            onRecordVitals={recordingVisit ? () => setVitalsOpen(true) : undefined}
            onChoose={(kind, prefilled) => {
              const picked = Object.values(prefilled)[0] as { display?: string } | undefined;

              setChosen({
                openedIn,
                proposal: {
                  id: `chosen-${kind}`,
                  kind,
                  title: picked?.display
                    ?? RECORD_ACTIONS.find((action) => action.kind === kind)?.label
                    ?? kind,
                  reason: 'added by hand',
                  prefilled,
                },
              });
            }}
          />
        </AddAnythingElse>
      )}

      {recordingVisit && vitalsOpen && (
        <RecordVitalsSheet open onOpenChange={setVitalsOpen} patient={patient} encounter={recordingVisit} rowKey="visit" onSaved={onVitalsSaved} />
      )}

      {/* Mounted only while open, and only for the visit it was opened in. */}
      {patient?.id && documentOpenedIn === openedIn && (
        <AddDocumentFor patient={patient} encounter={encounter} onClose={() => setDocumentOpenedIn(undefined)} />
      )}

      {adding && (
        <FileProposedItem
          proposal={adding}
          patient={patient}
          encounter={encounter}
          onFiled={(id, values) => {
            // An item picked from the search was never offered on the note's own round, so it is not
            // recorded as a decision there - but it counts towards what this clinician adds most just
            // as much as one the note proposed.
            if (!chosenHere) recordProposals.add(id);
            // A suggestion's own row shows it was added; an item added by hand has nothing else to say so.
            else toast.success(`${RECORD_ACTIONS.find((action) => action.kind === adding.kind)?.label ?? 'Item'} added to the record.`);
            frequent.recordFiled(adding.kind, values);
          }}
          onClose={() => { setAddingId(undefined); setChosen(undefined); }}
        />
      )}
    </div>
  );
};
