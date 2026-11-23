import type { Bundle, Communication } from 'fhir/r4';
import {
  buildCollabTeamThreadId, buildCollabTeamAsideThreadId,
  isCollabTeamThreadId, extractTeamIdFromThreadId,
  isCollabTeamAsideThreadId, extractTeamIdFromAsideThreadId,
} from './collaborationTeamThread';
import { summarizeThread, type ThreadSummary } from './threadSummary';
import { isRefusedRead } from './fetchFailureMessage';

export interface CollabTeamInput { teamId: string; patientId: string; name: string; closed: boolean; }
export interface CollabTeamSummary {
  teamId: string; patientId: string; teamName: string; closed: boolean;
  public: ThreadSummary; aside: ThreadSummary;
  /** A thread read failed: no messages here is not "nobody wrote". */
  unreadable: boolean;
  /** The server refused a thread read: this viewer may not read it, which is not a failure. */
  refused: boolean;
}
export interface CollabSummaryDeps {
  fetchByThread: (threadId: string) => Promise<Bundle<Communication>>;
  selfRef: string | null;
  /** Whom this viewer's receipts name: their link when acting for someone. Null while unknown, so nothing reads as read. */
  receiptRef: string | null;
  hasReadReceipt: (message: Communication, ref: string) => boolean;
}

const messagesOf = (bundle: Bundle<Communication>): Communication[] =>
  (bundle.entry || []).map((e) => e.resource).filter((r): r is Communication => !!r);

export const fetchCollabTeamSummaries = async (
  teams: CollabTeamInput[],
  { fetchByThread, selfRef, receiptRef, hasReadReceipt }: CollabSummaryDeps,
): Promise<CollabTeamSummary[]> => {
  // Sender and preview stay the viewer's own account; only whether they read it is asked of the receipt reader.
  const readBy = (message: Communication) => receiptRef !== null && hasReadReceipt(message, receiptRef);
  return Promise.all(teams.map(async (team) => {
    let unreadable = false;
    let refused = false;
    const load = (threadId: string) => fetchByThread(threadId).then(messagesOf).catch((error) => {
      if (isRefusedRead(error)) refused = true; else unreadable = true;
      return [] as Communication[];
    });
    const [pub, aside] = await Promise.all([
      load(buildCollabTeamThreadId(team.teamId)),
      load(buildCollabTeamAsideThreadId(team.teamId)),
    ]);
    return {
      teamId: team.teamId, patientId: team.patientId, teamName: team.name, closed: team.closed,
      public: summarizeThread(pub, selfRef, readBy),
      aside: summarizeThread(aside, selfRef, readBy),
      unreadable,
      refused,
    };
  }));
};

/** Whether a count built from these reads is partial: `true` if any failed, `'refused'` if the only gap is denials. */
export const teamReadsGap = (summaries: Pick<CollabTeamSummary, 'unreadable' | 'refused'>[]): boolean | 'refused' =>
  summaries.some((summary) => summary.unreadable) || (summaries.some((summary) => summary.refused) && 'refused');

// `unreadable`: a thread read failed, so no preview and no unread count is not "nobody wrote".
// `refused`: the server said this viewer may not read the thread.
export interface TeamMessageSummary {
  unread: number;
  preview: string;
  timestamp: number;
  unreadable?: boolean;
  refused?: boolean;
  previewVariant?: 'aside';
}

export type TeamMessageAccess = 'read' | 'refused' | 'failed' | 'checking';

export const teamMessageAccess = (summary: TeamMessageSummary | undefined): TeamMessageAccess =>
  !summary ? 'checking' : summary.refused ? 'refused' : summary.unreadable ? 'failed' : 'read';

/** The count and preview a team row may show: none when the read failed or was refused, even one held from before. */
export const shownTeamMessage = (summary: TeamMessageSummary | undefined): TeamMessageSummary | null =>
  summary && !summary.unreadable && !summary.refused ? summary : null;

// Merge a team's public + (optional) aside ThreadSummary into one badge summary: unread is the sum;
// preview/timestamp come from whichever channel has the more recent message.
export const combineTeamSummary = (pub: ThreadSummary, aside: ThreadSummary | null): TeamMessageSummary => {
  const unread = pub.unread + (aside?.unread ?? 0);
  if (aside && aside.timestamp > pub.timestamp) {
    return { unread, preview: aside.preview, timestamp: aside.timestamp, previewVariant: 'aside' };
  }
  return { unread, preview: pub.preview, timestamp: pub.timestamp };
};

// Map an incoming WS event's thread-id to (teamId, variant) IFF it belongs to a visible team.
// Aside ids resolve only when includeAside - the patient path must never react to aside traffic.
export const resolveCollabEventThread = (
  threadId: string,
  teamIds: Set<string>,
  includeAside: boolean,
): { teamId: string; variant: 'public' | 'aside' } | null => {
  if (isCollabTeamThreadId(threadId)) {
    const teamId = extractTeamIdFromThreadId(threadId);
    return teamIds.has(teamId) ? { teamId, variant: 'public' } : null;
  }
  if (includeAside && isCollabTeamAsideThreadId(threadId)) {
    const teamId = extractTeamIdFromAsideThreadId(threadId);
    return teamIds.has(teamId) ? { teamId, variant: 'aside' } : null;
  }
  return null;
};
