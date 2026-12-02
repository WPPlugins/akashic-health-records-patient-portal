import React, { useEffect, useMemo, useState } from 'react';
import type { Encounter, Patient } from 'fhir/r4';
import { Loader2, MapPin } from 'lucide-react';
import PresenceDot from '../../../components/PresenceDot/PresenceDot';
import { Card } from '../../../components/ui/card';
import { usePatientSnapshot } from '../../../hooks/usePatientSnapshot';
import { useAnchorView } from '../../../hooks/anchorView/useAnchorView';
import { SnapshotChart } from '../../../components/PatientSnapshot/SnapshotChart';
import { completedBeforeCare, dayVisitActions, NOT_CHECKED_IN_NOTE, VIDEO_STARTS_NOTE, type ActionDescriptor, type QueueItem } from './encounterLifecycle';
import { deriveSinceLastVisit } from './sinceLastVisit';
import { SinceLastVisit } from './SinceLastVisitCard';
import { useEncounterActions, type PrepareVideoNotice } from './useEncounterActions';
import { useReopenReason } from './askReopenReason';
import { BTN_CLASS, ageSex, ModalityBadge, VisitStatus } from './queueItemDisplay';
import { FinishedVisitReference } from './EncounterChartPanel';
import { LiveFinishConfirmDialog } from './LiveFinishConfirmDialog';

const STARTED = new Set(['in-progress', 'finished', 'cancelled', 'entered-in-error']);
const FINISHED_REFERENCE_TYPES = ['Condition', 'Encounter', 'DiagnosticReport', 'Observation', 'EpisodeOfCare', 'MedicationRequest'] as const;

interface Props { item: QueueItem; patient?: Patient; onChanged?: () => void; onEnter: (encounter: Encounter, item: QueueItem) => void; }

export const EncounterFocusPanel: React.FC<Props> = ({ item, patient, onChanged, onEnter }) => {
  // The original view is what this panel shows before Start, for a visit already on the record and not yet begun.
  const viewScope = useMemo(() => (item.encounter?.id && !STARTED.has(item.encounter.status) ? { encounterId: item.encounter.id } : undefined),
    [item.encounter?.id, item.encounter?.status]);
  const { view, viewId } = useAnchorView(patient?.id, viewScope);
  const [prepareNotice, setPrepareNotice] = useState<PrepareVideoNotice>();
  const actions = useEncounterActions({ onChanged, onEnter, onPrepareNotice: setPrepareNotice, view });
  // Read the record again whenever the visit itself changes (finish, reopen, on-leave), or the snapshot
  // goes on showing the visit as it stood when the panel opened.
  const asOf = useMemo(() => new Date().toISOString(), [item.patientId, item.status, item.encounter?.meta?.versionId]);
  // The visit as this page last wrote it, which the record's history can trail by a minute or more.
  const knownVisit = useMemo(() => (item.encounter ? [item.encounter] : undefined), [item.encounter]);
  const read = useMemo(() => (view ? { read: () => view.readOptions(), key: viewId } : undefined), [view, viewId]);
  const finished = item.status === 'finished';
  const { results, running } = usePatientSnapshot(
    patient, patient ? asOf : undefined, knownVisit, read, finished ? FINISHED_REFERENCE_TYPES : undefined,
  );
  const since = useMemo(() => deriveSinceLastVisit(results), [results]);
  // Before Start this panel draws every row of each ready chart type, and the since-last-visit card from those rows;
  // the view cites only those its receipts prove.
  useEffect(() => {
    view?.rendered([
      ...results.filter((result) => result.status === 'ready').flatMap((result) => result.items.map((shown) => shown.resource)),
      ...since.groups.flatMap((group) => group.items.map((shown) => shown.resource)),
    ]);
  }, [view, results, since]);
  // The reason the reopen carries. `ask` opens the dialog; the dialog itself is rendered below, so the
  // queue and the encounter workspace ask the same question in the same words.
  const { ask: askForReopenReason, dialog: reopenReasonDialog } = useReopenReason(
    (reason) => void actions.reopen(item, reason),
  );
  // Why a visit that has not begun offers no Start: a video visit waits for both, any other for check-in.
  const video = actions.isVideoVisit(item);
  const waitingNote = completedBeforeCare(item) ? undefined : video
    ? (['scheduled', 'arrived', 'triaged'].includes(item.status) ? VIDEO_STARTS_NOTE : undefined)
    : (item.status === 'scheduled' ? NOT_CHECKED_IN_NOTE : undefined);

  const run = (a: ActionDescriptor) => {
    switch (a.kind) {
      case 'start': return actions.start(item);
      case 'prepare-video': return actions.prepareVideo(item);
      case 'resume': return actions.resume(item);
      case 'set-onleave': return actions.setOnLeave(item);
      case 'bring-back': return actions.bringBackIn(item);
      case 'finish': return actions.finish(item);
      // The SAME dialog the encounter workspace uses. This button carries the identical label and is
      // the one reached from the list, so it is the one a clinician meets first - and it used to reopen
      // a finished visit silently, with no reason and nothing in the record to say a reopen had
      // happened. The dialog requires a reason; dismissing it writes nothing.
      case 'reopen': return askForReopenReason();
      case 'open-chart':
      case 'preview': return actions.openChart(item);
    }
  };

  const finishing = actions.finishingKey === item.key;
  const busy = actions.busyKey === item.key || finishing;
  const offeredActions = dayVisitActions(item, 'provider', true, video);
  const starting = busy && offeredActions.some((action) => action.kind === 'start');
  const preparing = busy && offeredActions.some((action) => action.kind === 'prepare-video');
  const preparation = prepareNotice?.key === item.key && prepareNotice.patientId === item.patientId
    ? prepareNotice.line : undefined;

  return (
    <Card flush className="gap-0 overflow-hidden">
      {reopenReasonDialog}
      <LiveFinishConfirmDialog {...actions.liveFinish} />
      {/* header */}
      <div className="p-5 border-b border-line">
        <div className="flex items-center gap-2 flex-wrap mb-2.5">
          <VisitStatus item={item} />
          <ModalityBadge item={item} />
          {item.room && <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full bg-sunken text-ink-muted"><MapPin className="w-3.5 h-3.5" />Room {item.room}</span>}
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted"><PresenceDot reference={`Patient/${item.patientId}`} showOffline className="mr-0.5" /></span>
        </div>
        <div className="flex items-baseline gap-3 flex-wrap">
          <h1 className="ak-page-title">{item.patientName ?? patient?.name?.[0]?.text ?? 'Unknown patient'}</h1>
          <span className="text-sm text-ink-muted tabular-nums">{ageSex(patient)}</span>
        </div>
        <p className="mt-1">
          <span className="text-xs uppercase tracking-wide text-faint mr-1.5">Reason</span>
          {item.reason ?? 'No reason given'}
        </p>
      </div>

      {/* action bar */}
      <div className="flex gap-2.5 flex-wrap p-4 bg-sunken border-b border-line">
        {offeredActions.map((a) => (
          <button key={a.kind} type="button" disabled={busy} onClick={() => run(a)} className={`${BTN_CLASS[a.variant]} ${busy ? 'opacity-60 cursor-wait' : ''}`}>
            {starting && a.kind === 'start' ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />Starting…</>
              : finishing && a.kind === 'finish' ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />Finishing…</>
                : preparing && a.kind === 'prepare-video' ? <><Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />Preparing…</>
                  : preparation?.next === 'try-again' && a.kind === 'prepare-video' ? 'Try again' : a.label}
          </button>
        ))}
        {waitingNote && <p className="ak-field-help self-center">{waitingNote}</p>}
        {starting && <p role="status" className="ak-field-help self-center">Starting the visit…</p>}
        {finishing && <p role="status" className="ak-field-help self-center">Finishing the visit…</p>}
        {preparing && <p role="status" className="ak-field-help self-center">Preparing the video visit…</p>}
        {preparation && (
          <div className="ak-notice ak-notice--error basis-full">
            <p role="alert">{preparation.message}</p>
            {preparation.next === 'adopt' && (
              <button type="button" className="btn btn-blue-ghost mt-2" disabled={busy} onClick={() => void actions.prepareVideo(item, { adopt: true })}>
                Use this record
              </button>
            )}
          </div>
        )}
      </div>

      {/* body */}
      <div className="p-5 space-y-4">
        {finished
          /* A FINISHED VISIT KEEPS ITS REFERENCE (deck "Finished"; Codex P06 ruling item 2): the conditions,
             their drill-down and the way into the record stay, from this panel's own snapshot. */
          ? <FinishedVisitReference results={results} running={running} encounterId={item.encounter?.id} patientId={item.patientId} />
          : <>
              <SinceLastVisit result={since} running={running} />
              <div>
                <h3 className="text-xs font-bold uppercase tracking-wide text-faint mb-2">Chart snapshot</h3>
                {/* 🏷️ Card 644 — level 4: "Chart snapshot" above is an h3. */}
                <SnapshotChart results={results} emptyLabel="currently" collapseEmptySections headingLevel={4} staffReader />
              </div>
            </>}
      </div>
    </Card>
  );
};
