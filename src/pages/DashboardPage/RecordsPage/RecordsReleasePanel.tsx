import { useLayoutEffect, useRef, useState } from "react";
import { AlertCircle, ExternalLink, FileText, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { CheckboxControl } from "../../../components/ui/checkbox-control.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { useListOwner } from "../../../hooks/useListOwner";
import { useStaffPermissionServiceContext } from "../../../services";
import { newOperationId, recordsConflict, type RecordsRequest } from "../../../services/RecordsService.tsx";
import {
  ReleaseCallUnanswered, useRecordsReleaseService, type RecordsCategory, type RecordsFaxAttempt, type RecordsManifestSummary, type ReleaseCallOwner,
  type ReleaseWrite,
} from "../../../services/RecordsReleaseService.tsx";
import { formatDate } from "../../../utils/dateUtils";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { NOT_OFFERED_NOTE, OFFERED, CATEGORY_LABEL, categoryLines, leftOutReasons } from "./releaseWords.ts";
import { BASIS_UNAVAILABLE } from "./recordsWords.ts";
import "./RecordsRelease.css";

interface Props {
  request: RecordsRequest;
  canStep: boolean;
  onChanged: (request: RecordsRequest) => void;
}

const BUILDABLE = new Set(["in-progress", "awaiting-approval"]);
const SHOWN = new Set(["in-progress", "awaiting-approval", "approved", "delivering", "delivery-unconfirmed", "delivered"]);

// A convenience only: the link is also shown, so a blocked window still leaves a way to the packet.
const openLink = (url: string) => { window.open(url, "_blank", "noopener"); };

/** What a fax answer says about the attempt, never more than the server recorded. */
const faxWords = (receipt?: RecordsFaxAttempt, owed?: string): string | undefined => {
  if (receipt?.state === "submitted") return owed ? "The fax service took the packet; its answer was recorded late. That is not delivery." : undefined;
  if (receipt?.state === "failed") return "The fax was not sent.";
  if (receipt?.state === "unconfirmed") return "The fax service did not say whether it took the packet. Ask the recipient; it is never sent twice by itself.";
  if (owed || receipt?.state === "intent") return "It is not known yet whether the fax service took the packet. Ask the recipient before doing anything else; it is never sent twice by itself.";
  return undefined;
};

// The release half of an incoming request. What the packet holds, whether it may go and where, are all decided
// by the server; this shows what it decided and offers only the step the request is at. Every call belongs to this
// opening of this request: once the view closes or moves to another request, viewer or session, a late answer
// changes nothing and opens nothing.
const RecordsReleasePanel = ({ request, canStep, onChanged }: Props) => {
  const { canManage } = useStaffPermissionServiceContext();
  const { buildPacket, previewPacket, approveRelease, handOver, sendFax, confirmDelivered } = useRecordsReleaseService();
  const [selected, setSelected] = useState<RecordsCategory[]>(OFFERED);
  const [manifest, setManifest] = useState<RecordsManifestSummary>();
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirmation, setConfirmation] = useState("");
  const [link, setLink] = useState<string>();
  const [relink, setRelink] = useState<{ write: ReleaseWrite; kind: "download" | "print" }>();
  const pending = useRef<{ key: string; operationId: string }>();
  // The step whose answer was lost: its inputs stay as sent until a retry learns what happened to them.
  const lost = useRef<string>();
  const [frozenNote, setFrozenNote] = useState<string>();

  const { owner, live } = useListOwner(buildPacket);
  const opening = useRef<AbortController | null>(null);
  const openingKey = request.organizationId + "/" + request.requestId;
  useLayoutEffect(() => {
    const controller = new AbortController();
    opening.current = controller;
    return () => {
      controller.abort();
      if (opening.current === controller) opening.current = null;
    };
  }, [openingKey, owner]);

  if (request.direction !== "incoming" || !SHOWN.has(request.state)) return null;

  const mayWork = canManage("records");
  const mayRelease = mayWork && canManage("records-release");
  const missing = [!request.patient && "match the patient", !request.recipient && "verify the recipient", !request.basis && "record the basis"]
    .filter(Boolean) as string[];

  /** This opening's call owner, and whether it is still the opening shown, asked at the moment of use. */
  const begin = () => {
    const mine = opening.current;
    if (!mine) return undefined;
    const of = owner;
    const alive = () => opening.current === mine && !mine.signal.aborted && live(of);
    const call: ReleaseCallOwner = {
      organizationId: request.organizationId,
      signal: mine.signal,
      admit: () => { if (!alive()) throw new DOMException("This release view was closed.", "AbortError"); },
    };
    return { call, alive };
  };

  /**
   * Runs one write. A retry of the same step, at the same version and with the same inputs, reuses its operation id,
   * so it is applied once; changed inputs are a new operation, which the server refuses if the first one landed.
   * A frozen write is retried exactly as first sent.
   */
  const step = async <T,>(name: string, inputs: string, call: (write: ReleaseWrite, owner: ReleaseCallOwner) => Promise<T>, frozen?: ReleaseWrite) => {
    const run = begin();
    if (!run) return undefined;
    const key = name + "|" + request.version + "|" + inputs;
    if (pending.current?.key !== key) pending.current = { key, operationId: newOperationId() };
    const write = frozen ?? { operationId: pending.current.operationId, expectedVersion: request.version };
    setBusy(name);
    setError(undefined);
    setNotice(undefined);
    lost.current = undefined;
    try {
      const answer = await call(write, run.call);
      if (!run.alive()) return undefined;
      pending.current = undefined;
      return { answer, write, alive: run.alive };
    } catch (failure) {
      if (!run.alive()) return undefined;
      const conflict = recordsConflict(failure);
      if (conflict?.current) {
        pending.current = undefined;
        onChanged(conflict.current);
      }
      if (conflict) setNotice(conflict.message);
      else {
        // Unanswered or lost: its write and inputs are kept, so a retry is the same operation, never a second one.
        lost.current = name;
        setError(failure instanceof ReleaseCallUnanswered ? failure.message
          : relayServerFailure(failure, "That step was not confirmed. Try again; it will not be applied twice."));
      }
      return undefined;
    } finally {
      if (run.alive()) setBusy(undefined);
    }
  };

  const build = async () => {
    const done = await step("build", selected.join(","), (write, call) => buildPacket(request.requestId, write, selected, call));
    if (done?.alive()) { setManifest(done.answer.manifest); onChanged(done.answer.request); }
  };

  const review = async () => {
    const run = begin();
    if (!run) return;
    setBusy("review");
    setError(undefined);
    try {
      const answer = await previewPacket(request.requestId, run.call);
      if (!run.alive()) return;
      setManifest(answer.manifest);
      setLink(answer.url);
      openLink(answer.url);
    } catch (failure) {
      if (!run.alive()) return;
      const conflict = recordsConflict(failure);
      if (conflict) setNotice(conflict.message);
      else setError(failure instanceof ReleaseCallUnanswered ? "The packet got no answer in time. Try opening it again."
        : relayServerFailure(failure, "The packet could not be opened."));
    } finally {
      if (run.alive()) setBusy(undefined);
    }
  };

  const approve = async () => {
    const done = await step("approve", "", (write, call) => approveRelease(request.requestId, write, call));
    if (done?.alive()) onChanged(done.answer.request);
  };

  /** The hand-over is recorded; its link is shown, or asked for again under the very write that recorded it. */
  const handedOver = (answer: { url?: string; linkOwed?: string }, write: ReleaseWrite, kind: "download" | "print") => {
    if (answer.url) {
      setRelink(undefined);
      setLink(answer.url);
      openLink(answer.url);
    } else {
      setRelink({ write, kind });
      setNotice(answer.linkOwed ?? "The hand-over is recorded. Get the link again.");
    }
  };

  const deliver = async () => {
    const method = request.recipient?.method;
    if (method === "fax") {
      const done = await step("send", "fax", (write, call) => sendFax(request.requestId, write, call));
      if (!done?.alive()) return;
      onChanged(done.answer.request);
      const words = faxWords(done.answer.receipt, done.answer.owed);
      if (words) setNotice(words);
    } else if (method === "download" || method === "print") {
      const done = await step("send", method, (write, call) => handOver(request.requestId, write, method, call));
      if (!done?.alive()) return;
      onChanged(done.answer.request);
      handedOver(done.answer, done.write, method);
    }
  };

  const linkAgain = async () => {
    if (!relink) return;
    const done = await step("relink", relink.kind, (write, call) => handOver(request.requestId, write, relink.kind, call), relink.write);
    if (done?.alive()) handedOver(done.answer, relink.write, relink.kind);
  };

  const delivered = async () => {
    const note = frozenNote ?? confirmation.trim();
    const done = await step("delivered", note, (write, call) => confirmDelivered(request.requestId, write, note, call));
    if (done?.alive()) onChanged(done.answer.request);
    if (lost.current === "delivered") setFrozenNote(note);
    else setFrozenNote(undefined);
  };

  const lines = manifest ? categoryLines(manifest) : [];
  const leftOut = manifest ? leftOutReasons(manifest) : [];
  const sendLabel = request.recipient?.method === "fax" ? `Send fax to ${request.recipient.fax ?? "the recipient"}`
    : request.recipient?.method === "print" ? "Print packet" : "Download packet";
  const spin = (name: string) => busy === name && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />;

  return (
    <section className="records-release" aria-labelledby="records-release-title">
      <h2 id="records-release-title" className="records-history-title">Release</h2>

      {error && (<Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>)}
      {notice && (<Alert><AlertCircle className="h-4 w-4" /><AlertDescription>{notice}</AlertDescription></Alert>)}

      {BUILDABLE.has(request.state) && mayWork && (
        <div className="records-form">
          <fieldset className="records-release__categories" disabled={!canStep || Boolean(busy)}>
            <legend className="records-note">What goes in the packet</legend>
            {OFFERED.map((category) => (
              <CheckboxControl key={category} label={CATEGORY_LABEL[category]} checked={selected.includes(category)}
                onChange={(on: boolean) => setSelected((now) => (on
                  ? OFFERED.filter((c) => c === category || now.includes(c))
                  : now.filter((c) => c !== category)))} />
            ))}
          </fieldset>
          <p className="records-note">{NOT_OFFERED_NOTE}</p>
          {missing.length > 0 && <p className="records-note">Before building the packet, {missing.join(", ")}.</p>}
          {request.basis && BASIS_UNAVAILABLE[request.basis.kind] && <p className="records-note">{BASIS_UNAVAILABLE[request.basis.kind]}</p>}
          <div className="records-actions">
            <Button className={request.manifest ? "btn btn-blue-tonal" : "btn btn-blue"}
              disabled={!canStep || Boolean(busy) || missing.length > 0 || selected.length === 0} onClick={() => void build()}>
              {spin("build")}
              {request.manifest ? "Build again" : "Build packet"}
            </Button>
          </div>
        </div>
      )}

      {request.manifest && (
        <div className="records-actions">
          <Button className="btn btn-blue-ghost" disabled={Boolean(busy)} onClick={() => void review()}>
            {busy === "review" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <FileText className="h-4 w-4" aria-hidden="true" />}
            Open packet
          </Button>
        </div>
      )}

      {(link || relink) && (
        <div className="records-actions">
          {link && (
            <Button asChild className="btn btn-blue-ghost">
              <a href={link} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Open the packet
              </a>
            </Button>
          )}
          {link && <p className="records-note records-release__grow">This link works for a few minutes.</p>}
          {relink && (
            <Button className="btn btn-blue-tonal" disabled={Boolean(busy)} onClick={() => void linkAgain()}>
              {spin("relink")}
              Get the link again
            </Button>
          )}
        </div>
      )}

      {manifest && (
        <div className="records-release__summary">
          <dl className="records-facts">
            <dt>Records through</dt>
            <dd>{manifest.cutoff ? `${formatDate(manifest.cutoff)}, when this practice's access ends` : "The day the packet was built"}</dd>
            <dt>Complete</dt>
            <dd>{manifest.completeness === "available-through-cutoff" ? "Every chosen category was read in full" : "No: some categories are left out, below"}</dd>
          </dl>
          <ul className="records-release__lines">
            {lines.map((line) => (
              <li key={line.category}>
                <span className="records-release__label">{line.label}</span>
                <span className="records-release__count">
                  {line.status === "read-whole"
                    ? `${line.included} included` + (line.withheld + line.unavailable ? `, ${line.withheld + line.unavailable} left out` : "")
                    : line.status === "truncated" ? "Not read in full, so left out" : `Left out: ${line.reason ?? "could not be read"}`}
                </span>
              </li>
            ))}
          </ul>
          {leftOut.length > 0 && (
            <>
              <p className="records-note">Left out, and not named in the packet:</p>
              <ul className="records-release__reasons">
                {leftOut.map((entry) => <li key={entry.reason}>{entry.count} {entry.count === 1 ? "record" : "records"}: {entry.reason}</li>)}
              </ul>
            </>
          )}
          {(manifest.files ?? []).length > 0 && (
            <>
              <p className="records-note">Document files</p>
              <ul className="records-release__reasons">
                {(manifest.files ?? []).map((file, index) => (
                  <li key={`${file.reference}-${index}`}>
                    {file.title}: {file.status === "attached" ? "attached" : `not attached, ${file.reason ?? "no reason recorded"}`}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {request.state === "awaiting-approval" && (mayRelease ? (
        <div className="records-actions">
          <p className="records-note records-release__grow">Approving sends exactly this packet. Changing the details afterwards withdraws the approval.</p>
          <Button className="btn btn-blue" disabled={!canStep || Boolean(busy)} onClick={() => void approve()}>
            {spin("approve")}
            Approve release
          </Button>
        </div>
      ) : <p className="records-note">Waiting for someone who may release records to approve it.</p>)}

      {request.state === "approved" && (mayRelease ? (
        <div className="records-actions">
          <Button className="btn btn-blue" disabled={!canStep || Boolean(busy)} onClick={() => void deliver()}>
            {spin("send")}
            {sendLabel}
          </Button>
        </div>
      ) : <p className="records-note">Approved. Someone who may release records sends it.</p>)}

      {(request.state === "delivering" || request.state === "delivery-unconfirmed") && (
        <div className="records-actions">
          <p className="records-note records-release__grow">
            {request.state === "delivering"
              ? "Sending has started. That is not delivery: mark it delivered once the recipient confirms."
              : "The fax may not have gone through. Ask the recipient before doing anything else; it is never sent twice by itself."}
          </p>
          {mayRelease && (
            <>
              <div className="records-field records-release__grow">
                <Label htmlFor="records-release-confirmation">How the recipient confirmed *</Label>
                <Input id="records-release-confirmation" value={frozenNote ?? confirmation} disabled={!canStep || Boolean(busy) || frozenNote !== undefined}
                  placeholder="For example: their front desk confirmed by phone"
                  onChange={(event) => setConfirmation(event.target.value)} />
              </div>
              <Button className="btn btn-blue-tonal" disabled={!canStep || Boolean(busy) || (frozenNote ?? confirmation.trim()).length < 3}
                onClick={() => void delivered()}>
                {spin("delivered")}
                Mark delivered
              </Button>
              {frozenNote !== undefined && (
                <p className="records-note records-release__grow">The last confirmation was not answered, so it is sent again as it was; it is recorded once.</p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};

export default RecordsReleasePanel;
