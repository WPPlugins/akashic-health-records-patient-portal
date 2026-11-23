import { Button } from "../../../components/ui/button";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { useAuthServiceContext } from "../../../services";
import { HttpError } from "../../../services/HttpService.tsx";
import type { PersonalAttempt } from "../../../services/PersonalRecordsService";
import type { RecordsCallScope } from "../../../services/RecordsService.tsx";
import type { CompletedConnection, ImportRestart, RecordsConnection } from "../../../services/RecordsConnectionsService.tsx";
import { isSaveRetired, startSaveOperation, useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { onViewerChange } from "../../../utils/writeThroughHold";
import { authSessionId, credentials } from "../../../services/authStorage";
import { environment } from "../../../environments/environment";
import {
  capturedConnectionReturn, forgetConnectionReturn, consumePersonalConnectionClaim, retirePersonalConnectionAttempt, sessionOriginOf,
  keepReconnectedImport, type CapturedReturn, type PersonalConnectionStart,
} from "../../../utils/connectionReturn";
import { REPLACEMENT_WORDS, attemptWords, connectionRecoveryWords, systemName } from "./connectionWords.ts";
import "./RecordsPage.css";

type Outcome = ({ kind: "connected" } & CompletedConnection) | { kind: "refused"; message: string; settled?: true } | { kind: "unknown" };

const REFUSED = "This sign-in link has expired. Start again.";
const UNMATCHED = "We could not finish this connection in this tab. Start again from Connections.";
const EXPIRED = "This sign-in took too long and timed out. Start again from Connections.";
const OTHER_SIGN_IN = "Your sign-in ended after you started this connection. Start again from Connections.";
const OTHER_OWNER = "Someone else started this connection, or it is for another practice. It cannot finish here.";

/**
 * Whether a captured return may be finished by this session: only the one it started under, by the same person,
 * for the same practice, portal and client. A fresh sign-in, even by the same person, is never the old attempt.
 */
const refusalOf = (captured: CapturedReturn | undefined, epoch: string | null, owner: string, personal = false, statusOnly = false, returnPath?: string): string | undefined => {
  if (!captured) return undefined;
  const start = captured.start;
  if (!start) return UNMATCHED;
  if ((start.schema === 2) !== personal) return OTHER_OWNER;
  if (!statusOnly && (captured.expired || start.expiresAt <= Date.now())) return EXPIRED;
  const view = credentials().current();
  const tuple = view.state === "signed-in" ? view.session.tuple : undefined;
  const origin = sessionOriginOf(tuple?.accessToken);
  if (!epoch || start.epoch !== epoch || start.portal !== environment.sessionPortal || start.clientId !== tuple?.clientId
    || (start.sessionOrigin && origin && start.sessionOrigin !== origin)) return OTHER_SIGN_IN;
  if (start.schema === 2) {
    if (start.returnOrigin !== window.location.origin || start.returnPath !== returnPath || start.actor + '|' + (start.practice ?? '') !== owner || start.actor !== 'Patient/' + start.scope.patientId) return OTHER_OWNER;
    if (!origin || start.sessionOrigin !== origin || !tuple || tuple.expiresAt <= Date.now()) return OTHER_SIGN_IN;
  } else if (start.actor + "|" + start.practice !== owner) return OTHER_OWNER;
  if (statusOnly) return undefined;
  if (start.schema === 2 && captured.claimLost) return "We lost track of this step. Check the connection to see if it finished.";
  if (!captured.claim) return EXPIRED;
  return undefined;
};

/** Who the return screen is for: how it completes, and the words and way back that fit them. */
export interface ReturnAudience {
  personal?: boolean;
  personalPractice?: string;
  checkAttempt?: (attemptId: string, scope: RecordsCallScope) => Promise<PersonalAttempt>;
  complete: (claim: string, attemptId: string, scope: RecordsCallScope) => Promise<CompletedConnection>;
  title: string;
  /** The lost-answer sentence, naming where to check. */
  notKnown: string;
  /** What an arrival with no claim reads. */
  nothingHere: string;
  backTo: string;
  backLabel: string;
}

// The server can answer a completion with a connection that is not usable; only 'connected' is read as connected.
const NOT_IN_USE: Record<Exclude<RecordsConnection["status"], "connected">, string> = {
  "needs-reconnect": "Connect again before reading records.",
  pending: "The connection is not ready yet. Check Connections.",
  "adoption-failed": "We could not save the connection. Start again.",
  disconnected: "The connection was switched off.",
};

// A claim is spent the first time it is handed over, so it is handed over once per page load: a second mount (React's
// development double mount) reads the same answer instead of sending the claim again. The hand-over is one save
// operation of the viewer lifetime it started in: a viewer change (even back to the same ids) or leaving the screen
// retires it for good, so the claim is never sent after that and its answer, pending or shown, is never shown again.
let handedBack: { claim: string; owner: string; operation: SaveOperation; answer: Promise<Outcome | undefined>; leaving?: ReturnType<typeof setTimeout> } | undefined;

const handOver = (claim: string, owner: string, send: (operation: SaveOperation) => Promise<CompletedConnection>, isCurrent: () => boolean, personal: boolean) => {
  const operation = startSaveOperation(isCurrent);
  const answer = operation.step(() => send(operation), true)
    .then((result): Outcome => (result.connection.status === "connected"
      ? { ...result, kind: "connected" }
      : { kind: "refused", message: connectionRecoveryWords(result.connection) ?? NOT_IN_USE[result.connection.status] ?? REFUSED }))
    .catch((failure): Outcome | undefined => {
      if (isSaveRetired(failure)) return undefined;
      // The other system's refusal ends the attempt on the server, so it is a denial; any other answer stays recoverable.
      if (personal && failure instanceof HttpError) return (failure.body as { code?: unknown } | undefined)?.code === "vendor-refused"
        ? { kind: "refused", message: relayServerFailure(failure, REFUSED), settled: true } : { kind: "unknown" };
      if (failure instanceof HttpError) return { kind: "refused", message: relayServerFailure(failure, REFUSED) };
      console.error("Records connection could not be completed:", failure instanceof Error ? failure.name : typeof failure);
      return { kind: "unknown" };
    });
  handedBack = { claim, owner, operation, answer };
};

// The vendor's redirect reaches the server's callback, which sends the browser here with a one-time claim and nothing
// else. Arriving here is not a connection: only the server's answer to the claim says what happened.
const ConnectionReturnScreen = ({ audience }: { audience: ReturnAudience }) => {
  const navigate = useNavigate();
  const { currentUser, currentOrganization } = useAuthServiceContext();
  const { complete } = audience;
  const identityOwner = (currentUser?.fhir?.id ? (currentUser.fhir.resourceType ?? "Practitioner") + "/" + currentUser.fhir.id : "") + "|" + (audience.personal ? audience.personalPractice ?? "" : currentOrganization?.id ?? "");
  const owner = identityOwner + "|" + (authSessionId() ?? "") + "|" + environment.sessionPortal + "|" + window.location.origin + "|" + String(audience.personal ?? false);
  const ownerNow = useRef(owner); ownerNow.current = owner;
  const lives = useSaveScope(owner);
  const [attemptNote, setAttemptNote] = useState<string>();
  const [attemptSettled, setAttemptSettled] = useState(false);
  const [claimUnavailable, setClaimUnavailable] = useState(false);
  // Captured and taken out of the address before any guard ran (App); judged once, against the session now shown.
  const [captured] = useState(() => capturedConnectionReturn());
  const [refusal] = useState(() => refusalOf(captured, authSessionId(), identityOwner, audience.personal, false, audience.backTo + '/return'));
  const claim = refusal ? undefined : captured?.claim;
  const attemptId = captured?.attemptId;
  const [outcome, setOutcome] = useState<{ operation: SaveOperation; outcome: Outcome }>();
  const [, setViewerChanges] = useState(0);
  const returnToImport = (start: PersonalConnectionStart, connection: RecordsConnection, restartImport?: ImportRestart) => {
    if (!keepReconnectedImport(start, connection, restartImport)) return false;
    navigate(audience.backTo, { replace: true, state: { reconnectedImport: start.attemptId } });
    return true;
  };

  useEffect(() => {
    // Personal metadata remains for status recovery even when its capability cannot be spent.
    if (!claim || !attemptId) {
      if (captured && !audience.personal && captured.start?.schema !== 2) forgetConnectionReturn();
      return;
    }
    if (handedBack?.claim !== claim) {
      const organizationId = audience.personal ? "" : currentOrganization?.id;
      // Handed over once: forgotten before it is sent, so a reload or a later sign-in can never send it again.
      if (audience.personal && !consumePersonalConnectionClaim(attemptId, claim)) {
        setClaimUnavailable(true); setAttemptNote('Your browser blocked saving this step, so the connection did not finish. Check it before starting again.'); return;
      }
      if (!audience.personal) forgetConnectionReturn();
      handOver(claim, owner, (operation) =>
        complete(claim, attemptId, { admit: operation.admit, signal: operation.transport.signal, organizationId }), () => ownerNow.current === owner, Boolean(audience.personal));
    }
    const mine = handedBack!;
    // Mounted again at once (StrictMode): the same hand-over carries on.
    clearTimeout(mine.leaving);
    let live = true;
    void mine.answer.then((result) => {
      if (live && result && mine.operation.belongs()) {
        if (audience.personal && captured?.start?.schema === 2 && result.kind === 'connected'
          && result.connection.owner === captured.start.actor && result.connection.localPatient === captured.start.scope.patientId
          && result.connection.audience === 'patient' && typeof result.connection.connectionId === 'string' && result.connection.connectionId) {
          retirePersonalConnectionAttempt(captured.start); setAttemptSettled(true);
          if (returnToImport(captured.start, result.connection, result.restartImport)) return;
        }
        if (audience.personal && captured?.start?.schema === 2 && result.kind === 'refused' && result.settled) {
          retirePersonalConnectionAttempt(captured.start); setAttemptSettled(true);
        }
        setOutcome({ operation: mine.operation, outcome: result });
      }
    });
    return () => {
      live = false;
      // Leaving the screen retires the hand-over, unless the same screen mounts again in this same turn.
      mine.leaving = setTimeout(() => mine.operation.retire(), 0);
    };
    // The claim is read once, at the first render; a change of viewer retires the hand-over, below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [claim]);

  // Another viewer, or the same ids signed in again, ends the lifetime the claim was handed back in.
  useEffect(() => onViewerChange(() => {
    handedBack?.operation.retire();
    if (audience.personal && captured?.start?.schema === 2) retirePersonalConnectionAttempt(captured.start);
    setViewerChanges((n) => n + 1);
  }), []);
  useEffect(() => {
    if (handedBack && handedBack.owner !== owner) handedBack.operation.retire();
  }, [owner]);

  const mine = claim && handedBack?.claim === claim ? handedBack : undefined;
  const ours = Boolean(mine && mine.owner === owner && mine.operation.belongs());
  const elsewhere = Boolean(mine && !ours);
  const shown = ours && outcome && outcome.operation === mine?.operation ? outcome.outcome : undefined;

  const mayCheck = audience.personal && !attemptSettled && captured && !elsewhere && !refusalOf(captured, authSessionId(), identityOwner, true, true, audience.backTo + '/return');
  const checkAttempt = async () => {
    if (!mayCheck || !attemptId || !audience.checkAttempt) return;
    const life = lives.start();
    try {
      const answer = await life.step(() => audience.checkAttempt!(attemptId, { admit: life.admit, signal: life.transport.signal, organizationId: '' }));
      if (captured?.start?.schema === 2 && answer.connection && (answer.connection.owner !== captured.start.actor
          || answer.connection.localPatient !== captured.start.scope.patientId)) throw new Error('This connection belongs to someone else.');
      if (captured?.start?.schema === 2 && answer.attemptId === attemptId && ['connected', 'refused', 'expired', 'disconnected', 'needs-reconnect', 'adoption-failed'].includes(answer.status)) {
        retirePersonalConnectionAttempt(captured.start); setAttemptSettled(true);
        if (answer.status === 'connected' && answer.connection && returnToImport(captured.start, answer.connection, answer.restartImport)) return;
      }
      setAttemptNote(attemptWords(answer.status));
    } catch (error) { if (!isSaveRetired(error)) setAttemptNote(relayServerFailure(error, 'We could not check this connection yet. Check your connections.')); }
  };
  return (
    <div>
      <div className="records-head">
        <div className="min-w-0">
          <h1 className="ak-page-title">{audience.title}</h1>
        </div>
      </div>
      <div className="ak-page-body">
        {!captured && <p className="records-note">{audience.nothingHere}</p>}
        {refusal && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{refusal}</AlertDescription>
          </Alert>
        )}
        {elsewhere && <p className="records-note">You started this under another sign-in, so the result is not shown here.</p>}
        {claim && !claimUnavailable && !elsewhere && !shown && (
          <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Connecting…</p>
        )}
        {!elsewhere && shown?.kind === "connected" && (
          <p className="records-note">{shown.connection.renewing ? "Renewing access to " : "Connected to "}{systemName(shown.connection)}.</p>
        )}
        {!elsewhere && shown?.kind === "connected" && shown.replacement && (
          <p className="records-note" role="status">{REPLACEMENT_WORDS[shown.replacement]}</p>
        )}
        {!elsewhere && shown && shown.kind !== "connected" && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{shown.kind === "refused" ? shown.message : audience.notKnown}</AlertDescription>
          </Alert>
        )}
        {mayCheck && attemptId && audience.checkAttempt && <Button type="button" variant="outline" onClick={() => void checkAttempt()}>Check this connection</Button>}
        {attemptNote && <p role="status">{attemptNote}</p>}
        <p><Link to={audience.backTo}>{audience.backLabel}</Link></p>
      </div>
    </div>
  );
};

export default ConnectionReturnScreen;
