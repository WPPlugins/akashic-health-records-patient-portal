import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Communication } from 'fhir/r4';
import { useCommunicationServiceContext } from '../services';
import { useWebSocketServiceContext } from '../services/WebSocketService';
import { summarizeThread } from '../utils/threadSummary';
import { combineTeamSummary, resolveCollabEventThread, type TeamMessageSummary } from '../utils/collabTeamSummaries';
import { buildCollabTeamThreadId, buildCollabTeamAsideThreadId } from '../utils/collaborationTeamThread';
import { isRefusedRead } from '../utils/fetchFailureMessage';
import { mayRequestTeamThread } from '../utils/teamMessagingRefusal';

type ReadOutcome = 'read' | 'refused' | 'failed';
type ReadResult = { outcome: 'read'; rows: Communication[] } | { outcome: 'refused' | 'failed' };
type ThreadState = { rows: Communication[]; outcome: ReadOutcome; finished: number; definitive: number };
const refusedSummary: TeamMessageSummary = { unread: 0, preview: '', timestamp: 0, refused: true };

// The cross-practice notification carries IDs only. Read through the thread's normal access check.
interface ThreadUpdateNotice { threadId: string; }

// Per-team previews and unread counts. A patient never fetches or follows the staff-only aside.
export const useCollabTeamSummaries = (
  teams: { teamId: string; members?: ReadonlyArray<{ memberRef: string; state: string }> }[],
  { includeAside, actingAsRelatedPersonId }: { includeAside: boolean; actingAsRelatedPersonId?: string },
): Map<string, TeamMessageSummary> => {
  const {
    fetchCommunicationByThread,
    getCurrentUserReference, getReceiptReference, hasReadReceiptForReference,
  } = useCommunicationServiceContext();
  const { subscribe, unsubscribe } = useWebSocketServiceContext();
  const [threads, setThreads] = useState<Map<string, ThreadState>>(() => new Map());
  const readCount = useRef(0);
  const readThread = useCallback(async (threadId: string, active: () => boolean) => {
    const ticket = ++readCount.current;

    let result: ReadResult;
    try {
      const bundle = await fetchCommunicationByThread(threadId);
      const rows = (bundle.entry || []).map((entry) => entry.resource).filter((row): row is Communication => !!row);
      result = { outcome: 'read', rows };
    } catch (error) {
      result = { outcome: isRefusedRead(error) ? 'refused' : 'failed' };
    }

    if (!active()) return;
    setThreads((previous) => {
      const current = previous.get(threadId);
      // Pending reads say nothing. A denial is compared only with completed access decisions,
      // so a newer temporary failure cannot suppress it.
      const finished = current?.finished ?? 0;
      const definitive = current?.definitive ?? 0;
      if (ticket <= (result.outcome === 'refused' ? definitive : finished)) return previous;
      return new Map(previous).set(threadId, {
        finished: Math.max(finished, ticket),
        definitive: result.outcome === 'failed' ? definitive : ticket,
        outcome: result.outcome === 'failed' && current?.outcome === 'refused' ? 'refused' : result.outcome,
        rows: result.outcome === 'read' ? result.rows : [],
      });
    });
  }, [fetchCommunicationByThread]);

  const teamIds = useMemo(
    () => teams.filter((team) => mayRequestTeamThread(team, actingAsRelatedPersonId)).map((team) => team.teamId),
    [teams, actingAsRelatedPersonId],
  );
  const teamIdKey = teamIds.join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const teamIdSet = useMemo(() => new Set(teamIds), [teamIdKey]);

  useEffect(() => {
    let active = true;
    const visible = new Set<string>();
    for (const teamId of teamIdSet) {
      visible.add(buildCollabTeamThreadId(teamId));
      if (includeAside) visible.add(buildCollabTeamAsideThreadId(teamId));
    }

    // Forget hidden messages, while keeping denials until a successful read of the same thread.
    setThreads((previous) => {
      const retained = new Map([...previous].filter(([id, state]) => visible.has(id) || state.outcome === 'refused'));
      return retained.size === previous.size ? previous : retained;
    });
    for (const id of visible) void readThread(id, () => active);
    return () => { active = false; };
  }, [teamIdSet, includeAside, readThread]);

  useEffect(() => {
    let active = true;
    const onThreadUpdated = ({ threadId }: ThreadUpdateNotice) => {
      if (!resolveCollabEventThread(threadId, teamIdSet, includeAside)) return;
      void readThread(threadId, () => active);
    };
    subscribe('message.thread.updated', onThreadUpdated);
    return () => {
      active = false;
      unsubscribe('message.thread.updated', onThreadUpdated);
    };
  }, [teamIdSet, includeAside, subscribe, unsubscribe, readThread]);

  return useMemo(() => {
    const selfRef = getCurrentUserReference();
    const receiptRef = getReceiptReference();
    const readBy = (message: Communication) => receiptRef !== null && hasReadReceiptForReference(message, receiptRef);
    const map = new Map<string, TeamMessageSummary>();
    for (const { teamId } of teams) {
      if (!teamIdSet.has(teamId)) map.set(teamId, refusedSummary);
    }
    for (const teamId of teamIdSet) {
      const publicThread = threads.get(buildCollabTeamThreadId(teamId));
      const asideThread = includeAside ? threads.get(buildCollabTeamAsideThreadId(teamId)) : undefined;
      if (publicThread?.outcome === 'refused' || asideThread?.outcome === 'refused') {
        map.set(teamId, refusedSummary);
        continue;
      }

      if (publicThread?.outcome === 'failed' || asideThread?.outcome === 'failed') {
        map.set(teamId, { unread: 0, preview: '', timestamp: 0, unreadable: true });
        continue;
      }
      if (publicThread?.outcome !== 'read' || (includeAside && asideThread?.outcome !== 'read')) continue;

      const pub = summarizeThread(publicThread.rows, selfRef, readBy);
      const aside = includeAside ? summarizeThread(asideThread?.rows ?? [], selfRef, readBy) : null;
      map.set(teamId, combineTeamSummary(pub, aside));
    }
    return map;
  }, [threads, teams, teamIdSet, includeAside, getCurrentUserReference, getReceiptReference, hasReadReceiptForReference]);
};
