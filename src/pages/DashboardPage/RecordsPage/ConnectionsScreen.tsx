import { PortalLink } from '../../../components/PortalDeparture/PortalLink';
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Link2, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { EmptyState } from "../../../components/ui/empty-state.tsx";
import { useAuthServiceContext } from "../../../services";
import { authSessionId, credentials } from "../../../services/authStorage";
import { HttpError } from "../../../services/HttpService.tsx";
import type { RecordsCallScope } from "../../../services/RecordsService.tsx";
import { environment } from "../../../environments/environment";
import { CONNECTION_START_LIFETIME_MS, capturedConnectionReturn, rememberConnectionStart, sessionOriginOf, personalConnectionAttempts, retirePersonalConnectionAttempt, type PersonalConnectionBinding, type PersonalConnectionStart } from "../../../utils/connectionReturn";
import { PersonalConnectionUnconfirmed, personalOperationId, type PersonalAttempt, type PersonalConnection } from "../../../services/PersonalRecordsService";
import type { CatalogueOffer, CataloguePage, RecordsConnection, RecordsIssuer, RecordsIssuerOffer, SwitchedOff } from "../../../services/RecordsConnectionsService.tsx";
import { markPracticeLinkDecision, practiceLinkDecision, retirePracticeLinkDecision, type LinkFacts, type PracticeLinkAnswer, type PracticeLinkRequest, type PracticeLinkReview } from "../../../services/PatientConnectionsService.tsx";
import { formatDateTime } from "../../../utils/dateUtils";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { TIMED_OUT_MAY_HAVE_SAVED, isSaveRetired, isSaveTimedOut, useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import {
  REPLACED_IN_USE, REPLACES_EARLIER, REVOCATION_WORDS, SWITCH_OFF_UNCONFIRMED, TOKENS_DELETED, TOKENS_NOT_DELETED, canReconnect, connectionStateLabel, connectionRecoveryWords, readableTypes, replacedInUse,
  attemptWords, foundAs, issuerLine, offerKey, systemName, unusableGrantLine, withdrawalOwed,
} from "./connectionWords.ts";
import "./RecordsPage.css";

const NOT_STARTED = "We could not connect to that health system. Try again later.";
const CATALOGUE_CHANGED = "The list of health systems changed since it was shown. Choose your health system again.";
const codeOf = (failure: unknown) => failure instanceof HttpError ? (failure.body as { code?: unknown } | undefined)?.code : undefined;
const STALE_LINK = "Confirm it is you again. Connect again before reading records.";
const NOT_KEPT = "Your browser blocked saving this step, so nothing started. Allow site storage and try again.";
const LINKED = "This connection is confirmed as yours.";
const LINK_CHANGED = "These details changed since you looked. Review them again before confirming.";
const LINK_UNCONFIRMED = "We are not sure this was confirmed. Check again before you confirm.";
const LINK_NOT_KEPT = "Your browser blocked saving this step, so nothing was sent. Allow site storage and try again.";
const LINK_REFUSED = "We could not confirm this connection is yours.";
const LINK_HOLDS = {
  "reconnect-required": STALE_LINK,
  "identity-conflict": "The person at the other health system does not match your record here, so we cannot confirm it is you. Check that your name and date of birth match what that health system has. If they still do not match, contact that health system.",
  "facts-missing": "The other health system did not send enough to check it is you.",
} as const;
// Refusals that settle the decision: another one already holds the link, or its write lost to another.
const SETTLED_REFUSALS = ["already-linked", "link-conflict"];
const RECORDS_SYSTEM_WORDS = new Set(["epic", "mychart", "my chart", "athena", "athenahealth", "athenaone", "cerner", "oracle health"]);
const factsLine = (facts: LinkFacts) => (facts.names.join(", ") || "No name sent") + " · born " + (facts.birthDate || "not returned");

// The server answers a start from a page whose sign-in cannot come back here with its own portal entry instead.
const handoffOf = (failure: unknown): string | undefined => {
  if (!(failure instanceof HttpError) || failure.status !== 409) return undefined;
  const body = failure.body as { code?: unknown; entryUrl?: unknown } | undefined;
  return body?.code === "connection-start-origin-required" && typeof body.entryUrl === "string" && /^https:\/\//i.test(body.entryUrl)
    ? body.entryUrl : undefined;
};

/** Whose connections a screen shows, what they may do, and the words and calls that fit them. */
export interface ConnectionsAudience {
  /** The signed-in person as a connection names its owner, e.g. "Practitioner/p-1". */
  me: string | undefined;
  personal?: boolean;
  personalPractice?: string;
  earlierConnectionsOnly?: boolean;
  searchIssuers?: boolean;
  checkAttempt?: (attemptId: string, scope: RecordsCallScope) => Promise<PersonalAttempt>;
  cancelAttempt?: (attemptId: string, scope: RecordsCallScope) => Promise<PersonalAttempt>;
  connectionPage?: (scope: RecordsCallScope, cursor?: string) => Promise<{ connections: PersonalConnection[]; cursor?: string }>;
  /** Raised elsewhere on the page when a connection may have changed under it; each new value reloads the list. */
  changed?: number;
  /** Asked elsewhere on the page to show one connection: each new ask scrolls to its row and focuses its next step. */
  show?: { connectionId: string; action?: 'connect' | 'find' };
  /** Whether this person may use connections here at all; without it nothing is asked of the server. */
  mayWork: boolean;
  refusal: string;
  /** Whether they may switch off a connection someone else made (a practice administrator). */
  mayOffOthers: boolean;
  title: string;
  sub: string;
  aside?: ReactNode;
  noIssuers: string;
  issuersLabel: string;
  connectionsLabel: string;
  confirmOff: string;
  listConnections: (scope: RecordsCallScope) => Promise<RecordsConnection[]>;
  listIssuers: (scope: RecordsCallScope) => Promise<RecordsIssuerOffer>;
  /** The provider catalogue, searched a bounded page at a time; absent, only the listed issuers are offered. */
  searchCatalogue?: (term: string, scope: RecordsCallScope, cursor?: string) => Promise<CataloguePage>;
  /** Connect again names the connection it replaces; a catalogue provider names the edition it was offered from. */
  startConnection: (issuerId: string, scope: RecordsCallScope, replacesConnectionId?: string, preparedAttemptId?: string, editionId?: string) => Promise<{ authorizeUrl: string; attemptId?: string }>;
  /** The route the other system returns this audience to, kept with the start. */
  returnPath: string;
  disconnectConnection: (connectionId: string, scope: RecordsCallScope, operationId?: string) => Promise<SwitchedOff>;
  /** A patient's evidence and confirm step for their own connection at this practice; absent, none is offered. */
  confirmLink?: (link: PracticeLinkRequest, scope: RecordsCallScope) => Promise<PracticeLinkAnswer>;
}

// Connections to other systems' records. The server keeps every secret: this screen lists what it answers, asks it to
// start a connection and follows only the https address it answers, and switches one off only after asking. Each read
// and write belongs to the viewer and practice it started for.
const ConnectionsScreen = ({ audience }: { audience: ConnectionsAudience }) => {
  const { currentOrganization } = useAuthServiceContext();
  const { listConnections, listIssuers, startConnection, disconnectConnection, mayWork, me } = audience;
  const organizationId = audience.personal ? audience.personalPractice ?? "" : currentOrganization?.id;
  // Viewer, practice and sign-in: an answer started under another of these is never shown here.
  const owner = (me ?? "") + "|" + (organizationId ?? "") + "|" + (authSessionId() ?? "") + "|" + environment.sessionPortal + "|" + window.location.origin + "|" + String(audience.personal ?? false);
  // Retired with its viewer or sign-in: nothing it started is still shown as running.
  const lives = useSaveScope(owner, () => { setSwitching(undefined); setConfirming(undefined); showLink(undefined); pendingRows.current.clear(); });
  const lastRead = useRef<SaveOperation>();
  const run = useRef(0);
  const openings = useRef(0);
  const switches = useRef(0);
  const latestFor = useRef(new Map<string, number>());
  // Each row's mutations in order: moved on when a switch-off is admitted and when its result or failure is shown,
  // with the rows whose switch-off is still out. A list publishes a row only if neither happened since it began.
  const generations = useRef(new Map<string, number>());
  const pendingRows = useRef(new Set<string>());
  const advance = (connectionId: string) => generations.current.set(connectionId, (generations.current.get(connectionId) ?? 0) + 1);

  const [cursor, setCursor] = useState<string>();
  const [shownAttempts, setShownAttempts] = useState<PersonalConnectionStart[]>([]);
  const [attemptNotes, setAttemptNotes] = useState<Record<string, { text?: string; leavable?: boolean; checking?: boolean; settled?: boolean }>>({});
  const pendingAttempts = shownAttempts.filter(start => !attemptNotes[start.attemptId]?.settled);
  const attemptReads = useRef(new Map<string, SaveOperation>());
  const [connections, setConnections] = useState<RecordsConnection[]>([]);
  const [issuers, setIssuers] = useState<RecordsIssuer[]>([]);
  const [issuerSearch, setIssuerSearch] = useState("");
  const [findConnectionNote, setFindConnectionNote] = useState(false);
  const issuerSearchInput = useRef<HTMLInputElement>(null);
  const connectionsHeading = useRef<HTMLHeadingElement>(null);
  const [catalogue, setCatalogue] = useState<CatalogueOffer>();
  // One catalogue search and the pages it has shown; only the newest search may change it.
  type Found = { term: string; providers: CataloguePage["providers"]; cursor?: string; busy: boolean; note?: string };
  const [found, setFound] = useState<Found>();
  const [searchRun, setSearchRun] = useState(0);
  const searches = useRef(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [starting, setStarting] = useState<string>();
  const [startError, setStartError] = useState<string>();
  // The row whose Connect was pressed, so a failed start is said beside it rather than below the list.
  const [startedFrom, setStartedFrom] = useState<string>();
  const [handoff, setHandoff] = useState<string>();
  const [confirming, setConfirming] = useState<string>();
  // The one link being reviewed or sent, and only its own operation may change it.
  type LinkStep = { connectionId: string; op: number; review?: PracticeLinkReview; changed?: boolean; sending?: boolean; unknown?: boolean; note?: string; done?: boolean };
  const [linking, setLinking] = useState<LinkStep>();
  const linkNow = useRef<LinkStep>();
  const linkOps = useRef(0);
  const showLink = (step?: LinkStep) => { linkNow.current = step; setLinking(step); };
  // Each switch-off is its own operation: only it may end its spinner or leave its note, never an older one for the same row.
  const [switching, setSwitching] = useState<{ connectionId: string; op: number }>();
  // Notes are each row's own. One that says its result was not stored stays until a list says what was, or a later
  // stored result of its own row does; another row's operation never clears it.
  type SwitchNotes = Record<string, { text: string; recheck?: boolean }>;
  const [switchNotes, showSwitchNotes] = useState<SwitchNotes>({});
  // Kept in a ref too, so a list settling rows reads the notes as they are now, not as some render saw them.
  const notesNow = useRef<SwitchNotes>({});
  const setSwitchNotes = (update: SwitchNotes | ((now: SwitchNotes) => SwitchNotes)) => {
    notesNow.current = typeof update === "function" ? update(notesNow.current) : update;
    showSwitchNotes(notesNow.current);
  };
  const noteFor = (connectionId: string, note?: { text: string; recheck?: boolean }) => setSwitchNotes((now) => {
    const { [connectionId]: _old, ...rest } = now;
    return note ? { ...rest, [connectionId]: note } : rest;
  });

  const personalBinding = (): PersonalConnectionBinding | undefined => {
    const view = credentials().current(), epoch = authSessionId();
    const origin = view.state === 'signed-in' ? sessionOriginOf(view.session.tuple.accessToken) : undefined;
    if (!audience.personal || !mayWork || !me?.startsWith('Patient/') || !epoch || !origin || view.state !== 'signed-in' || view.session.tuple.expiresAt <= Date.now()) return undefined;
    return { scope: { kind: 'personal', patientId: me.slice('Patient/'.length) }, actor: me, epoch, sessionOrigin: origin,
      ...(organizationId ? { practice: organizationId } : {}),
      portal: environment.sessionPortal, clientId: view.session.tuple.clientId, returnOrigin: window.location.origin, returnPath: audience.returnPath };
  };
  const ownedAttempts = () => { const binding = personalBinding(); return binding ? personalConnectionAttempts(binding) : []; };
  useEffect(() => {
    setConnections([]); setIssuers([]); setIssuerSearch(""); setCatalogue(undefined); setFound(undefined); setStarting(undefined); setStartError(undefined); setHandoff(undefined);
    setFindConnectionNote(false);
    setConfirming(undefined); setSwitching(undefined); setSwitchNotes({}); showLink(undefined);
    generations.current.clear(); pendingRows.current.clear();
    const restored = ownedAttempts();
    setCursor(undefined); setShownAttempts(restored); setAttemptNotes({});
    attemptReads.current.clear();
    restored.filter(start => !start.issuer).forEach(start => void checkAttempt(start));
  }, [owner]);

  const reload = useCallback(async (pageCursor?: string) => {
    const mine = ++run.current;
    lastRead.current?.retire();
    if (!mayWork) { setLoading(false); return; }
    const life = lives.start();
    lastRead.current = life;
    const scope = { admit: life.admit, signal: life.transport.signal, organizationId };
    setLoading(true);
    setError(undefined);
    // Where each row stood as this read began: a row switched off since, or still being switched off, is not this read's.
    const seen = new Map(generations.current);
    const outAtStart = new Set(pendingRows.current);
    try {
      const [page, registered] = await life.step(() => Promise.all([
        audience.connectionPage ? audience.connectionPage(scope, pageCursor) : listConnections(scope).then(connections => ({ connections, cursor: undefined })), listIssuers(scope),
      ]));
      const listed = page.connections;
      if (run.current !== mine || !life.belongs()) return;
      const newer = (id: string) => outAtStart.has(id) || pendingRows.current.has(id) || (generations.current.get(id) ?? 0) !== (seen.get(id) ?? 0);
      const listedIds = new Set(listed.map((row) => row.connectionId));
      // A row left out proves nothing about a result still unconfirmed, nor about a newer one: those rows stay as shown.
      const keptIfLeftOut = (id: string) => newer(id) || Boolean(notesNow.current[id]?.recheck);
      // Rows this list installs, decided before it moves them on: each is newer than any answer still out for it.
      const settles = new Set(listed.map((row) => row.connectionId).filter((id) => !newer(id)));
      const installed = pageCursor ? new Set<string>() : settles;
      setCursor(page.cursor);
      setConnections((now) => pageCursor ? [...now, ...listed.filter(row => !now.some(shown => shown.connectionId === row.connectionId))] : [
        ...listed.map((row) => (installed.has(row.connectionId) ? row : now.find((shown) => shown.connectionId === row.connectionId) ?? row)),
        ...now.filter((shown) => !listedIds.has(shown.connectionId) && keptIfLeftOut(shown.connectionId)),
      ]);
      // What the list says is stored settles the rows it lists, unless they moved on after it began.
      setSwitchNotes((now) => Object.fromEntries(Object.entries(now).filter(([id, note]) => !(note.recheck && settles.has(id)))));
      installed.forEach(advance);
      setIssuers(registered);
      setCatalogue(registered.catalogue);
    } catch (failure) {
      if (run.current !== mine || isSaveRetired(failure)) return;
      console.error("Error loading records connections:", failure);
      setError(relayServerFailure(failure, "We could not load your connections. Try again."));
    } finally {
      if (life.belongs() && run.current === mine) setLoading(false);
    }
  }, [listConnections, listIssuers, lives, mayWork, organizationId, audience.connectionPage]);

  useEffect(() => {
    void reload();
    return () => { run.current += 1; };
  }, [reload, owner]);
  const rowsList = useRef<HTMLUListElement>(null);
  const shown = useRef<typeof audience.show>();
  const seenChange = useRef(audience.changed);
  useEffect(() => {
    if (audience.changed === seenChange.current) return;
    seenChange.current = audience.changed;
    void reload();
  }, [audience.changed, reload]);

  const connect = async (issuer: RecordsIssuer, replacing?: RecordsConnection) => {
    const retained = ownedAttempts().map(start => pendingAttempts.find(each => each.attemptId === start.attemptId) ?? start);
    if (audience.personal && retained.some(start => !start.issuer || start.issuer.issuerId === issuer.issuerId)) return;
    const life = lives.start();
    setFindConnectionNote(false);
    const from = replacing ? "row:" + replacing.connectionId : offerKey(issuer);
    setStarting(from);
    setStartedFrom(from);
    setStartError(undefined);
    setHandoff(undefined);
    // The session and opening this start belongs to, captured before the request; the return is held against it.
    const epoch = authSessionId();
    const view = credentials().current();
    let prepared: PersonalConnectionStart | undefined;
    try {
      if (audience.personal) {
        const binding = personalBinding();
        if (!binding) { setStarting(undefined); setStartError(NOT_KEPT); return; }
        prepared = { ...binding, schema: 2, attemptId: personalOperationId(), issuer: { ...issuer },
          opening: owner + '#' + String(++openings.current), expiresAt: Date.now() + CONNECTION_START_LIFETIME_MS,
          ...(replacing ? { replacesConnectionId: replacing.connectionId } : {}) };
        life.admit();
        if (!rememberConnectionStart(prepared)) { setStarting(undefined); setStartError(NOT_KEPT); return; }
        const held = prepared;
        setShownAttempts(now => [held, ...now.filter(start => start.issuer?.issuerId !== issuer.issuerId)]);
      }
      const scope = { admit: life.admit, signal: life.transport.signal, organizationId };
      const { authorizeUrl, attemptId } = await life.step(() => audience.personal
        ? startConnection(issuer.issuerId, scope, replacing?.connectionId, prepared!.attemptId, issuer.editionId)
        : startConnection(issuer.issuerId, scope, replacing?.connectionId, undefined, issuer.editionId), true);
      // Only an https address is followed; the server's answer is the vendor's sign-in page and nothing else.
      if (typeof authorizeUrl !== "string" || !/^https:\/\//i.test(authorizeUrl) || typeof attemptId !== "string" || !attemptId
        || !epoch || view.state !== "signed-in" || !me || (!audience.personal && !organizationId)) {
        setStarting(undefined);
        setStartError(NOT_STARTED);
        return;
      }
      life.admit();
      const kept = audience.personal ? attemptId === prepared!.attemptId && rememberConnectionStart(prepared!) : rememberConnectionStart({
        schema: 1, attemptId, epoch, sessionOrigin: sessionOriginOf(view.session.tuple.accessToken), actor: me, practice: organizationId!,
        portal: environment.sessionPortal, clientId: view.session.tuple.clientId, returnPath: audience.returnPath,
        opening: owner + "#" + String(++openings.current), expiresAt: Date.now() + CONNECTION_START_LIFETIME_MS,
      });
      // Without the start kept here, the return could never be matched to this sign-in, so the browser does not leave.
      if (!kept) {
        setStarting(undefined);
        setStartError(NOT_KEPT);
        return;
      }
      window.location.assign(authorizeUrl);
    } catch (failure) {
      if (isSaveRetired(failure)) return;
      setStarting(undefined);
      if (failure instanceof PersonalConnectionUnconfirmed) {
        if (prepared) setAttemptNotes(now => ({ ...now, [prepared!.attemptId]: { text: 'We could not check this sign-in. Check again before trying it again.' } }));
        return;
      }
      const release = (why?: string) => {
        if (prepared) releaseAttempt(prepared, why);
      };
      // The handler refuses an invalid return before reserving the attempt, so there is nothing to check.
      if (prepared && failure instanceof HttpError && failure.status === 409 && failure.awsErrorType === undefined
        && codeOf(failure) === "no-return-route") {
        release(relayServerFailure(failure, NOT_STARTED)); return;
      }
      // The server rejects an old catalogue offer before recording an attempt, so it is safe to refresh the choice.
      if (codeOf(failure) === "catalogue-changed") {
        release();
        setSearchRun(n => n + 1);
        if (replacing?.reconnectOffer) {
          setStartError("The health system’s sign-in details changed. Choose Connect again to try again.");
          void reload();
        } else {
          setStartError(CATALOGUE_CHANGED);
        }
        return;
      }
      // The health system could not be reached or used: the server recorded the attempt as refused.
      // Unreachable means this request got no answer, which may be on either side: name the system without blaming it.
      if (codeOf(failure) === "issuer-unreachable") {
        const why = "We couldn't reach " + (issuerLine(issuer.environmentLabel) ?? issuer.vendorDisplay) + " right now. Try again in a few minutes.";
        release(why); setStartError(prepared ? undefined : why); return;
      }
      if (codeOf(failure) === "issuer-unusable") {
        const why = relayServerFailure(failure, NOT_STARTED);
        release(why); setStartError(prepared ? undefined : why); return;
      }
      const entry = handoffOf(failure);
      if (entry) {
        setHandoff(entry);
        return;
      }
      setStartError(isSaveTimedOut(failure) ? NOT_STARTED : relayServerFailure(failure, NOT_STARTED));
    }
  };

  const switchOff = async (connection: RecordsConnection) => {
    const life = lives.start();
    const op = ++switches.current;
    latestFor.current.set(connection.connectionId, op);
    advance(connection.connectionId);
    pendingRows.current.add(connection.connectionId);
    setConfirming(undefined);
    setSwitching({ connectionId: connection.connectionId, op });
    // Its own earlier failure goes as it tries again; a result still unconfirmed stays until something settles it.
    setSwitchNotes((now) => (now[connection.connectionId]?.recheck ? now : Object.fromEntries(Object.entries(now).filter(([id]) => id !== connection.connectionId))));
    try {
      const { connection: off, unconfirmed } = await life.step(() =>
        disconnectConnection(connection.connectionId, { admit: life.admit, signal: life.transport.signal, organizationId }, (connection as PersonalConnection).disconnectOperationId), true);
      if (latestFor.current.get(connection.connectionId) !== op) return;
      advance(connection.connectionId);
      pendingRows.current.delete(connection.connectionId);
      setConnections((now) => now.map((row) => (row.connectionId === off.connectionId ? off : row)));
      noteFor(off.connectionId, unconfirmed ? { text: SWITCH_OFF_UNCONFIRMED, recheck: true } : undefined);
    } catch (failure) {
      if (isSaveRetired(failure) || latestFor.current.get(connection.connectionId) !== op) return;
      advance(connection.connectionId);
      pendingRows.current.delete(connection.connectionId);
      const text = isSaveTimedOut(failure) ? TIMED_OUT_MAY_HAVE_SAVED : relayServerFailure(failure, "We could not switch off this connection. Try again.");
      // A failure settles nothing: a result still unconfirmed from before keeps its Check again.
      setSwitchNotes((now) => ({ ...now, [connection.connectionId]: { text, ...(now[connection.connectionId]?.recheck ? { recheck: true } : {}) } }));
    } finally {
      if (life.belongs()) setSwitching((now) => (now?.op === op ? undefined : now));
    }
  };

  // The patient's own link of a completed connection: the review first, then their explicit confirmation of exactly
  // what was shown, both under one decision that is kept until the server settles it.
  const sendLink = async (connection: RecordsConnection, confirmation?: PracticeLinkReview) => {
    const confirmLink = audience.confirmLink;
    if (!confirmLink || connection.owner !== me) return;
    const { connectionId } = connection;
    const key = owner + "#" + connectionId;
    const decision = practiceLinkDecision(key);
    if (!decision) { showLink({ connectionId, op: ++linkOps.current, note: LINK_NOT_KEPT }); return; }
    const { operationId, uncertain: wasUncertain } = decision;
    // A confirmation may start a write, so it is recorded as uncertain before it is sent, or not sent at all.
    if (confirmation && !markPracticeLinkDecision(key, { operationId, uncertain: true })) {
      showLink({ connectionId, op: ++linkOps.current, note: LINK_NOT_KEPT });
      return;
    }
    const restore = () => { if (confirmation && !wasUncertain) markPracticeLinkDecision(key, { operationId, uncertain: false }); };
    const life = lives.start();
    const shown = linkNow.current?.connectionId === connectionId ? linkNow.current.review : undefined;
    const step: LinkStep = { connectionId, op: ++linkOps.current, sending: true, ...(confirmation ? { review: shown } : {}) };
    showLink(step);
    // The row as it stood when this was sent: a switch-off or list since then is newer than this answer.
    const rowAtSend = generations.current.get(connectionId) ?? 0;
    const sent: PracticeLinkRequest = { connectionId, operationId, ...(confirmation
      ? { evidenceDigest: confirmation.evidenceDigest, confirm: confirmation.outcome === "match" ? "self" : "self-name-reviewed" } : {}) };
    try {
      const answer = await life.step(() => confirmLink(sent, { admit: life.admit, signal: life.transport.signal, organizationId }), true);
      if (linkNow.current?.op !== step.op || !life.belongs()) return;
      // A review after a confirmation means what was shown no longer holds: it is shown afresh, never confirmed for them.
      if (answer.kind === "review") {
        restore();
        showLink({ connectionId, op: step.op, review: answer.review, changed: Boolean(confirmation) });
        return;
      }
      // A hold says only that this request could not link; an earlier write still uncertain keeps its decision.
      if (answer.kind === "hold") {
        if (wasUncertain) restore(); else retirePracticeLinkDecision(key, operationId);
        showLink({ connectionId, op: step.op, note: LINK_HOLDS[answer.code], unknown: wasUncertain });
        if (answer.code === "reconnect-required") void reload();
        return;
      }
      retirePracticeLinkDecision(key, operationId);
      const settled = answer.connection;
      const current = (generations.current.get(connectionId) ?? 0) === rowAtSend && !pendingRows.current.has(connectionId);
      if (current && settled && settled.owner === me) {
        advance(connectionId);
        setConnections((now) => now.map((row) => (row.connectionId === connectionId ? settled : row)));
      } else if (current) void reload();
      showLink({ connectionId, op: step.op, note: LINKED, done: true });
    } catch (failure) {
      if (isSaveRetired(failure) || linkNow.current?.op !== step.op) return;
      // Only the server's own typed refusal answers this request; a gateway's, or none, leaves any write uncertain.
      const served = failure instanceof HttpError && failure.status < 500 && failure.awsErrorType === undefined && !isSaveTimedOut(failure);
      const code = served ? (failure.body as { code?: unknown } | undefined)?.code : undefined;
      if (served && typeof code === "string" && SETTLED_REFUSALS.includes(code)) {
        retirePracticeLinkDecision(key, operationId);
        void reload();
        showLink({ connectionId, op: step.op, note: relayServerFailure(failure, LINK_REFUSED) });
        return;
      }
      if (failure instanceof HttpError && failure.status < 500 && !isSaveTimedOut(failure)) {
        restore();
        showLink({ connectionId, op: step.op, note: relayServerFailure(failure, LINK_REFUSED), unknown: wasUncertain });
        return;
      }
      showLink({ connectionId, op: step.op, note: LINK_UNCONFIRMED, unknown: true });
    }
  };

  const releaseAttempt = (start: PersonalConnectionStart, why?: string) => {
    retirePersonalConnectionAttempt(start);
    if (ownedAttempts().some(each => each.attemptId === start.attemptId)) {
      setAttemptNotes(now => ({ ...now, [start.attemptId]: { text: 'Your browser could not save this change. Allow site storage and check again.' } }));
      return;
    }
    setAttemptNotes(now => ({ ...now, [start.attemptId]: { ...now[start.attemptId], ...(why ? { text: why } : {}), settled: true, checking: false, leavable: false } }));
  };
  const observeAttempt = async (start: PersonalConnectionStart, cancel = false) => {
    const request = cancel ? audience.cancelAttempt : audience.checkAttempt;
    if (!request || (cancel && !audience.personal)) return;
    const held = ownedAttempts().find(each => each.attemptId === start.attemptId && each.opening === start.opening);
    if (!held) return;
    const attempt = start.attemptId;
    attemptReads.current.get(attempt)?.retire();
    const life = lives.start();
    attemptReads.current.set(attempt, life);
    setAttemptNotes(now => ({ ...now, [attempt]: { ...now[attempt], checking: true } }));
    try {
      const answer = await life.step(() => request(attempt, { admit: life.admit, signal: life.transport.signal, organizationId }), cancel);
      if (answer.attemptId !== attempt || (start.issuer && answer.issuer && start.issuer.issuerId !== answer.issuer.issuerId)
        || (answer.connection && (answer.connection.owner !== held.actor || answer.connection.localPatient !== held.scope.patientId
          || (start.issuer && answer.connection.issuerId !== start.issuer.issuerId)))) throw new Error('We could not check this sign-in. Try again.');
      setAttemptNotes(now => ({ ...now, [attempt]: { text: attemptWords(answer.status),
        leavable: ['awaiting-vendor', 'awaiting-completion'].includes(answer.status) } }));
      if (answer.issuer && !start.issuer) setShownAttempts(now => now.map(each => each.attemptId === attempt ? { ...each, issuer: answer.issuer } : each));
      if (['connected', 'refused', 'expired', 'disconnected', 'needs-reconnect', 'adoption-failed'].includes(answer.status)) {
        releaseAttempt(held); void reload();
      }
    } catch (error) {
      if (!isSaveRetired(error)) {
        const fallback = cancel ? 'We could not check whether this sign-in ended. Check this connection.' : 'We could not check this connection yet. Try again.';
        setAttemptNotes(now => ({ ...now, [attempt]: { text: error instanceof HttpError ? relayServerFailure(error, fallback) : fallback } }));
      }
    }
  };
  const checkAttempt = (start: PersonalConnectionStart) => observeAttempt(start);
  const restartAttempt = (start: PersonalConnectionStart) => {
    const attempt = start.attemptId;
    if (!attemptNotes[attempt]?.leavable || attemptNotes[attempt]?.checking) return;
    return observeAttempt(start, true);
  };
  const returned = capturedConnectionReturn()?.start;
  const returnHeld = returned?.schema === 2 && pendingAttempts.some(start => start.attemptId === returned.attemptId);
  const mayStartAny = mayWork && !audience.earlierConnectionsOnly && !starting && !returnHeld && !pendingAttempts.some(start => !start.issuer);
  const waitingFor = (issuerId: string) => pendingAttempts.filter(start => start.issuer?.issuerId === issuerId);
  const attemptControls = (start: PersonalConnectionStart) => {
    const note = attemptNotes[start.attemptId];
    return <div className="records-row__meta" key={start.attemptId}>
      <p role="status">{note?.text ?? (note?.settled ? 'This sign-in ended. You can connect again.' : 'This sign-in has not finished. Check its status.')}</p>
      {audience.checkAttempt && !note?.settled && <Button className="btn btn-blue-ghost" disabled={note?.checking} onClick={() => void checkAttempt(start)}>
        {note?.checking ? 'Checking…' : 'Check this connection'}
      </Button>}
      {audience.personal && audience.cancelAttempt && note?.leavable && <Button className="btn btn-blue-ghost" disabled={note.checking} onClick={() => void restartAttempt(start)}>Start again</Button>}
    </div>;
  };
  const search = audience.searchIssuers ? issuerSearch.trim().toLowerCase() : "";
  const shownIssuers = search ? issuers.filter(issuer =>
    [issuer.vendorDisplay, issuer.environmentLabel, issuer.issuerDisplay].some(label => label.toLowerCase().includes(search))) : issuers;
  const catalogueTerm = audience.searchCatalogue && audience.searchIssuers && catalogue === "available" ? issuerSearch.trim() : "";
  const searchPage = async (term: string, more?: Found) => {
    const mine = ++searches.current;
    const life = lives.start();
    setFound(more ? { ...more, busy: true, note: undefined } : { term, providers: [], busy: true });
    try {
      const page = await life.step(() => audience.searchCatalogue!(term, { admit: life.admit, signal: life.transport.signal, organizationId }, more?.cursor));
      if (searches.current !== mine || !life.belongs()) return;
      const before = more?.providers ?? [];
      setFound({ term, providers: [...before, ...page.providers.filter(p => !before.some(shown => offerKey(shown) === offerKey(p)))], cursor: page.cursor, busy: false });
    } catch (failure) {
      if (searches.current !== mine || isSaveRetired(failure)) return;
      const code = codeOf(failure);
      if (code === "catalogue-unavailable") { setCatalogue("unavailable"); setFound(undefined); return; }
      // A page from a replaced edition is never joined to the old ones; the search starts again.
      if (code === "catalogue-changed" && more) { void searchPage(term); return; }
      setFound({ term, providers: more?.providers ?? [], cursor: more?.cursor, busy: false, note: relayServerFailure(failure, "We could not search health systems. Try again.") });
    }
  };
  useEffect(() => {
    if (catalogueTerm.length < 2) { searches.current += 1; setFound(undefined); return; }
    const wait = window.setTimeout(() => void searchPage(catalogueTerm), 300);
    return () => window.clearTimeout(wait);
  }, [catalogueTerm, searchRun]);
  const offersCatalogue = Boolean(audience.searchCatalogue && audience.searchIssuers) && (catalogue === "available" || catalogue === "unavailable");
  // Only the person's own connection that works now counts, read as its own label reads it (so an expired one does not),
  // with no link check owed. A colleague's connection never counts.
  const usableByMe = (issuerId: string) => connections.some((connection) => connection.issuerId === issuerId && connection.owner === me
    && connectionStateLabel(connection) === "Connected" && (connection.identity?.action ?? "none") === "none");
  const current = found && found.term === catalogueTerm ? found : undefined;
  const reconnectOffer = (connection: RecordsConnection) => {
    if (connection.owner !== me || !canReconnect(connection, connections)) return undefined;
    const saved = connection.reconnectOffer;
    return (saved?.issuerId === connection.issuerId ? saved : undefined)
      ?? issuers.find(each => each.issuerId === connection.issuerId)
      ?? current?.providers.find(each => each.issuerId === connection.issuerId);
  };
  // Recheck the saved row before opening sign-in because the connection may have changed since the read was refused.
  useEffect(() => {
    const request = audience.show;
    if (!request || shown.current === request || loading) return;
    const connection = connections.find(each => each.connectionId === request.connectionId);
    const row = [...rowsList.current?.querySelectorAll<HTMLElement>("[data-connection]") ?? []]
      .find(each => each.dataset.connection === request.connectionId);
    if (!row && !request.action) return;
    const offer = request.action === 'connect' && connection && reconnectOffer(connection);
    const action = row?.querySelector<HTMLElement>('[aria-label^="Connect again to "], [aria-label^="Find "]');
    shown.current = request;
    if (offer && mayStartAny && !waitingFor(offer.issuerId).length) {
      void connect(offer, connection);
      return;
    }
    if (request.action === 'find' || (request.action === 'connect' && !offer)) {
      setFindConnectionNote(true);
      const searchInput = issuerSearchInput.current;
      if (searchInput && connection?.environmentLabel) setIssuerSearch(connection.environmentLabel.split(" / ")[0]);
      const destination = searchInput ?? connectionsHeading.current;
      destination?.scrollIntoView?.({ block: "center" });
      destination?.focus();
      return;
    }
    row?.scrollIntoView?.({ block: "center" });
    (action ?? row)?.focus();
  });
  const searching = catalogueTerm.length >= 2 && (!current || current.busy);
  const matched = [...shownIssuers, ...(current?.providers ?? []).filter(p => !shownIssuers.some(shown => offerKey(shown) === offerKey(p)))];
  // A sign-in that serves any practice follows the matches as a way in when none of its practices was found.
  const offered = [...matched, ...(search ? issuers.filter(issuer => issuer.anyPractice && !matched.some(shown => shown.issuerId === issuer.issuerId)) : [])];
  const errorRow = startError && startedFrom && (offered.some(issuer => offerKey(issuer) === startedFrom)
    || connections.some(connection => "row:" + connection.connectionId === startedFrom)) ? startedFrom : undefined;
  const startAlert = startError && (
    <Alert variant="destructive">
      <AlertCircle className="h-4 w-4" />
      <AlertDescription>{startError}</AlertDescription>
    </Alert>
  );

  if (audience.earlierConnectionsOnly && !loading && !error && !connections.length) return null;

  return (
    <div>
      <div className="records-head">
        <div className="min-w-0">
          <h1 ref={connectionsHeading} tabIndex={-1} className="ak-page-title">{audience.title}</h1>
          <p className="ak-page-title__sub">{audience.sub}</p>
        </div>
        {audience.aside}
      </div>

      <div className="ak-page-body">
        {!mayWork && <p className="records-note">{audience.refusal}</p>}
        {mayWork && findConnectionNote && <p className="records-note" role="status">
          {audience.searchIssuers && (issuers.length > 0 || offersCatalogue)
            ? 'Find your health system to connect again, or choose one that is already connected.'
            : 'Choose a connected health system to bring in records.'}
        </p>}

        {mayWork && error && !loading && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
            <Button className="btn btn-blue-ghost" onClick={() => void reload()}>Try again</Button>
          </Alert>
        )}

        {mayWork && loading && <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading connections</p>}

        {mayWork && !loading && !error && (
          <>
            {!audience.earlierConnectionsOnly && issuers.length === 0 && !offersCatalogue && <p className="records-note">{audience.noIssuers}</p>}
            {!audience.earlierConnectionsOnly && (issuers.length > 0 || offersCatalogue) && (
              <>
                {audience.searchIssuers && (
                  <div role="search" aria-label="Find a health system" className="records-form mb-3">
                    <label className="records-field" htmlFor="records-issuer-search">
                      Find your practice or health system
                      <Input ref={issuerSearchInput} id="records-issuer-search" type="search" value={issuerSearch} placeholder="Search by name"
                        onChange={event => setIssuerSearch(event.target.value)} />
                    </label>
                    {issuerSearch && <Button type="button" className="btn btn-blue-ghost justify-self-start" onClick={() => setIssuerSearch("")}>Clear search</Button>}
                  </div>
                )}
                {offersCatalogue && catalogue === "unavailable" && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                      The health system directory cannot be searched now. The health systems below are still available.
                      <Button type="button" className="btn btn-blue-ghost ml-2" onClick={() => void reload()}>Try again</Button>
                    </AlertDescription>
                  </Alert>
                )}
                {catalogue === "available" && offersCatalogue && issuerSearch.trim().length < 2 && <p className="records-note">Type at least two letters of a name to find more health systems.</p>}
                {/* Hospitals rarely carry their records system in their name, so typing "Epic" finds the wrong places. */}
                {offersCatalogue && RECORDS_SYSTEM_WORDS.has(search) && <p className="records-note" role="status">Type the name of your hospital, clinic or practice. Most do not have their records system in their name.</p>}
                {searching && <p className="records-loading" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Searching health systems</p>}
                {current?.note && <p className="records-note" role="alert">{current.note}</p>}
                {search && !searching && !current?.note && matched.length === 0 && !(offersCatalogue && catalogue === "unavailable") && <p className="records-note" role="status">We could not find that name. Try the name of the practice, hospital or health system, or the town it is in.</p>}
                {search && !searching && current && current.providers.length > 0 && current.providers.every(p => p.match?.suggested)
                  && <p className="records-note" role="status">We could not find that exact name. These are the closest matches.</p>}
                <ul className="records-list ak-card-list" aria-label={audience.issuersLabel}>
                  {offered.map((issuer, index) => { const found = foundAs(issuer); const already = usableByMe(issuer.issuerId); return (
                    <li key={offerKey(issuer)} className="records-row ak-card">
                      <span className="records-row__who">{found.title}</span>
                      {/* Connected already stays connectable: another account, or this one again, is still the person's call. */}
                      <Button className={already ? "btn btn-blue-ghost" : "btn btn-blue"} disabled={!mayStartAny || waitingFor(issuer.issuerId).length > 0}
                        aria-label={(already ? "Connect a different account to " : "Connect to ") + found.title}
                        onClick={() => void connect(issuer)}>
                        {starting === offerKey(issuer) ? "Opening sign-in…" : already ? "Connect a different account" : "Connect"}
                      </Button>
                      {already && <span className="records-row__meta">You are already connected. Your connection is listed below.</span>}
                      {found.lines.map(line => <span key={line} className="records-row__meta">{line}</span>)}
                      {issuerLine(issuer.issuerDisplay) && <span className="records-row__meta">{issuer.issuerDisplay}</span>}
                      {errorRow === offerKey(issuer) && startAlert}
                      {offered.findIndex(other => other.issuerId === issuer.issuerId) === index
                        && shownAttempts.filter(start => start.issuer?.issuerId === issuer.issuerId).map(attemptControls)}
                    </li>
                  ); })}
                </ul>
                {current?.cursor && <Button type="button" className="btn btn-blue-ghost" disabled={current.busy} onClick={() => void searchPage(current.term, current)}>Show more health systems</Button>}
              </>
            )}
            {!errorRow && startAlert}
            {shownAttempts.some(start => !offered.some(issuer => issuer.issuerId === start.issuer?.issuerId)) && (
              <ul className="records-list ak-card-list" aria-label="Health system sign-ins">
                {shownAttempts.filter(start => !offered.some(issuer => issuer.issuerId === start.issuer?.issuerId)).map(start => (
                  <li key={start.attemptId} className="records-row ak-card">
                    <span className="records-row__who">{start.issuer?.vendorDisplay
                      ? [start.issuer.vendorDisplay, start.issuer.environmentLabel].filter(Boolean).join(' · ')
                      : 'Earlier health system sign-in'}</span>
                    {start.issuer?.issuerDisplay && issuerLine(start.issuer.issuerDisplay) && <span className="records-row__meta">{start.issuer.issuerDisplay}</span>}
                    {attemptControls(start)}
                  </li>
                ))}
              </ul>
            )}
            {cursor && <Button className="btn btn-blue-ghost" onClick={() => void reload(cursor)}>More connections</Button>}
            {handoff && (
              <div className="records-note" role="status">
                <p>Connect other health systems from your practice&apos;s portal. Sign in there and press Connect.</p>
                <p><PortalLink className="btn btn-blue" href={handoff} audience="patient">Continue at your practice&apos;s portal</PortalLink></p>
              </div>
            )}

            {connections.length === 0 && (
              <EmptyState icon={Link2} title="No connections yet" />
            )}
            {connections.length > 0 && (
              <ul ref={rowsList} className="records-list ak-card-list" aria-label={audience.connectionsLabel}>
                {connections.map((connection) => {
                  const types = readableTypes(connection.grantedScopes);
                  const mayAct = connection.owner === me || audience.mayOffOthers;
                  const mayOff = connection.status !== "disconnected" && mayAct;
                  const mayFinish = withdrawalOwed(connection) && mayAct;
                  const note = switchNotes[connection.connectionId];
                  const busy = switching?.connectionId === connection.connectionId;
                  // Replaced by one in use: switching it off finishes that, and it is not connected again.
                  const replaced = replacedInUse(connection, connections);
                  const staleLink = connection.status === "connected" && connection.identity?.action === "reconnect";
                  const recovery = replaced ? REPLACED_IN_USE : staleLink ? STALE_LINK : connectionRecoveryWords(connection);
                  // Connect again is the owner's, through the registration the row was made with while it is still offered.
                  const mayAgain = connection.owner === me && canReconnect(connection, connections);
                  const again = reconnectOffer(connection);
                  const findAgain = mayAgain && !again && offersCatalogue && catalogue === "available" && /^epic-[0-9a-f]{24}$/.test(connection.issuerId ?? "");
                  const mayLink = Boolean(audience.confirmLink) && connection.status === "connected" && connection.identity?.action === "confirm" && connection.owner === me;
                  const link = linking?.connectionId === connection.connectionId ? linking : undefined;
                  return (
                    <li key={connection.connectionId} className="records-row ak-card" data-connection={connection.connectionId} tabIndex={-1}>
                      <span className="records-row__who">{systemName(connection)}</span>
                      <span className="records-row__state">{replaced ? "Replaced, still on" : connectionStateLabel(connection)}</span>
                      {recovery && <span className="records-row__meta" role="status">{recovery}</span>}
                      {connection.replaces && <span className="records-row__meta">{REPLACES_EARLIER}</span>}
                      {issuerLine(connection.issuerDisplay) && <span className="records-row__meta">{connection.issuerDisplay}</span>}
                      {types.length > 0 && <span className="records-row__meta">{(connection.status === "connected" && !connection.renewing && !connection.standing ? "Can read: " : "Shared: ") + types.join(", ")}</span>}
                      {unusableGrantLine(connection.grantedScopes) && <span className="records-row__meta">{unusableGrantLine(connection.grantedScopes)}</span>}
                      <span className="records-row__meta">
                        {(connection.owner === me ? "Connected by you" : "Connected by someone else at this practice")
                          + " - " + formatDateTime(connection.connectedAt)}
                        {connection.disconnectedAt ? " - Switched off " + formatDateTime(connection.disconnectedAt) : ""}
                      </span>
                      {connection.status === "disconnected" && connection.revocation && (
                        <span className="records-row__meta">{REVOCATION_WORDS[connection.revocation]}</span>
                      )}
                      {connection.cleanup === "tokens-not-deleted" && <span className="records-row__meta">{TOKENS_NOT_DELETED}</span>}
                      {connection.status === "disconnected" && connection.cleanup === "tokens-deleted" && <span className="records-row__meta">{TOKENS_DELETED}</span>}
                      {note && <span className="records-row__meta" role="alert">{note.text}</span>}
                      {note?.recheck && (
                        <span className="records-row__meta">
                          <Button className="btn btn-blue-ghost" disabled={loading} onClick={() => void reload()}>Check again</Button>
                        </span>
                      )}
                      {!audience.earlierConnectionsOnly && again && (
                        <span className="records-row__meta">
                          <Button className="btn btn-blue" disabled={!mayStartAny || waitingFor(again.issuerId).length > 0} aria-label={"Connect again to " + systemName(connection)}
                            onClick={() => void connect(again, connection)}>
                            {starting === "row:" + connection.connectionId ? "Opening sign-in…" : "Connect again"}
                          </Button>
                        </span>
                      )}
                      {errorRow === "row:" + connection.connectionId && startAlert}
                      {!audience.earlierConnectionsOnly && findAgain && (
                        <span className="records-row__meta">
                          <Button type="button" className="btn btn-blue-ghost" aria-label={"Find " + systemName(connection) + " to connect again"}
                            onClick={() => setIssuerSearch(connection.environmentLabel.split(" / ")[0] ?? connection.environmentLabel)}>
                            Find this health system to connect again
                          </Button>
                        </span>
                      )}
                      {mayLink && !link?.review && (
                        <span className="records-row__meta">
                          <Button className="btn btn-blue" disabled={Boolean(link?.sending)} aria-label={"Confirm it is you at " + systemName(connection)}
                            onClick={() => void sendLink(connection)}>
                            {link?.sending ? "Checking…" : link?.unknown ? "Check again" : "Confirm it is you"}
                          </Button>
                        </span>
                      )}
                      {mayLink && link?.review && (
                        <section className="records-row__meta" aria-label="Confirm it is you">
                          {link.changed && <p role="status">{LINK_CHANGED}</p>}
                          <p>The other system names this person: {factsLine(link.review.source)}</p>
                          <p>Your record here: {factsLine(link.review.local)}</p>
                          {link.review.outcome === "name-review" && <p>The names differ. Confirm only if both are you.</p>}
                          <Button className="btn btn-blue" disabled={Boolean(link.sending)} onClick={() => void sendLink(connection, link.review)}>Yes, this is me</Button>{" "}
                          <Button className="btn btn-blue-ghost" disabled={Boolean(link.sending)} onClick={() => showLink(undefined)}>Not now</Button>
                        </section>
                      )}
                      {link?.note && <span className="records-row__meta" role={link.done ? "status" : "alert"}>{link.note}</span>}
                      {mayOff && confirming !== connection.connectionId && (
                        <span className="records-row__meta">
                          <Button className="btn btn-blue-ghost" disabled={busy}
                            onClick={() => setConfirming(connection.connectionId)}>
                            {busy ? "Switching off…" : "Switch off"}
                          </Button>
                        </span>
                      )}
                      {mayFinish && (
                        <span className="records-row__meta">
                          <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => void switchOff(connection)}>
                            {busy ? "Finishing…" : "Finish switching off"}
                          </Button>
                        </span>
                      )}
                      {mayOff && confirming === connection.connectionId && (
                        <span className="records-row__meta">
                          {audience.confirmOff}{" "}
                          <Button className="btn btn-blue" onClick={() => void switchOff(connection)}>Yes, switch it off</Button>{" "}
                          <Button className="btn btn-blue-ghost" onClick={() => setConfirming(undefined)}>Keep it</Button>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default ConnectionsScreen;
