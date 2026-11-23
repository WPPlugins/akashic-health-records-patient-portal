import React, { useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import PresenceDot from '../../../components/PresenceDot/PresenceDot';
import type { ClinicalTier } from '../../../utils/roleTier';
import { encounterHasRoom, statusToBucket, type BucketKey, type QueueItem } from './encounterLifecycle';
import { ModalityBadge } from './queueItemDisplay';
// / auth-consent Slice A. Both imported from the RECEPTIONIST page on purpose: they are
// already generic (a status in, a badge out) and a second copy of "is this patient authorized?" is
// exactly how the front-desk and clinician views would drift apart. Left in place rather than moved
// so this change stays inside its own blast radius; a shared home is a later tidy-up, not this card.
import NotAuthorizedBadge from '../ReceptionistHomePage/NotAuthorizedBadge';
import { useOrgAuthorizationStatusByPatient } from '../ReceptionistHomePage/useOrgAuthorizationStatusByPatient';
import { taskCountIndicator, type PatientTaskCount } from '../../../utils/patientTaskCount';
import { formatElapsedSince } from '../../../utils/formatElapsedSince';
import {
  resolveAppointmentPatientLabel,
  type PatientNameResolution,
} from '../../../utils/appointmentParticipants';

/**
 * - `empty` IS PER BUCKET, and that is the whole point of this field.
 *
 * Found walking the practitioner role: **one hardcoded sentence, "Nobody here right now.", was
 * rendered for all seven buckets.** Two of them it is simply false for. **"Seen today"** is a question
 * about what has already HAPPENED, so answering it with a statement about who is present is not a
 * softer wording - it is the wrong fact. **"Later today"** asks what is still SCHEDULED, and nobody
 * scheduled for 4pm is "here" at 9am even when the day is full.
 *
 * The generic sentence read as fine on the one bucket it was written for ("Ready to see") and was
 * then reused into six places it was never checked against.
 *
 * Do NOT collapse these back to one string. Each answers the question its OWN heading asks.
 */
export interface QueueBucket {
  key: BucketKey | 'past-start';
  title: string;
  dot: string;
  collapsedByDefault?: boolean;
  /** Shown in place of the list. Must answer THIS bucket's heading, never presence in general. */
  empty: string;
}

export const PAST_START_BUCKET: QueueBucket = {
  key: 'past-start', title: 'Past start time', dot: 'bg-amber-500', collapsedByDefault: true,
  empty: 'No appointments are past their start time.',
};

const PROVIDER_BUCKETS: QueueBucket[] = [
  { key: 'in-progress', title: 'In progress', dot: 'bg-amber-500', empty: 'No visit is open right now.' },
  { key: 'ready', title: 'Ready to see', dot: 'bg-emerald-500', empty: 'Nobody is waiting to be seen.' },
  { key: 'later', title: 'Later today', dot: 'bg-faint', empty: 'Nothing else is scheduled today.' },
  { key: 'seen', title: 'Seen today', dot: 'bg-faint', collapsedByDefault: true, empty: 'Nobody has been seen yet today.' },
];

const SUPPORT_BUCKETS: QueueBucket[] = [
  { key: 'to-room', title: 'To room', dot: 'bg-emerald-500', empty: 'Nobody is waiting to be roomed.' },
  { key: 'roomed', title: 'Roomed', dot: 'bg-sky-500', empty: 'Nobody is in a room.' },
  { key: 'with-provider', title: 'With provider', dot: 'bg-amber-500', empty: 'Nobody is with a provider right now.' },
  { key: 'later', title: 'Later today', dot: 'bg-faint', empty: 'Nothing else is scheduled today.' },
];

// A practice that does not room patients sees the same columns without the word room (no deck frame).
const SUPPORT_BUCKETS_WITHOUT_ROOMS: QueueBucket[] = SUPPORT_BUCKETS.map((b) =>
  b.key === 'to-room' ? { ...b, title: 'Waiting', empty: 'Nobody is waiting.' }
    : b.key === 'roomed' ? { ...b, title: 'Prepared', empty: 'Nobody is prepared yet.' }
      : b);

export const queueBucketsFor = (tier: ClinicalTier, rooming = true): QueueBucket[] =>
  (tier === 'support' ? (rooming ? SUPPORT_BUCKETS : SUPPORT_BUCKETS_WITHOUT_ROOMS) : PROVIDER_BUCKETS);

/** The support mode's name. The deck names only the rooming one. */
export const supportModeLabel = (rooming: boolean): string => (rooming ? 'Rooming patients' : 'Preparing patients');

export const groupQueueByBucket = (
  items: QueueItem[],
  buckets: QueueBucket[],
  tier: ClinicalTier,
  now = Date.now(),
  rooming = true,
): Record<QueueBucket['key'], QueueItem[]> => {
  const map = buckets.reduce((acc, b) => {
    acc[b.key] = [];
    return acc;
  }, {} as Record<QueueBucket['key'], QueueItem[]>);
  map['past-start'] = [];
  // Rooming staff have no Seen today: a provider's tally of finished work is not theirs (deck).
  for (const item of items) {
    const bucket = statusToBucket(item.status, tier, encounterHasRoom(item.encounter), rooming);
    const pastStart = bucket === 'later' && Date.parse(item.atISO ?? '') <= now;
    map[pastStart ? 'past-start' : bucket]?.push(item);
  }
  return map;
};

export const fmtTime = (iso?: string): string =>
  iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }) : '';

/**
 * Spencer, 2026-08-22: *"405m should show in hours."* A visit that started in the morning read `405m`,
 * because this rendered raw minutes with no hour rollover at all.
 *
 * It now uses the SHARED formatter rather than growing an hours branch here. That function's own note
 * is the argument: *"three spellings of that is three answers to one question"* - and this badge was the
 * fourth, sitting in a different folder from the other three.
 */
export const elapsedLabelFor = (iso?: string): string | undefined => {
  if (!iso) return undefined;
  const started = new Date(iso).getTime();
  if (Number.isNaN(started)) return undefined;
  // A start in the FUTURE is not "0m in progress" - it is a record that makes no sense, and the badge
  // falls back to `active` rather than inventing a duration for it.
  return started > Date.now() ? undefined : formatElapsedSince(started);
};

// A visit's state beside its row: the shared row state words, coloured, with no fill. A scheduled row has
// none, because its time already leads the row.
const RowState: React.FC<{ item: QueueItem }> = ({ item }) => {
  if (item.status === 'in-progress') {
    const elapsed = elapsedLabelFor(item.encounter?.period?.start);
    return <span className="ak-row__state ak-row__state--warn tabular-nums">{elapsed ?? 'active'}</span>;
  }
  if (item.status === 'onleave') return <span className="ak-row__state">on&nbsp;leave</span>;
  if (item.status === 'finished') return <span className="ak-row__state ak-row__state--good">done</span>;
  return null;
};

// The deck's task line: faint, the completed count in ink, and only the due-by-this-visit part in
// warning amber (Spencer, 2026-09-25). Shared by the queue rows and the rooming day panel.
export const QueueTaskLine: React.FC<{ count?: PatientTaskCount }> = ({ count }) => {
  const tasks = taskCountIndicator(count);
  if (!tasks) return null;
  return (
    <span
      data-task-line
      className={`mt-[3px] block text-[11.5px] tabular-nums text-faint${tasks.tone === 'unknown' ? ' italic' : ''}`}
    >
      {tasks.completed !== undefined && tasks.total !== undefined ? (
        <><b className="font-medium text-ink-strong">{tasks.completed}</b> of {tasks.total} tasks</>
      ) : tasks.label}
      {/* Tasks due by this visit, said apart from the total because they decide whether today's
          visit can go ahead. */}
      {tasks.dueHereLabel && (
        <><span> · </span><span data-due-here className="font-medium text-warning">{tasks.dueHereLabel}</span></>
      )}
    </span>
  );
};

interface RowsProps {
  list: QueueItem[];
  empty: string;
  selectedKey?: string;
  onSelect: (item: QueueItem) => void;
  taskCountByRowKey: Record<string, PatientTaskCount>;
  patientNames?: PatientNameResolution;
  authorizationByPatientId: ReturnType<typeof useOrgAuthorizationStatusByPatient>;
  virtualLocationId?: string;
}

// One bucket's rows, shared by the expanded queue and the overview's count-card sheet.
export const QueueBucketRows: React.FC<RowsProps> = ({
  list, empty, selectedKey, onSelect, taskCountByRowKey, patientNames, authorizationByPatientId, virtualLocationId,
}) => (
    list.length === 0
      ? <p className="ak-empty ak-empty--compact">{empty}</p>
      : (
        <ul>
          {list.map((item) => {
            const selected = item.key === selectedKey;
            return (
              <li key={item.key}>
                {/* The deck's patient row (.pt): time, then who, then what they owe. */}
                <button
                  type="button"
                  onClick={() => onSelect(item)}
                  aria-current={selected ? 'true' : undefined}
                  className={`ak-row w-full text-left${selected ? ' ak-card--on' : ''}`}
                >
                  <span className="ak-row__time min-w-[100px] w-max shrink-0 whitespace-nowrap self-center">{fmtTime(item.atISO)}</span>
                  <span className="ak-clinday__row-patient min-w-0 flex-1">
                    <span className="ak-row__name flex items-center gap-1.5">
                      <span className="ak-clinday__patient-identity flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate">
                          {(item.appointment && patientNames
                            ? resolveAppointmentPatientLabel(item.appointment, patientNames)
                            : undefined)
                            ?? item.patientName
                            ?? 'Unknown patient'}
                        </span>
                        <PresenceDot reference={`Patient/${item.patientId}`} />
                      </span>
                      <NotAuthorizedBadge status={item.patientId ? authorizationByPatientId[item.patientId] : undefined} />
                    </span>
                    <span className="ak-row__detail block">{item.reason ?? 'No reason given'}</span>
                    {/* The shared indicator owns every reading (count, unavailable, or nothing when
                        none are assigned) so this row and the front desk agree. */}
                    <QueueTaskLine count={taskCountByRowKey[item.key]} />
                  </span>
                  <RowState item={item} />
                  <ModalityBadge item={item} virtualLocationId={virtualLocationId} />
                  {item.room && <span className="ak-pill">Rm {item.room}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )
);

interface Props {
  /** Whether this practice rooms patients; from the page, so the queue reads no service itself. */
  rooming?: boolean;
  items: QueueItem[];
  selectedKey?: string;
  onSelect: (item: QueueItem) => void;
  collapsed?: boolean;
  onExpand?: () => void;
  /**
 * Collapse the queue back to the rail. Supplied only while an encounter is open - otherwise there is
 * nothing to make room for.
 *
 * Expanding and collapsing this queue are VIEW actions ONLY (Spencer, 2026-08-05: *"expanding it is
 * just to actually see the queue, not an action to do anything"*). Neither may change an Encounter's
 * status, park a visit, or unmount the workspace. An earlier version parked the visit on expand, which
 * wrote two Encounter versions into an evidentiary record every time a provider glanced at their list.
 */
  onCollapse?: () => void;
  tier?: ClinicalTier;
  /**
 * - the patient's task tally, keyed by the ROW.
 *
 * By the ROW and not the patient, because one patient can hold two rows on a board - a morning and
 * an afternoon visit - and "due by this visit" is a different number on each.
 *
 * PASSED IN, NOT FETCHED HERE, and that is a coupling decision rather than a style one. Calling the
 * readiness service inside this component would make every surface that mounts a queue need the auth
 * and http provider tree - the same defect R5 found when a closed dialog reached for
 * `useFhirLocations` and quietly gave its whole page a new dependency. The page owns the day, so the
 * page owns this read.
 * An absent entry is NOT a zero: the shared vocabulary renders nothing for a patient nobody has
 * answered for yet.
 */
  taskCountByRowKey?: Record<string, PatientTaskCount>;
  /**
 * - WHO the visit is for, resolved from the reference rather than a denormalised display.
 *
 * THE DEFECT: this row printed `item.patientName`, which `buildQueue` fills from
 * `participant.actor.display` ALONE - so a correctly-formed appointment carrying no display read
 * **"Unknown patient"** while the DETAIL PANE immediately to its right, which resolves the reference,
 * read *"Jacob Miller - 49 - M"*. The two are on screen together: the surface contradicted itself,
 * and the row is the half a clinician scans.
 * Same defect the day board had (/337) and the same fix - the SHARED resolver, handed in
 * from the page because a pure component cannot call a hook. Never a local participant helper.
 */
  patientNames?: PatientNameResolution;
  virtualLocationId?: string;
  now?: number;
}

export const EncounterQueue: React.FC<Props> = ({ items, selectedKey, onSelect, collapsed, onExpand, onCollapse, tier = 'provider', taskCountByRowKey = {}, patientNames, rooming: roomsInUse = true, virtualLocationId, now }) => {
  const buckets = queueBucketsFor(tier, roomsInUse);

  // / Slice A - the clinician's queue had NO authorization awareness at all, so a patient who
  // could never be started looked identical to one who could. Called before the `collapsed` early
  // return below: hooks must run unconditionally, and the status is wanted the moment the queue
  // expands anyway. The hook dedups per patient, so a patient on two rows costs one read.
  const orgAuthorizationStatusByPatientId = useOrgAuthorizationStatusByPatient(
    useMemo(() => items.map((queueItem) => queueItem.patientId), [items]),
  );

  const byBucket = useMemo(() => groupQueueByBucket(items, buckets, tier, now, roomsInUse), [items, buckets, tier, now, roomsInUse]);
  const visibleBuckets = byBucket['past-start'].length ? [...buckets, PAST_START_BUCKET] : buckets;

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onExpand}
        title="Expand queue"
        /* WITHOUT THIS THE BUTTON IS ANNOUNCED AS "2 0 1 0". `title` only supplies an accessible name
 when there is nothing else to use, and this button's children are the four bucket counts - so
 the counts win and a screen reader reads out four numbers with no verb. The title stays for the
 hover tooltip; the label is what makes the control reachable. */
        aria-label="Expand queue"
        className="ak-clinday__rail ak-card ak-card--panel w-full flex flex-col gap-3 items-center py-3"
      >
        <ChevronRight aria-hidden="true" className="ak-clinday__rail-chevron w-4 h-4 text-ink-muted" />
        {visibleBuckets.map((bucket) => {
          const count = byBucket[bucket.key].length;
          return (
            <span key={bucket.key} className="flex flex-col items-center gap-1" title={`${bucket.title}: ${count}`}>
              <span className={`w-2.5 h-2.5 rounded-full ${bucket.dot}`} />
              <span className="text-sm font-bold tabular-nums text-ink">{count}</span>
              <span className="text-[11px] leading-tight text-center text-ink-muted">{bucket.title}</span>
            </span>
          );
        })}
      </button>
    );
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Only while a visit is open: give the workspace its width back. View-only — the visit stays open. */}
      {onCollapse && (
        <button
          type="button"
          onClick={onCollapse}
          className="self-start inline-flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink-strong"
          title="Hide the queue and give the visit more room"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          Hide queue
        </button>
      )}
      {visibleBuckets.map((bucket) => {
        const list = byBucket[bucket.key];
        return (
          <details key={bucket.key} open={!bucket.collapsedByDefault} className="ahr-queue-bucket rounded-xl border border-line bg-surface overflow-hidden">
            <summary className="flex items-center gap-2 px-3.5 py-2.5 bg-sunken cursor-pointer select-none list-none">
              <span className={`w-2 h-2 rounded-full ${bucket.dot}`} />
              <span className="text-xs font-bold uppercase tracking-wide text-ink-muted">{bucket.title}</span>
              <span className="ahr-count-badge ml-auto">{list.length}</span>
              <ChevronRight className="ahr-queue-chevron w-3.5 h-3.5 shrink-0 text-faint" aria-hidden />
            </summary>
            <QueueBucketRows
              list={list}
              empty={bucket.empty}
              selectedKey={selectedKey}
              onSelect={onSelect}
              taskCountByRowKey={taskCountByRowKey}
              patientNames={patientNames}
              authorizationByPatientId={orgAuthorizationStatusByPatientId}
              virtualLocationId={virtualLocationId}
            />
          </details>
        );
      })}
    </div>
  );
};
