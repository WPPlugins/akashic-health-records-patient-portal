import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Eye, Loader2, PencilLine, ScanEye } from "lucide-react";
import { EmptyState } from "../../../components/ui/empty-state";
import { useMyHistoryService } from "../../../services/MyHistoryService.tsx";
import { HttpError } from "../../../services/HttpService.tsx";
import { hasReadableEntityName, type MyHistoryEvent } from "../../../utils/history/collapseHistory";
import { resourceLabel } from "../../../utils/history/resourceLabel";
import { describeHistoryWindow } from "../../../utils/history/describeHistoryWindow";
import { formatDateTime } from "../../../utils/dateUtils";
import { forThisViewer, ownedRead } from "../../../utils/ownedRead";
import { onViewerChange, viewerEpoch } from "../../../utils/writeThroughHold";

// One page of this person's rows per look; the server filters by actor before it pages.
const PAGE_SIZE = 20;
// How long one look may take before the panel says it could not load.
const PERSON_ACTIVITY_READ_DEADLINE_MS = 20_000;

const VERBS: Record<string, string> = { R: "Opened", C: "Added", U: "Changed", D: "Removed" };

// Everything shown is stamped with the person it was read for, so another person's rows, failure
// or late answer can never appear under this one.
interface Found {
  id: string;
  status: "ready" | "failed" | "refused";
  rows: MyHistoryEvent[];
  cursor?: string;
  mayHaveOlder: boolean;
}

export const PersonActivity = ({ relatedPersonId }: { relatedPersonId: string }) => {
  const { fetchMyHistory } = useMyHistoryService();
  const [found, setFound] = useState<Found | null>(null);
  const [looking, setLooking] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // One opening per viewer, practice and person; a change of any of them is a new look.
  const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
  const opening = relatedPersonId + "|" + viewer;
  const asking = useRef(opening);
  asking.current = opening;
  const reads = useRef(new Set<AbortController>());
  // Bumped by every first look, so an older page or answer from a look since replaced is dropped.
  const generation = useRef(0);

  // Reads onward from `before`; the first look replaces what is shown, a further look adds to it.
  const look = useCallback(async (askedFor: string, before: string | undefined, first: boolean) => {
    const actor = `RelatedPerson/${askedFor}`;
    const scope = asking.current;
    if (first) {
      reads.current.forEach((read) => read.abort());
      reads.current.clear();
      generation.current += 1;
    }
    const asked = generation.current;
    const stillAsked = forThisViewer(() => asking.current === scope && generation.current === asked);
    setLooking(true);
    setMoreFailed(false);
    if (first) setFound(null);
    try {
      const response = await ownedRead((request) => fetchMyHistory(before, { agent: actor, count: PAGE_SIZE }, request),
        { deadlineMs: PERSON_ACTIVITY_READ_DEADLINE_MS, owns: stillAsked, track: reads.current });
      if (!stillAsked()) return;
      // A server that ignored the filter must not put someone else's rows under this name.
      const rows = (response.events ?? []).filter((event) => event.actorReference === actor);
      const cursor = response.olderThan ?? rows[rows.length - 1]?.recorded;
      const older = (response.mayHaveOlder ?? false) && !!cursor && cursor !== before;
      setFound((current) => ({
        id: scope,
        status: "ready",
        rows: first || current?.id !== scope ? rows : [...current.rows, ...rows],
        cursor,
        mayHaveOlder: older,
      }));
    } catch (error) {
      if (!stillAsked()) return;
      console.error("Failed to read this person's activity:", error);
      if (!first) setMoreFailed(true);
      else setFound({ id: scope, status: error instanceof HttpError && error.status === 403 ? "refused" : "failed", rows: [], mayHaveOlder: false });
    } finally {
      if (stillAsked()) setLooking(false);
    }
  }, [fetchMyHistory]);

  useEffect(() => {
    const live = reads.current;
    void look(relatedPersonId, undefined, true);
    return () => {
      generation.current += 1;
      live.forEach((read) => read.abort());
      live.clear();
    };
  }, [look, relatedPersonId, viewer]);

  const mine = found && found.id === opening ? found : null;

  if (!mine) {
    return (
      <p className="ahr-family-activity-note" data-testid="person-activity-loading">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Reading their activity…
      </p>
    );
  }
  if (mine.status === "refused") {
    return <p className="ahr-family-activity-note" role="alert">The activity on this record is not yours to see.</p>;
  }
  if (mine.status === "failed") {
    return (
      <div className="ahr-family-activity-note" role="alert">
        <span>We couldn&rsquo;t load their activity.</span>
        <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void look(relatedPersonId, undefined, true)}>Try again</button>
      </div>
    );
  }

  // The filtered feed has no 90-day floor, so with nothing older this is all of it.
  const windowLine = mine.mayHaveOlder
    ? describeHistoryWindow({ mayHaveOlder: true, olderThan: mine.cursor, oldest: mine.rows[mine.rows.length - 1]?.recorded })
    : "That is all of their activity on your record.";
  return (
    <div className="ahr-family-activity" data-testid="person-activity">
      {mine.rows.length === 0 ? (
        // Only after a read that answered: a stretch with nothing from them, or the whole window.
        <EmptyState
          icon={ScanEye}
          title={mine.mayHaveOlder
            ? "Nothing from them in this stretch of your record."
            : "They have not opened or changed anything on your record."}
          data-testid="person-activity-empty"
        />
      ) : (
        <ul className="ahr-family-activity-list">
          {mine.rows.map((event, index) => {
            const Icon = event.action === "R" ? Eye : PencilLine;
            return (
              <li key={event.id ?? index} className="ahr-family-activity-row">
                <Icon className="ahr-family-activity-icon" aria-hidden="true" />
                <span className="ahr-family-activity-what">
                  {hasReadableEntityName(event)
                    ? event.entityName
                    : `${VERBS[event.action ?? ""] ?? "Used"} ${resourceLabel(event.resourceType)}`}
                </span>
                <span className="ahr-family-activity-when">{formatDateTime(event.recorded)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {(mine.rows.length > 0 || mine.mayHaveOlder) && <p className="ahr-family-activity-window">{windowLine}</p>}
      {moreFailed && <p className="ahr-family-activity-note" role="alert">We couldn&rsquo;t read further back. Try again.</p>}
      {mine.mayHaveOlder && (
        <button type="button" className="btn btn-blue-ghost-sm" disabled={looking} onClick={() => void look(relatedPersonId, mine.cursor, false)}>
          {looking ? "Looking…" : "Look further back"}
        </button>
      )}
    </div>
  );
};

export default PersonActivity;
