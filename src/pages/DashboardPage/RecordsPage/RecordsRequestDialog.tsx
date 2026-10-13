import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";
import {
  newOperationId, recordsConflict, useRecordsService,
  type RecordsDetailsChange, type RecordsHistoryEntry, type RecordsRequest, type RecordsRequestAction,
} from "../../../services/RecordsService.tsx";
import { formatDate, formatDateTime } from "../../../utils/dateUtils";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { actionAttempt, type ActionAttempt, type ReferralRequestScope } from "../../../utils/referralRequestScope";
import { isSaveRetired, useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import RecordsDetailsForm, { type RecordsDraft } from "./RecordsDetailsForm.tsx";
import RecordsOriginals from "./RecordsOriginals.tsx";
import RecordsReleasePanel from "./RecordsReleasePanel.tsx";
import { BASIS_LABEL, SCOPE_LABEL, STATE_LABEL, basisAvailability, claimedByOther } from "./recordsWords.ts";

interface Props {
  requestId: string;
  organizationId?: string;
  me?: string;
  mayWork: boolean;
  onClose: () => void;
  onChanged: (request: RecordsRequest) => void;
}

const FINISHED = new Set(["delivered", "filed", "cancelled"]);
const ACTION_LIFETIME_MS = 10 * 60 * 1000;

const RecordsRequestDialog = ({ requestId, organizationId, me, mayWork, onClose, onChanged }: Props) => {
  const { getRequest, getHistory, writeRequest } = useRecordsService();
  const [request, setRequest] = useState<RecordsRequest>();
  const [history, setHistory] = useState<RecordsHistoryEntry[]>([]);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [busy, setBusy] = useState<string>();
  // The version an edit opened, and the edits carried onto a newer one the editor chose to review.
  const [editing, setEditing] = useState<{ base: RecordsRequest; carried?: Partial<RecordsDraft> }>();
  // A retried step keeps its operation id, so a lost answer is replayed rather than applied twice.
  const pending = useRef<{ key: string; operationId: string }>();
  // Each read and write is admitted only while it is the latest one this dialog started.
  const run = useRef(0);

  useEffect(() => () => { run.current += 1; }, [requestId]);
  // Every call is this opening's: admitted by it, sent under its practice, and cancelled when it closes or its request,
  // practice or viewer changes. A step is also bound to the authority to work records; losing it retires the step.
  const lives = useSaveScope(organizationId + ":" + requestId);
  const mayWorkNow = useRef(mayWork);
  mayWorkNow.current = mayWork;
  // Losing the authority retires every step under way for good, so getting it back does not revive one.
  const attempts = useRef(new Set<ActionAttempt>());
  useEffect(() => {
    if (mayWork) return;
    attempts.current.forEach((attempt) => attempt.retire());
    attempts.current.clear();
  }, [mayWork]);
  const scopeOf = useCallback((life: SaveOperation): ReferralRequestScope =>
    ({ admit: life.admit, signal: life.transport.signal, organizationId }), [organizationId]);

  const load = useCallback(async () => {
    const mine = ++run.current;
    setError(undefined);
    try {
      const scope = scopeOf(lives.start());
      const [fresh, past] = await Promise.all([getRequest(requestId, scope), getHistory(requestId, scope)]);
      if (run.current !== mine) return;
      setRequest(fresh);
      setHistory(past.history);
      onChanged(fresh);
    } catch (failure) {
      if (run.current !== mine || isSaveRetired(failure)) return;
      console.error("Error reading a records request:", failure);
      setError(relayServerFailure(failure, "This request could not be read."));
    }
  }, [getHistory, getRequest, lives, onChanged, requestId, scopeOf]);

  useEffect(() => { void load(); }, [load]);

  const act = async (action: RecordsRequestAction, change: RecordsDetailsChange = {}, expectedVersion = request?.version) => {
    if (!request || expectedVersion === undefined) return;
    const mine = ++run.current;
    const scope = actionAttempt(scopeOf(lives.start(ACTION_LIFETIME_MS)), () => mayWorkNow.current);
    attempts.current.add(scope);
    scope.signal.addEventListener("abort", () => attempts.current.delete(scope), { once: true });
    const key = action + JSON.stringify(change) + expectedVersion;
    if (pending.current?.key !== key) pending.current = { key, operationId: newOperationId() };
    setBusy(action);
    setError(undefined);
    setNotice(undefined);
    try {
      const answer = await writeRequest(request.requestId, { operationId: pending.current.operationId, expectedVersion, action, ...change }, scope);
      if (run.current !== mine) return;
      pending.current = undefined;
      setRequest(answer.request);
      onChanged(answer.request);
      setEditing(undefined);
      const past = await getHistory(request.requestId, scope).catch(() => undefined);
      if (past && run.current === mine) setHistory(past.history);
    } catch (failure) {
      if (run.current !== mine || isSaveRetired(failure)) return;
      const conflict = recordsConflict(failure);
      if (conflict?.current) {
        pending.current = undefined;
        setRequest(conflict.current);
        onChanged(conflict.current);
        setNotice(conflict.message);
      } else if (conflict) {
        setNotice(conflict.message);
      } else {
        console.error("Error updating a records request:", failure);
        setError(relayServerFailure(failure, "That step was not confirmed. Try again; it will not be applied twice."));
      }
    } finally {
      if (run.current === mine) setBusy(undefined);
    }
  };

  const open = request && !FINISHED.has(request.state);
  const heldByOther = request ? claimedByOther(request, me) : false;
  const mine = request?.claim?.by === me && request?.claim && Date.parse(request.claim.until) > Date.now();
  const canStep = Boolean(mayWork && open && !heldByOther && !busy);
  const editLock = !mayWork ? "You can no longer change records requests." : !open ? "This request is finished, so its details are fixed."
    : heldByOther ? "Someone else is working this request, so its details cannot be saved now." : undefined;

  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{request ? request.counterpart.name : "Records request"}</DialogTitle>
          <DialogDescription>
            {request ? (request.direction === "incoming" ? "Asks this practice for records" : "This practice asked for records") : "Reading the request"}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
        {!request && !error && <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading</p>}

        {request && (
          <div className="records-detail">
            <dl className="records-facts">
              <dt>Status</dt><dd>{STATE_LABEL[request.state]}</dd>
              {request.counterpart.organization && (<><dt>Organization</dt><dd>{request.counterpart.organization}</dd></>)}
              {request.counterpart.fax && (<><dt>Fax</dt><dd>{request.counterpart.fax}</dd></>)}
              {request.counterpart.email && (<><dt>Email</dt><dd>{request.counterpart.email}</dd></>)}
              {request.dueAt && (<><dt>Due</dt><dd>{formatDate(request.dueAt)}</dd></>)}
              {request.direction === "incoming" && (<><dt>Which records</dt><dd>{SCOPE_LABEL[request.scope]}</dd></>)}
              {request.direction === "incoming" && (
                <><dt>Basis</dt><dd>{request.basis ? BASIS_LABEL[request.basis.kind] + (request.basis.note ? ": " + request.basis.note : "") + basisAvailability(request.basis) : "Not decided yet"}</dd></>
              )}
              {request.recipient && (<><dt>Send to</dt><dd>{request.recipient.name + (request.recipient.fax ? ", fax " + request.recipient.fax : "") + " (" + request.recipient.method + ")"}</dd></>)}
              <dt>Patient</dt><dd>{request.patient ? "Matched" : "Not matched yet"}</dd>
              {request.claim && Date.parse(request.claim.until) > Date.now() && (
                <><dt>Working</dt><dd>{mine ? "You" : "Someone else"}, until {formatDateTime(request.claim.until)}</dd></>
              )}
            </dl>

            {mayWork && open && (
              <div className="records-actions">
                {!mine && !heldByOther && <Button className="btn btn-blue-tonal" disabled={!!busy} onClick={() => void act("claim")}>Work this request</Button>}
                {mine && <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void act("release-claim")}>Let it go</Button>}
                {request.state === "received" && <Button className="btn btn-blue" disabled={!canStep} onClick={() => void act("start")}>Start</Button>}
                {request.state === "draft" && <Button className="btn btn-blue" disabled={!canStep} onClick={() => void act("send-request")}>Mark as sent</Button>}
                {!editing && <Button className="btn btn-blue-ghost" disabled={!canStep} onClick={() => setEditing({ base: request })}>Edit details</Button>}
                {["received", "in-progress", "awaiting-approval", "approved", "draft", "awaiting-records"].includes(request.state) && (
                  <Button className="btn btn-red-ghost" disabled={!canStep} onClick={() => void act("cancel")}>Cancel request</Button>
                )}
              </div>
            )}
            {heldByOther && mayWork && open && <p className="records-note">Someone else is working this request. It frees up when their hold lapses.</p>}

            {editing && (
              <RecordsDetailsForm key={editing.base.version} base={editing.base} current={request} carried={editing.carried}
                busy={Boolean(busy)} locked={editLock}
                onSave={(change) => void act("update-details", change, editing.base.version)}
                onReconcile={(carried) => setEditing({ base: request, carried })} />
            )}

            <RecordsReleasePanel key={request.organizationId + "/" + request.requestId} request={request} canStep={canStep}
              onChanged={(fresh) => { setRequest(fresh); onChanged(fresh); void getHistory(fresh.requestId).then((past) => setHistory(past.history), () => undefined); }} />
            {request.direction === "outgoing" && ["awaiting-records", "records-received", "filed"].includes(request.state) && (
              <RecordsOriginals request={request} canStep={Boolean(mayWork && !heldByOther && !busy)} mayAct={Boolean(mayWork && !heldByOther)}
                onRequest={(next) => { setRequest(next); onChanged(next); void getHistory(next.requestId).then((past) => setHistory(past.history)).catch(() => undefined); }} />
            )}

            <h2 className="records-history-title">History</h2>
            <ol className="records-history">
              {history.map((entry) => (
                <li key={entry.version}>
                  <span>{formatDateTime(entry.at)}</span> <span>{entry.action.replace(/-/g, " ")}</span> <span>{STATE_LABEL[entry.state]}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default RecordsRequestDialog;
