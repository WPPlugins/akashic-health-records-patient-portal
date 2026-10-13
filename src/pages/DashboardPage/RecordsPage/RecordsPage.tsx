import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FileStack, Loader2, Plus } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { ToggleGroupControl, ToggleGroupControlOption } from "../../../components/ui/toggle-group-control.tsx";
import { useAuthServiceContext, useStaffPermissionServiceContext } from "../../../services";
import { useRecordsService, type RecordsDirection, type RecordsRequest } from "../../../services/RecordsService.tsx";
import { formatDate, formatDateTime } from "../../../utils/dateUtils";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import NewRecordsRequestDialog from "./NewRecordsRequestDialog.tsx";
import RecordsRequestDialog from "./RecordsRequestDialog.tsx";
import { QUEUES, STATE_LABEL, claimedByOther, newer } from "./recordsWords.ts";
import "./RecordsPage.css";

const rowMeta = (request: RecordsRequest, me: string | undefined): string => {
  const parts = [];
  if (request.dueAt) parts.push("Due " + formatDate(request.dueAt));
  parts.push("Updated " + formatDateTime(request.updatedAt));
  if (claimedByOther(request, me)) parts.push("Someone is working this");
  else if (request.claim?.by === me) parts.push("You are working this");
  return parts.join(" - ");
};

// The queue is eventually consistent, so a request this screen just wrote is held at the version the
// server answered until the queue catches up; opening a request always rereads it by id.
const RecordsPage = () => {
  const { canManage } = useStaffPermissionServiceContext();
  const { currentUser, currentOrganization } = useAuthServiceContext();
  const { listRequests } = useRecordsService();
  const mayWork = canManage("records");
  const me = currentUser?.fhir?.id ? "Practitioner/" + currentUser.fhir.id : undefined;
  // What this screen shows belongs to one viewer in one practice; anything read for another is dropped.
  const owner = (me ?? "") + "|" + (currentOrganization?.id ?? "");
  // Each owner change starts a new lifetime, so returning to an earlier owner never revives what was open then.
  const lifetime = useRef({ owner, generation: 0 });
  if (lifetime.current.owner !== owner) lifetime.current = { owner, generation: lifetime.current.generation + 1 };
  const generation = lifetime.current.generation;
  const openings = useRef(0);
  const organizationId = currentOrganization?.id;
  // Each list read is admitted for this owner, sent under this practice, and cancelled when a newer read replaces it.
  const lives = useSaveScope(owner);
  const lastRead = useRef<SaveOperation>();

  const [direction, setDirection] = useState<RecordsDirection>("incoming");
  const [queueKey, setQueueKey] = useState("open");
  const [rows, setRows] = useState<RecordsRequest[]>([]);
  const [held, setHeld] = useState<Record<string, RecordsRequest>>({});
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  // A dialog belongs to the lifetime it opened in, and each opening of the new-request dialog is its own.
  const [creating, setCreating] = useState<{ generation: number; opening: number }>();
  const [opened, setOpened] = useState<{ generation: number; requestId: string }>();

  const queue = QUEUES[direction].find((q) => q.key === queueKey) ?? QUEUES[direction][0];
  // Only the latest list read may publish; a read for a queue, direction or owner since replaced is dropped.
  const run = useRef(0);

  useEffect(() => {
    setRows([]);
    setHeld({});
    setOpened(undefined);
    setCreating(undefined);
  }, [owner]);

  const reload = useCallback(async () => {
    const mine = ++run.current;
    lastRead.current?.retire();
    const life = lives.start();
    lastRead.current = life;
    setRows([]);
    setLoading(true);
    setError(undefined);
    try {
      const answer = await listRequests(direction, queue.states, { admit: life.admit, signal: life.transport.signal, organizationId });
      if (run.current !== mine) return;
      setRows(answer.requests.filter((request) => request.direction === direction));
      setTruncated(answer.truncated);
    } catch (failure) {
      if (run.current !== mine) return;
      console.error("Error loading records requests:", failure);
      setError(relayServerFailure(failure, "Records requests could not be loaded."));
    } finally {
      if (run.current === mine) setLoading(false);
    }
  }, [direction, listRequests, lives, organizationId, queue.states]);

  useEffect(() => {
    void reload();
    return () => { run.current += 1; };
  }, [reload, owner]);

  // A written request replaces its queue copy, and leaves the queue when its state moves elsewhere.
  const remember = useCallback((request: RecordsRequest) => setHeld((current) => ({
    ...current,
    [request.requestId]: current[request.requestId] ? newer(current[request.requestId], request) : request,
  })), []);
  // A write answered after the lifetime it started in belongs to the old screen, not this one.
  const keep = useCallback((request: RecordsRequest) => {
    if (lifetime.current.generation === generation) remember(request);
  }, [generation, remember]);

  const merged = new Map<string, RecordsRequest>();
  for (const row of rows) merged.set(row.requestId, held[row.requestId] ? newer(row, held[row.requestId]) : row);
  for (const request of Object.values(held)) {
    if (request.direction === direction && !merged.has(request.requestId)) merged.set(request.requestId, request);
  }
  const visible = [...merged.values()]
    .filter((request) => request.direction === direction && queue.states.includes(request.state))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  return (
    <div>
      <div className="records-head">
        <div className="min-w-0">
          <h1 className="ak-page-title">Records requests</h1>
          <p className="ak-page-title__sub">Requests for records held here, and records this practice has asked for.</p>
        </div>
        {mayWork && (
          <Button className="btn btn-blue" onClick={() => setCreating({ generation, opening: ++openings.current })}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            New request
          </Button>
        )}
      </div>

      <div className="ak-page-body">
        <div className="records-filters">
          <ToggleGroupControl label="Requests" value={direction} isBlock
            onChange={(value) => { setDirection(value === "outgoing" ? "outgoing" : "incoming"); setQueueKey("open"); }}>
            <ToggleGroupControlOption value="incoming" label="Asked of us" />
            <ToggleGroupControlOption value="outgoing" label="Asked by us" />
          </ToggleGroupControl>
          <ToggleGroupControl label="Show" value={queue.key} isBlock onChange={setQueueKey}>
            {QUEUES[direction].map((q) => <ToggleGroupControlOption key={q.key} value={q.key} label={q.label} />)}
          </ToggleGroupControl>
        </div>

        {error && !loading && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
            <Button className="btn btn-blue-ghost" onClick={() => void reload()}>Try again</Button>
          </Alert>
        )}

        {loading && <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading requests</p>}

        {!loading && !error && visible.length === 0 && (
          <EmptyState icon={FileStack} title={"No " + queue.label.toLowerCase() + " requests"}
            description={mayWork ? "Log a request when one arrives, or ask another practice for records." : undefined} />
        )}

        {!loading && visible.length > 0 && (
          <ul className="records-list ak-card-list">
            {visible.map((request) => (
              <li key={request.requestId}>
                <button type="button" className="records-row ak-card" onClick={() => setOpened({ generation, requestId: request.requestId })}>
                  <span className="records-row__who">{request.counterpart.name}</span>
                  <span className="records-row__state">{STATE_LABEL[request.state]}</span>
                  <span className="records-row__meta">{rowMeta(request, me)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {truncated && <p className="records-note">Showing the newest 100 in each state.</p>}
      </div>

      {creating?.generation === generation && (
        <NewRecordsRequestDialog key={creating.opening} organizationId={organizationId} mayWork={mayWork}
          onClose={() => setCreating((now) => (now === creating ? undefined : now))}
          onCreated={(request) => {
            if (lifetime.current.generation !== generation) return;
            keep(request); setDirection(request.direction); setQueueKey("open"); setOpened({ generation, requestId: request.requestId });
          }} />
      )}
      {opened?.generation === generation && (
        <RecordsRequestDialog key={generation + "|" + opened.requestId} requestId={opened.requestId} organizationId={organizationId} me={me} mayWork={mayWork}
          onClose={() => setOpened((now) => (now === opened ? undefined : now))} onChanged={keep} />
      )}
    </div>
  );
};

export default RecordsPage;
