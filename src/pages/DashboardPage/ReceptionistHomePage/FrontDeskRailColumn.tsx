import type { ReactNode } from 'react';
import { CalendarDays, Inbox, MessageCircleWarning, MessageSquareWarning } from 'lucide-react';
import { EmptyState } from '../../../components/ui/empty-state';
import { Spinner } from '../../../components/ui/spinner';
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';
import PresenceDot from '../../../components/PresenceDot/PresenceDot';
import { awaitingReplyHeading, countScheduledPeople, formatRelativeAge, newFormsHeading, roleFilterOptions, type ReplyRail } from './frontDeskRail';
import type { WorkScheduleItem } from './ReceptionistHomePage';
import type { NewFormSubmissionsStatus } from '../../../services/FormSubmissionNotificationService';

/**
 * - the rail: what is OWED, and who is here to do it.
 *
 * THE MESSAGE SECTIONS LIST THREADS AWAITING A REPLY, NOT UNREAD ONES (Spencer, 2026-08-13).
 * Membership is operational, weight is personal: a thread is here because the practice owes an answer,
 * and bold because *you* have not read it. A colleague's already-answered thread leaves your rail even if
 * you never opened it; a thread you read but did not answer stays.
 *
 * UNREAD IS WEIGHT, NEVER A RAIL. It was briefly a blue left rail - but a left rail is the queues'
 * device for PATIENT STATE (green waiting - red late - blue checkout), so the same mark meant two
 * unrelated things a few inches apart. One device, one meaning, per screen.
 *
 * AND NO REPLY BUTTON. The whole row opens the conversation; a button beside a row that is already
 * clickable is a second door to the same place, and it adds exactly the noise the right-hand rails were
 * cleaned up to remove. The affordance is the hover.
 */

/** Rail sections cap and scroll too - a rail that grows is a page that scrolls. */
const RAIL_CAP = 'max-h-[calc(3*44px+2*3px)]';

/** Rows a summary section draws before the rest are counted as "+N more". */
const RAIL_VISIBLE_ROWS = 3;

/**
 * A rail section - gave every one of them a glyph, a destination and a heading that outweighs
 * its own rows.
 *
 * THE HEADING WAS SMALLER AND LIGHTER THAN ITS CONTENT, which is why the three sections read as one
 * continuous list. Measured: a 10.5px `--ink-muted` label sitting directly above 12px `--ink-strong`
 * names. 11.5px, `--ink-strong`, 0.07em. The COUNT stays muted - it is a detail of the heading, not
 * a second heading.
 *
 * COLOUR WAS THE OTHER CANDIDATE AND WAS REJECTED ON EVIDENCE. Red, amber and green already mean
 * *late / warning / ready* on this same screen, so a hue per section would put colour to a second,
 * unrelated job on a surface where it is load-bearing for status. Do not reintroduce it.
 */
const Section = ({ glyph, heading, count, countFirst = false, onOpen, trailing, children }: {
  glyph: ReactNode;
  heading: string;
  /** Rendered muted, INSIDE the pressable area. `undefined` draws nothing. */
  count?: ReactNode;
  /** The count leads the label ("10 on today"), as the deck draws the roster heading. */
  countFirst?: boolean;
  /** Where this heading goes. Omit and the heading is inert text. */
  onOpen?: () => void;
  trailing?: ReactNode;
  children?: ReactNode;
}) => {
  // THE WHOLE HEADING IS THE TARGET - glyph, label and count - so the thing you read is the thing you
  // press. The `trailing` slot is deliberately OUTSIDE it: it holds the "+N more" link and the role
  // filter, and a lens on the list cannot also be the way off the screen.
  const label = (
    <>
      {glyph}
      {countFirst && count !== undefined && <span className="ahr-fd-rail-count">{count}</span>}
      {heading}
      {!countFirst && count !== undefined && <span className="ahr-fd-rail-count">{count}</span>}
    </>
  );

  return (
    <div>
      <div className="ahr-fd-rail-heading m-0 mb-1.5 flex items-center gap-[7px]">
        {onOpen ? (
          <button
            type="button"
            onClick={onOpen}
            className="flex min-w-0 items-center gap-[7px] text-left text-inherit underline-offset-2 hover:underline"
          >
            {label}
          </button>
        ) : (
          label
        )}
        {trailing}
      </div>
      {children !== undefined && (
        <div className={`ahr-fd-zone flex flex-col overflow-y-auto overflow-x-hidden [overscroll-behavior:contain] [&>*]:flex-none ${RAIL_CAP}`}>
          {children}
        </div>
      )}
    </div>
  );
};

export interface RailMessage {
  id: string;
  name: string;
  reference?: string;
  message: string;
  timestamp: number;
  unread: boolean;
  /** The message the row shows, for a dismissal that applies to exactly what was seen. */
  latestMessageId?: string;
}

/**
 * DISMISS IS NOT A SECOND DOOR. It does not open or answer the thread; it takes it off MY owed list
 * (the same personal mark the thread's own Dismiss writes), so it is the one control besides the row.
 */
const MessageRow = ({ item, now, onOpen, onDismiss, dismissing = false }: {
  item: RailMessage;
  now: number;
  onOpen: (item: RailMessage) => void;
  onDismiss?: (item: RailMessage) => void;
  dismissing?: boolean;
}) => (
  <div
    className={`ahr-fd-mrow${item.unread ? ' ahr-fd-mrow--unread' : ''}`}
    role="button"
    tabIndex={0}
    onClick={() => onOpen(item)}
    onKeyDown={(event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onOpen(item);
      }
    }}
  >
    <div className="ahr-fd-mrow__line">
      {item.reference && <PresenceDot reference={item.reference} className="align-middle" />}
      <span className="ahr-fd-mrow__who">{item.name}</span>
      <span className="ahr-fd-mrow__age">{formatRelativeAge(item.timestamp, now)}</span>
      {onDismiss && (
        <button
          type="button"
          className="btn btn-blue-ghost-sm ml-auto shrink-0"
          aria-label={`Dismiss ${item.name}`}
          title="No reply needed: take this off my list"
          disabled={dismissing}
          onClick={(event) => {
            event.stopPropagation();
            onDismiss(item);
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {dismissing ? 'Dismissing…' : 'Dismiss'}
        </button>
      )}
    </div>
    <div className="ahr-fd-mrow__snip">{item.message}</div>
  </div>
);

export interface FrontDeskRailColumnProps {
  now: number;
  patientsAwaitingReply: ReplyRail;
  colleaguesAwaitingReply: ReplyRail;
  onOpenPatientThread: (item: RailMessage) => void;
  onOpenColleagueThread: (item: RailMessage) => void;
  onOpenAllMessages: (tab: 'patients' | 'colleagues') => void;
  /** Personal dismissal: takes the row off this person's owed list only. Omit and no Dismiss is drawn. */
  onDismissPatientThread?: (item: RailMessage) => void;
  onDismissColleagueThread?: (item: RailMessage) => void;
  /** Whether that row's dismissal is still saving. */
  isDismissing?: (id: string) => boolean;
  loadingMessages: boolean;
  messagesError?: string;

  /**
   * Public forms that have landed and are not yet linked to a patient - the same set the holding inbox
   * lists, counted once in FormSubmissionNotificationService rather than defined a second time here.
   */
  newFormsSubmitted: number;
  /** The newest of those submissions, as rail rows. */
  newFormSubmissions?: RailMessage[];
  /** The count is drawn only when `ready`; otherwise the section says it does not know. */
  newFormsStatus: NewFormSubmissionsStatus;
  onRetryNewForms: () => void;
  onOpenFormSubmissions: () => void;

  /** All scheduled shifts for today. The role filter applies to the count and the rows. */
  onToday: WorkScheduleItem[];
  roleFilter?: string;
  onRoleFilterChange: (role: string | undefined) => void;
  onOpenPerson: (item: WorkScheduleItem) => void;
  loadingStaff: boolean;
  staffError?: string;
  onRetryStaff?: () => void;
  /**
 * Where the "On today" heading goes - the full schedule, on TODAY.
 *
 * CORRECTED WHILE BUILDING, and the correction is worth keeping. The card warned that
 * *"the Schedules screen holds a date, so a bare navigate can land the receptionist on last week"* and
 * asked for the date to be carried. **It does not hold one.** `SchedulesPage` keeps its range in local
 * `useState`, initialised to `'day'` with the title `'Today'`, and there is no URL parameter and no
 * storage anywhere in it - so it starts on today on every mount, and the rail is on a different route,
 * so it always mounts fresh. A plain navigate IS "defaulted to today".
 * If that page ever gains a remembered date, this is the call site that has to start carrying one.
 */
  onOpenScheduleToday: () => void;
}

export const FrontDeskRailColumn = ({
  now, patientsAwaitingReply, colleaguesAwaitingReply,
  newFormsSubmitted, newFormSubmissions = [], newFormsStatus, onRetryNewForms, onOpenFormSubmissions,
  onOpenPatientThread, onOpenColleagueThread, onOpenAllMessages,
  onDismissPatientThread, onDismissColleagueThread, isDismissing = () => false,
  loadingMessages, messagesError,
  onToday, roleFilter, onRoleFilterChange, onOpenPerson,
  loadingStaff, staffError, onRetryStaff, onOpenScheduleToday,
}: FrontDeskRailColumnProps) => {
  const visibleShifts = roleFilter ? onToday.filter(item => item.role.trim() === roleFilter) : onToday;
  const roleOptions = roleFilterOptions(onToday);
  // A ZERO IS A CLAIM, so it is only drawn once the message read has actually answered. Loading and
  // FAILED are both "not read yet" here: an unread list is not an empty one, and neither is a list whose
  // fetch fell over. The heading names the section without a number until it knows.
  const owedCount = (rail: ReplyRail) =>
    (loadingMessages || messagesError || rail.pending ? undefined : rail.items.length);

  // Counts what the section is not drawing; nothing is drawn when every row is visible or the total
  // is not known yet. The heading itself stays a door either way.
  const moreLink = (total: number | undefined, shown: number, onOpen: () => void, destination: string) => {
    const hidden = total === undefined ? 0 : total - shown;
    if (hidden <= 0) return undefined;
    return (
      <button
        type="button"
        className="ak-section-head__door"
        onClick={onOpen}
        title={destination}
      >
        +{hidden} more →
      </button>
    );
  };

  // The deck's quiet line, the same faint sentence the board's queues use. Only a read zero says it.
  const quietLine = (total: number | undefined, line: string) =>
    total === 0 ? <p className="ahr-fd-section-empty">{line}</p> : null;

  const visiblePatients = patientsAwaitingReply.items.slice(0, RAIL_VISIBLE_ROWS);
  const visibleColleagues = colleaguesAwaitingReply.items.slice(0, RAIL_VISIBLE_ROWS);
  const visibleForms = newFormSubmissions.slice(0, RAIL_VISIBLE_ROWS);
  const formsCount = newFormsStatus === 'ready' ? newFormsSubmitted : undefined;
  // Unavailable in a demo visit: nothing here opens the forms page the demo refuses.
  const formsUnavailable = newFormsStatus === 'unavailable';

  return (
  // A RULE BETWEEN SECTIONS, 13px either side, on the HEAVIER `--line` token deliberately: the rows
  // inside a section already use `--line-soft`, so a section boundary has to OUTRANK a row boundary
  // rather than match it. Space alone was tried and was not enough - 15px read as a slightly bigger
  // row gap, which is exactly the confusion it was meant to remove.
  <div className="flex min-w-0 flex-col [&>div+div]:mt-[13px] [&>div+div]:border-t [&>div+div]:border-[var(--line)] [&>div+div]:pt-[13px]">
    {messagesError && <DismissibleAlert status="error">{messagesError}</DismissibleAlert>}
    {loadingMessages && (
      <div className="ahr-receptionist-loading">
        <Spinner />
        <span className="ahr-receptionist-text-muted">Loading messages...</span>
      </div>
    )}

    <Section
      glyph={<MessageCircleWarning size={13} className="ahr-fd-rail-glyph shrink-0" aria-hidden="true" />}
      heading={awaitingReplyHeading(owedCount(patientsAwaitingReply), 'patient')}
      onOpen={() => onOpenAllMessages('patients')}
      trailing={moreLink(owedCount(patientsAwaitingReply), visiblePatients.length,
        () => onOpenAllMessages('patients'), 'Open Messages on the Patients tab')}
    >
      {quietLine(owedCount(patientsAwaitingReply), 'No patient is waiting on a reply')}
      {visiblePatients.map((item) => (
        <MessageRow key={item.id} item={item} now={now} onOpen={onOpenPatientThread}
          onDismiss={onDismissPatientThread} dismissing={isDismissing(item.id)} />
      ))}
    </Section>

    <Section
      glyph={<MessageSquareWarning size={13} className="ahr-fd-rail-glyph shrink-0" aria-hidden="true" />}
      heading={awaitingReplyHeading(owedCount(colleaguesAwaitingReply), 'colleague')}
      onOpen={() => onOpenAllMessages('colleagues')}
      trailing={moreLink(owedCount(colleaguesAwaitingReply), visibleColleagues.length,
        () => onOpenAllMessages('colleagues'), 'Open Messages on the Colleagues tab')}
    >
      {quietLine(owedCount(colleaguesAwaitingReply), 'No colleague is waiting on a reply')}
      {visibleColleagues.map((item) => (
        <MessageRow key={item.id} item={item} now={now} onOpen={onOpenColleagueThread}
          onDismiss={onDismissColleagueThread} dismissing={isDismissing(item.id)} />
      ))}
    </Section>

    {/* Drawn at zero like the message sections; rows name the submitter and the form they sent. */}
    <Section
      glyph={<Inbox size={13} className="ahr-fd-rail-glyph shrink-0" aria-hidden="true" />}
      heading={newFormsHeading(formsCount)}
      onOpen={formsUnavailable ? undefined : onOpenFormSubmissions}
      trailing={formsUnavailable ? undefined : moreLink(formsCount, visibleForms.length, onOpenFormSubmissions, 'Open Form submissions')}
    >
      {newFormsStatus === 'loading' && (
        <div className="ahr-receptionist-loading">
          <Spinner />
          <span className="ahr-receptionist-text-muted">Loading new forms...</span>
        </div>
      )}
      {newFormsStatus === 'unavailable' && (
        <span className="ahr-receptionist-text-muted">Unavailable in this demo</span>
      )}
      {newFormsStatus === 'failed' && (
        <DismissibleAlert status="error">
          Could not load new form submissions.{' '}
          <button type="button" className="btn btn-blue-ghost-sm" onClick={onRetryNewForms}>
            Retry
          </button>
        </DismissibleAlert>
      )}
      {quietLine(formsCount, 'No new form submissions')}
      {visibleForms.map((item) => (
        <MessageRow key={item.id} item={item} now={now} onOpen={onOpenFormSubmissions} />
      ))}
    </Section>

    <Section
      // The nav's own Schedules icon, deliberately: one destination, one glyph. Not a second
      // calendar shape - two icons for the same place is how a receptionist learns to distrust both.
      glyph={<CalendarDays size={13} className="ahr-fd-rail-glyph shrink-0" aria-hidden="true" />}
      heading="On today"
      count={loadingStaff || staffError ? undefined : countScheduledPeople(visibleShifts)}
      countFirst
      onOpen={onOpenScheduleToday}
      trailing={
        <>
          {/* The filter rides the section label — it is a LENS on the list, not an action. Its options
              come from the rota, so it can never offer one that returns nothing. */}
          <select
            className="ahr-fd-role-filter"
            value={roleFilter ?? ''}
            aria-label="Filter today's staff by role"
            onChange={(event) => onRoleFilterChange(event.target.value || undefined)}
          >
            {roleOptions.map((option) => (
              <option key={option.role ?? 'all'} value={option.role ?? ''}>
                {option.label}
              </option>
            ))}
          </select>
          {/* The roster already lists everyone, so its link is a door to the schedule, not a count. */}
          <button
            type="button"
            className="ak-section-head__door shrink-0"
            onClick={onOpenScheduleToday}
            title="Open the full schedule for today"
          >
            All →
          </button>
        </>
      }
    >
      {staffError && (
        <DismissibleAlert status="error">
          {staffError}{' '}
          {onRetryStaff && (
            <button type="button" className="btn btn-blue-ghost-sm" onClick={onRetryStaff} disabled={loadingStaff}>
              Retry
            </button>
          )}
        </DismissibleAlert>
      )}
      {loadingStaff && (
        <div className="ahr-receptionist-loading" role="status">
          <Spinner />
          <span className="ahr-receptionist-text-muted">Loading today’s staff schedule…</span>
        </div>
      )}
      {!loadingStaff && !staffError && visibleShifts.length === 0 && (
        <EmptyState size="compact" title="No staff scheduled for today." />
      )}

      {visibleShifts.map((item) => (
        // CLICKING A PERSON OPENS THE QUICK-MESSAGE COMPOSER - settled 2026-07-14: "an in-overview
        // quick-message modal + a 'View full conversation' deep-link; do NOT navigate away to send."
        // That doc specified a message ICON; the whole row opens it instead, matching the message
        // rows above - one interaction vocabulary for the whole rail.
        <div
          key={item.id}
          className="ahr-fd-roster-row"
          title={[item.role, item.location].filter(Boolean).join(" · ")}
          role="button"
          tabIndex={0}
          onClick={() => onOpenPerson(item)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onOpenPerson(item);
            }
          }}
        >
          <span className="ahr-fd-roster-row__line">
            {/* Presence answers "message them, or walk over?". ⛔ It never GATES messaging, which is
                asynchronous either way. */}
            {item.practitionerId && (
              <PresenceDot reference={`Practitioner/${item.practitionerId}`} showOffline className="align-middle" />
            )}
            <b className="ahr-fd-roster-row__name">{item.name}</b>
            <span className="ahr-fd-roster-row__hours">{item.hours}</span>
          </span>
        </div>
      ))}
    </Section>
  </div>
  );
};

export default FrontDeskRailColumn;
