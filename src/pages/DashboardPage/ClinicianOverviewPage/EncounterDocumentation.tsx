import React, { useState } from 'react';
import type { Encounter, Patient } from 'fhir/r4';
import { ExternalLink, Globe, Lock } from 'lucide-react';
import { ClinicalNoteEditor } from './ClinicalNoteEditor';
import { EncounterCarePlanPanel } from './EncounterCarePlanPanel';
import PatientNotes from '../../../components/PatientNotes/PatientNotes';
import { readTabMemory, writeTabMemory } from './encounterDocumentationTabMemory';
import { encounterHostReference } from './encounterLifecycle';
import { useOptionalAuthServiceContext } from '../../../services';
import { useVisitNoteLead, type VisitNoteLead } from './useVisitNoteLead';
import { useVisitNoteWriteBoundary, VisitNoteWriteAccessProvider } from './visitNoteWriteAccess';
import { viewerEpoch } from '../../../utils/writeThroughHold';
import { useIsPhoneWidth } from '../../../hooks/useIsPhoneWidth';
import './EncounterDocumentation.css';

type Mode = 'public' | 'private' | 'care-plan';
interface Props {
  patient?: Patient;
  encounter?: Encounter;
  /**
 * E6 - pop the note into a floating window.
 *
 * Passed IN rather than read from the encounter context here, because this component also renders
 * inside the floating window and inside the meeting window, where popping out again is meaningless.
 * The control appears only where the caller supplies a way to do it.
 */
  onPopOut?: () => void;
}

const CurrentVisitDocumentation: React.FC<Props> = props => {
  const lead = useVisitNoteLead(props.patient, props.encounter);
  return <DocumentationBody {...props} lead={lead} />;
};

export const EncounterDocumentation: React.FC<Props> = props => {
  const auth = useOptionalAuthServiceContext();
  return auth ? <CurrentVisitDocumentation {...props} /> : <DocumentationBody {...props} lead={{
    state: 'ready', mayWriteClinical: false, hostless: !encounterHostReference(props.encounter), reload: () => undefined,
    admitWrite: () => { throw new Error('We could not check who can write this visit note.'); },
  }} />;
};

const DocumentationBody: React.FC<Props & { lead: VisitNoteLead }> = ({ patient, encounter, onPopOut, lead }) => {
  const auth = useOptionalAuthServiceContext();
  const owner = JSON.stringify([viewerEpoch(), auth?.currentUser?.cognito?.sub, auth?.currentUser?.fhir?.id,
    auth?.currentOrganization?.id, patient?.id, encounter?.id]);
  //: remember the tab per encounter. A remount ( pane pops out, docks back, minimises)
  // used to drop a practitioner who was mid-PRIVATE-note back onto the PUBLIC editor with no warning.
  const encounterId = encounter?.id;

  /*
 - THE CLINICAL NOTE BELONGS TO THE PRACTITIONER HOSTING THE VISIT.

 > Spencer, 2026-08-13: "Only the practitioner hosting the encounter should be using the actual clinical
 > notes piece, all other practitioners should just have private notes all separate from each other."

 A second clinician on the encounter - a colleague pulled in, a specialist on a collaboration visit -
 gets the Private tab only. That is not a lesser surface: private notes are per-author already, carry
 their own visibility model (`me-only` / `all-staff` / `roles`) and are enforced author-only server-side.
 Do not "helpfully" let them into the clinical note. One visit has one record note, and two people
 typing into it is what this ruling exists to prevent.

 A visit that names no host has no visit note here, and the server refuses one.
 */
  // The OPTIONAL accessor, deliberately - the same rule learned on `ClinicalNoteEditor`. This
  // component IS the documentation surface; reading who the caller is only REFINES which tab it offers, so
  // it must never be able to blank the screen a practitioner is documenting a visit on. Absent unknown
  // `mayWriteClinicalNote` applies its own safe reading.
  const { mayWriteClinical, hostless } = lead;

  const [mode, setModeState] = useState<Mode>(
    () => (mayWriteClinical ? readTabMemory(encounterId) ?? 'public' : 'private'),
  );

  // Swap during render, not in an effect: an effect commits one frame late, and that frame would show the
  // previous encounter's tab under this one. Same reasoning as the draft swap in PatientNotes.
  // Who may write the clinical note is read after the visit opens, so the tab is chosen again the first time the
  // lead is confirmed: otherwise the lead returning to a visit always lands on Private. A later re-check that
  // flips the answer for a moment keeps the tab they are on.
  const [tabOwner, setTabOwner] = useState(encounterId);
  const [leadSeen, setLeadSeen] = useState(mayWriteClinical);
  if (tabOwner !== encounterId) {
    setTabOwner(encounterId);
    setLeadSeen(mayWriteClinical);
    setModeState(mayWriteClinical ? readTabMemory(encounterId) ?? 'public' : 'private');
  } else if (mayWriteClinical && !leadSeen) {
    setLeadSeen(true);
    setModeState(readTabMemory(encounterId) ?? 'public');
  }

  const setMode = (next: Mode) => {
    setModeState(next);
    writeTabMemory(encounterId, next);
  };
  const { visible: showClinical, access } = useVisitNoteWriteBoundary(lead, owner, mode !== 'private');

  // Never `public` for a non-host, whatever the remembered tab said. The memory predates this rule, so
  // a practitioner who was the host on a previous encounter would otherwise land straight in the clinical
  // editor on one where they are not.
  const isPublic = mode === 'public' && showClinical;
  // On a phone the tabs take the small button and the pop-out goes, as the phone frame draws the row.
  const isPhone = useIsPhoneWidth();
  const tabClass = isPhone ? 'btn btn-blue-ghost-sm' : 'btn btn-blue-ghost';
  // A PLAN IS CLINICAL AUTHORSHIP, so it is gated exactly as the clinical note is - same reasoning as the
  // line above. A practitioner who was the host on a previous encounter must not land on it here, because
  // the remembered tab predates the rule.
  const isCarePlan = mode === 'care-plan' && showClinical;

  return (
    <div className="overflow-hidden">
      {/* toggle */}
      <div className="flex items-center gap-2 border-b border-line bg-sunken p-2">
        <div className="btn-segmented ahr-note-tabs min-w-0 max-w-full overflow-x-auto" role="group" aria-label="Note">
          {/* The clinical tab does not exist for a non-host — not disabled, ABSENT. A greyed control on a
              clinical surface invites a support call; the honest reading is that this is not their note. */}
          {showClinical && (
            <button type="button" onClick={() => setMode('public')} aria-pressed={isPublic}
              className={tabClass} disabled={!access.allowed}>
              Clinical note
            </button>
          )}
          <button type="button" onClick={() => setMode('private')} aria-pressed={!isPublic}
            className={tabClass}>
            Private note
          </button>
          {/* The plan outlives the encounter, unlike either note. That is said by where it appears
              afterwards, not by making it awkward to write here. Gated with the clinical note because a
              plan is clinical authorship rather than a per-author note. */}
          {showClinical && (
            <button type="button" onClick={() => setMode('care-plan')} aria-pressed={isCarePlan}
              className={tabClass} disabled={!access.allowed}>
              Care plan
            </button>
          )}
        </div>

        {/* 🚨 CARD 263 E6 — the window utility lives on the card it acts on, as an ICON.
            📏 It was a full solid-blue button 147px above and 283px right of this card (card 261, B64),
            carrying the same fill as "Finish encounter" — the terminal action of the whole visit.
            ⛔ Icon-only is acceptable HERE and would not be for a clinical control: it is a window
            utility, its `aria-label` names it, and D6's "nothing important lives only behind an icon"
            is about things a patient must find, not about where a pane is docked. */}
        {onPopOut && !isPhone && (
          <button
            type="button"
            onClick={onPopOut}
            aria-label="Pop out notes into a floating window"
            title="Pop out notes"
            className="btn btn-blue-ghost-sm ml-auto"
          >
            <ExternalLink className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* LOUD mode banner — safety: the provider must never be unsure what they're writing to */}
      <p className={isPublic || isCarePlan ? 'ahr-note-band ahr-note-band--public' : 'ahr-note-band ahr-note-band--private'}>
        {isPublic || isCarePlan ? <><Globe className="w-3.5 h-3.5" />Visible in patient's record</> : <><Lock className="w-3.5 h-3.5" />Private — the patient doesn’t see this</>}
      </p>

      {/* Says WHY there is one tab here, once, quietly. Without it the missing clinical tab reads as a
          permissions fault rather than as whose note it is. */}
      {lead.state !== 'ready' && <p className="ak-field-help m-0 border-b border-line px-3 py-1.5" role="status">
        {lead.state === 'checking' ? 'Checking who can write this visit note…' : <>
          We could not check who can write this visit note.{' '}
          <button type="button" className="btn btn-blue-ghost-sm" onClick={lead.reload}>Try again</button>
        </>}
      </p>}
      {!mayWriteClinical && lead.state === 'ready' && (
        <p className="ak-field-help m-0 border-b border-line px-3 py-1.5">
          {hostless
            ? 'This visit has no lead clinician, so its visit note can’t be written here. You can still add a private note.'
            : 'Only the lead clinician for this visit can write its visit note. You can still add a private note.'}
        </p>
      )}

      <div className="p-3">
        {isCarePlan || isPublic ? (
          <VisitNoteWriteAccessProvider value={access}>
            <fieldset key={owner} disabled={!access.allowed} aria-disabled={!access.allowed} className="m-0 min-w-0 border-0 p-0">
              {isCarePlan ? <EncounterCarePlanPanel patient={patient} /> : <ClinicalNoteEditor patient={patient} encounter={encounter} />}
            </fieldset>
          </VisitNoteWriteAccessProvider>
        ) : (patient?.id ? <PatientNotes patientId={patient.id} /> : <p className="ak-field-help">No patient.</p>)}
      </div>
    </div>
  );
};
