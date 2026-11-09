import { Button } from "../../../components/ui/button";
import "./PersonalImports.css";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { useAuthServiceContext } from '../../../services';
import { authSessionId } from '../../../services/authStorage';
import { environment } from '../../../environments/environment';
import { HttpError } from '../../../services/HttpService';
import { usePersonalRecordsService, personalOperationId, type PersonalImport, type PersonalEventEvidence, type PersonalConnection, type PersonalCandidates, type PersonalAcceptance, type PersonalAcceptanceRequest, type PersonalImportRequest, type PersonalIdentityStop, type PersonalImportStart, type PersonalAcceptAllRun } from '../../../services/PersonalRecordsService';
import { grantedTypes, type RetrievableType } from '../../../services/RecordsConnectionsService';
import { useSaveScope, isSaveRetired, isSaveTimedOut, type SaveOperation } from '../../../utils/saveOperation';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { noteWrite } from '../../../utils/writeThroughHold';
import type { RecordsCallScope } from '../../../services/RecordsService';

const callScope = (life: SaveOperation): RecordsCallScope => ({ admit: life.admit, signal: life.transport.signal, organizationId: '' });
const words = (value: unknown) => JSON.stringify(value, null, 2) ?? 'Unconfirmed';
const EventDelivery = ({ evidence }: { evidence?: PersonalEventEvidence }) => !evidence ? null : <div aria-label="Event audit delivery">
    {'events' in evidence ? <>
        {evidence.events.map((event, index) => <p key={event.step + index}>{event.step.replace(/-/g, ' ')}: {event.state === 'owed'
            ? 'awaiting handoff' : `handed off via ${event.transport ?? 'unconfirmed destination'}; storage unconfirmed`}</p>)}
        {evidence.more && <p>Additional event delivery states have not been returned.</p>}
    </> : <p>Event delivery status is unconfirmed.</p>}
</div>;
const HOLD_WORDS: Record<Extract<PersonalIdentityStop, { kind: 'hold' }>['code'], string> = {
    'identity-conflict': 'This read cannot go ahead: the person in the other system does not match your record here. Check this import operation before starting another.',
    'facts-missing': 'This read cannot go ahead: the other system did not return enough about the person to check that it is you. Check this import operation before starting another.',
    'reconnect-required': 'This read cannot go ahead until this system is connected again under Your connections. Check this import operation before starting another.',
};
// A refused read is the server's final answer for that operation: nothing was brought in, and another read may start.
const REFUSAL_WORDS: Record<string, string> = {
    'reconnect-required': 'This read was refused: this system needs connecting again under Your connections. No records were brought in.',
    'not-connected': 'This read was refused: this system needs connecting again under Your connections. No records were brought in.',
    'refresh-in-flight': 'This read was refused because access to this system is being renewed right now. No records were brought in. Try again shortly.',
    'not-granted': 'This read was refused: this connection was not given access to those kinds of records. No records were brought in.',
    'connection-disconnected': 'This read stopped because this system was disconnected while it ran. No records were brought in.',
    'read-interrupted': 'This read stopped before it finished. No records were brought in. You can start it again.',
};
const refusalWords = (code: string) => REFUSAL_WORDS[code] ?? 'This read was refused (' + code + '). No records were brought in.';
const readRefusal = (failure: unknown): string | undefined => {
    if (!(failure instanceof HttpError) || failure.status !== 409) return undefined;
    const body = failure.body as { status?: unknown; code?: unknown } | undefined;
    if (body?.status !== 'refused' || typeof body.code !== 'string') return undefined;
    return refusalWords(body.code);
};
const factsWords = (facts: { birthDate: string; names: string[] }) => (facts.names.join(', ') || 'No name returned') + ' · born ' + (facts.birthDate || 'not returned');
type IdentityCapture = { request: PersonalImportRequest; opening: SaveOperation; stop: PersonalIdentityStop };
/** The starts one press sends while the server says its read paused for time; past them the row offers to go on. */
const READ_ON_TURNS = 20;
// HealthLake can take a while to serve a chart version it just acknowledged, so an acceptance left proving is resumed on
// its own after each wait, every turn a whole server step under its own deadline, until it settles; past the listed waits
// it keeps trying at the last of them.
const ACCEPT_ALL_POLL_MS = 5_000;
const CHART_KINDS = ['AllergyIntolerance', 'Condition', 'MedicationStatement', 'MedicationRequest', 'Immunization', 'Observation', 'Procedure'];
const SETTLE_WAITS_MS = [2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 60_000, 60_000];
const unsettled = (stored: PersonalAcceptance) => stored.items.some(item => item.phase === 'write-claimed' || item.phase === 'admitted');
/** `connectionsChanged` is raised when a connection was switched on or off elsewhere on the page; each new value reads them again. */
const PersonalImports = ({ onConnectionChanged, connectionsChanged }: { onConnectionChanged?: () => void; connectionsChanged?: number }) => {
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const api = usePersonalRecordsService();
    const owner = [currentUser?.fhir?.resourceType, currentUser?.fhir?.id, currentOrganization?.id, authSessionId(), environment.sessionPortal, window.location.origin].join('|');
    const [imports, setImports] = useState<PersonalImport[]>([]);
    const [connections, setConnections] = useState<PersonalConnection[]>([]);
    const [historyCursor, setHistoryCursor] = useState<string>();
    const [connectionCursor, setConnectionCursor] = useState<string>();
    const [connectionId, setConnectionId] = useState('');
    const [types, setTypes] = useState<RetrievableType[]>([]);
    const [supersedes, setSupersedes] = useState<PersonalImport>();
    const [pendingImport, showPendingImport] = useState<string>();
    const pendingImportNow = useRef<string>();
    const setPendingImport = useCallback((update: SetStateAction<string | undefined>) => {
        const next = typeof update === 'function' ? update(pendingImportNow.current) : update;
        pendingImportNow.current = next; showPendingImport(next);
    }, []);
    const [pendingAcceptance, showPendingAcceptance] = useState<{ operationId: string; acceptanceId: string }>();
    const pendingAcceptanceNow = useRef<{ operationId: string; acceptanceId: string }>();
    const setPendingAcceptance = useCallback((update: SetStateAction<{ operationId: string; acceptanceId: string } | undefined>) => {
        const next = typeof update === 'function' ? update(pendingAcceptanceNow.current) : update;
        pendingAcceptanceNow.current = next; showPendingAcceptance(next);
    }, []);
    const [identity, showIdentity] = useState<IdentityCapture>();
    const identityNow = useRef<IdentityCapture>();
    const setIdentity = useCallback((next: IdentityCapture | undefined) => { identityNow.current = next; showIdentity(next); }, []);
    const [review, setReview] = useState<PersonalCandidates>();
    const reviewNow = useRef(review); reviewNow.current = review;
    const [decisions, setDecisions] = useState<Record<string, 'accept' | 'decline'>>({});
    const [reviewed, setReviewed] = useState(false);
    const [acceptAll, setAcceptAll] = useState<PersonalAcceptAllRun>();
    const [acceptAllTurn, setAcceptAllTurn] = useState(0);
    const [acceptances, setAcceptances] = useState<PersonalAcceptance[]>([]);
    const [acceptanceCursor, setAcceptanceCursor] = useState<string>();
    const [original, setOriginal] = useState<{ operationId: string; body: unknown }>();
    const [busy, setBusy] = useState<string>();
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    const serial = useRef(0);
    // One timer per unsettled acceptance, so proving one never stops another.
    const settling = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    const clear = useCallback(() => {
        serial.current += 1;
        setImports([]); setConnections([]); setHistoryCursor(undefined); setConnectionCursor(undefined);
        setConnectionId(''); setTypes([]); setSupersedes(undefined); setPendingImport(undefined); setPendingAcceptance(undefined); setIdentity(undefined);
        setReview(undefined); setDecisions({}); setReviewed(false); setAcceptAll(undefined); setAcceptances([]); setAcceptanceCursor(undefined);
        setOriginal(undefined); setBusy(undefined); setError(undefined); setNotice(undefined);
        settling.current.forEach(clearTimeout); settling.current.clear();
    }, [setPendingImport, setPendingAcceptance, setIdentity]);
    const lives = useSaveScope(owner, clear);
    useEffect(clear, [owner, clear]);
    useEffect(() => () => settling.current.forEach(clearTimeout), []);
    const perform = useCallback(async (label: string, work: (life: SaveOperation) => Promise<void>) => {
        const mine = ++serial.current;
        const life = lives.start();
        setBusy(label); setError(undefined);
        try { await work(life); }
        catch (failure) { if (!isSaveRetired(failure) && life.belongs() && mine === serial.current) setError(relayServerFailure(failure, 'This step is unconfirmed. Check its stored status before doing anything again.')); }
        finally { if (life.belongs() && mine === serial.current) setBusy(undefined); }
    }, [lives]);
    const install = (next: PersonalImport) => setImports(now => {
        const previous = now.find(row => row.operationId === next.operationId);
        if (previous && previous.rowVersion > next.rowVersion) return now;
        return [next, ...now.filter(row => row.operationId !== next.operationId)];
    });
    const history = useCallback((cursor?: string) => perform('Loading import history', async life => {
        const page = await life.step(() => api.imports(callScope(life), cursor));
        if (!Array.isArray(page.imports)) throw new Error('Import history is unavailable');
        setImports(now => {
            const byId = new Map((cursor ? now : []).map(row => [row.operationId, row]));
            for (const row of page.imports) {
                const previous = now.find(old => old.operationId === row.operationId);
                byId.set(row.operationId, previous && previous.rowVersion > row.rowVersion ? previous : row);
            }
            return [...byId.values()];
        });
        setHistoryCursor(page.cursor);
    }), [api, perform]);
    useEffect(() => {
        void history();
        const life = lives.start();
        void life.step(() => api.connections(callScope(life))).then(page => {
            if (life.belongs()) { setConnections(page.connections); setConnectionCursor(page.cursor); }
        }).catch(failure => { if (!isSaveRetired(failure) && life.belongs()) setError('Connections for import could not be loaded.'); });
        return () => life.retire();
    }, [api, history, lives, owner, connectionsChanged]);
    const inspectImport = (operationId: string) => perform('Checking import', async life => {
        const row = await life.step(() => api.importStatus(operationId, callScope(life))); install(row);
        if (['attached', 'saved', 'chart-pending', 'refused', 'superseded'].includes(row.state)) setPendingImport(now => now === operationId ? undefined : now);
        setNotice('Stored import status: ' + row.state + '. This check does not read the other system.');
    });
    const observeRead = async (life: SaveOperation, operationId: string) => {
        const row = await life.step(() => api.importStatus(operationId, callScope(life))); install(row);
        const ownsPending = pendingImportNow.current === operationId;
        if (['attached', 'saved', 'chart-pending', 'refused', 'superseded'].includes(row.state)) setPendingImport(now => now === operationId ? undefined : now);
        if (ownsPending) setSupersedes(undefined);
        setNotice('Read outcome observed. Retaining an original does not confirm chart entries or evidence delivery.');
    };
    const holdIdentity = (capture: IdentityCapture) => {
        if (!capture.opening.belongs() || pendingImportNow.current !== capture.request.operationId) return;
        setIdentity(capture);
    };
    // A read out of time pauses on the server with what it read; the same start, sent again, reads on from there.
    // Each turn is a whole server read, so each gets its own deadline, and the status read after them a fresh one.
    const readOn = async (opening: SaveOperation, request: PersonalImportRequest, first: PersonalImportStart): Promise<{ answer: PersonalImportStart; life: SaveOperation }> => {
        let answer = first;
        for (let turn = 0; answer.kind === 'started' && answer.continue && turn < READ_ON_TURNS && opening.belongs(); turn += 1) {
            setBusy('Still reading selected records');
            const reader = lives.start();
            answer = await reader.step(() => api.startImport(request, callScope(reader)), true);
        }
        return { answer, life: lives.start() };
    };
    const send = (request: PersonalImportRequest) => {
        const { operationId } = request;
        setPendingImport(operationId); setIdentity(undefined);
        void perform('Reading selected records', async life => {
            let answer: PersonalImportStart, last: SaveOperation;
            try { ({ answer, life: last } = await readOn(life, request, await life.step(() => api.startImport(request, callScope(life)), true))); }
            catch (failure) {
                const refusal = readRefusal(failure);
                if (!refusal || !life.belongs()) throw failure;
                // A refused read may mean its connection moved on, so Your connections is shown as it now is.
                setPendingImport(now => now === operationId ? undefined : now); setError(refusal); onConnectionChanged?.(); return;
            }
            if (answer.kind !== 'started') return holdIdentity({ request, opening: life, stop: answer });
            await observeRead(last, operationId);
        });
    };
    const start = () => {
        if (!connectionId || !types.length || pendingImport) return;
        send({ operationId: personalOperationId(), connectionId, types: [...types],
            ...(supersedes ? { supersedes: { operationId: supersedes.operationId, expectedVersion: supersedes.rowVersion } } : {}) });
    };
    const continueRead = (row: PersonalImport) => {
        if (pendingImport && pendingImport !== row.operationId) return;
        send({ operationId: row.operationId, connectionId: row.connectionId, types: [...row.types], ...(row.supersedes ? { supersedes: row.supersedes } : {}) });
    };
    const confirmIdentity = () => {
        const capture = identityNow.current;
        if (!capture || capture.stop.kind !== 'review' || !capture.opening.belongs() || pendingImportNow.current !== capture.request.operationId) return;
        const { review: shown, code } = capture.stop;
        const link = { evidenceDigest: shown.evidenceDigest, confirm: code === 'link-required' ? 'self' : 'self-name-reviewed' } as const;
        void perform('Confirming these records are yours', async life => {
            const { answer, life: last } = await readOn(life, capture.request, await life.step(() => api.startImport({ ...capture.request, link }, callScope(life)), true));
            if (identityNow.current !== capture || !capture.opening.belongs()) return;
            if (answer.kind !== 'started') {
                if (answer.requestDigest !== capture.stop.requestDigest) throw new Error('The identity answer no longer matches this read');
                return holdIdentity({ ...capture, stop: answer });
            }
            setIdentity(undefined);
            await observeRead(last, capture.request.operationId);
        });
    };
    // No run stored for this import reads as none; any other failure fails the load.
    const storedRun = (operationId: string, life: SaveOperation) => api.acceptAllStatus(operationId, callScope(life))
        .catch(failure => { if (failure instanceof HttpError && failure.status === 404) return undefined; throw failure; });
    const loadReview = (operationId: string, cursor?: string) => perform('Loading chart review', async life => {
        const [page, previous, run] = await life.step(() => Promise.all([api.candidates(operationId, callScope(life), cursor), api.acceptances(operationId, callScope(life)),
            storedRun(operationId, life)]));
        setReview(page); setDecisions({}); setReviewed(false); setOriginal(undefined);
        setAcceptances(previous.acceptances); setAcceptanceCursor(previous.cursor); showRun(run);
    });
    // The server wrote each proved item into the chart, so every list of its kind reads again rather than show its cache.
    const showAcceptance = (stored: PersonalAcceptance) => {
        for (const kind of new Set(stored.items.filter(item => item.phase === 'proved').map(item => item.kind))) noteWrite(kind);
        setAcceptances(now => [stored, ...now.filter(row => row.acceptanceId !== stored.acceptanceId)]);
    };
    const choose = (key: string, decision: string) => setDecisions(now => {
        const { [key]: _previous, ...rest } = now;
        return decision === 'accept' || decision === 'decline' ? { ...rest, [key]: decision } : rest;
    });
    const settlePendingAcceptance = (stored: PersonalAcceptance) => {
        const pending = pendingAcceptanceNow.current;
        if (!pending || pending.operationId !== stored.operationId || pending.acceptanceId !== stored.acceptanceId
            || unsettled(stored)) return false;
        setPendingAcceptance(now => now?.operationId === stored.operationId && now.acceptanceId === stored.acceptanceId ? undefined : now);
        return true;
    };
    const settleOn = (stored: PersonalAcceptance, settled?: () => void, turn = 0) => {
        clearTimeout(settling.current.get(stored.acceptanceId)); settling.current.delete(stored.acceptanceId);
        if (!unsettled(stored)) return;
        settling.current.set(stored.acceptanceId, setTimeout(() => {
            void perform('Proving chart entries', async life => {
                let next = stored;
                try {
                    // A refused or timed-out resume is not the outcome; the receipt read next, under its own deadline, is.
                    try { await life.step(() => api.resumeAcceptance(stored.operationId, stored.acceptanceId, stored.rowVersion, callScope(life)), true); }
                    catch (failure) { if (!(failure instanceof HttpError) && !isSaveTimedOut(failure)) throw failure; }
                    const reader = lives.start();
                    next = await reader.step(() => api.acceptanceStatus(stored.operationId, stored.acceptanceId, callScope(reader)));
                    showAcceptance(next);
                    if (settlePendingAcceptance(next)) settled?.();
                } catch (failure) { if (!isSaveTimedOut(failure)) throw failure; }
                // A turn that moved the receipt on starts the waits again, so a long decision keeps going while it advances.
                finally { if (life.belongs()) settleOn(next, settled, next.rowVersion > stored.rowVersion ? 0 : turn + 1); }
            });
        }, SETTLE_WAITS_MS[Math.min(turn, SETTLE_WAITS_MS.length - 1)]));
    };
    // Every unsettled decision shown goes on proving by itself, including one stored before this page was opened.
    useEffect(() => {
        for (const row of acceptances) if (unsettled(row) && !settling.current.has(row.acceptanceId)) settleOn(row);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [acceptances]);
    const accept = (chosen?: Record<string, 'accept' | 'decline'>) => {
        if (!review || (!reviewed && !chosen) || pendingAcceptance) return;
        const items = review.candidates.flatMap(item => {
            const decision = (chosen ?? decisions)[item.sourceIdentity + '#' + item.sourceEdition];
            return decision ? [{ sourceIdentity: item.sourceIdentity, sourceEdition: item.sourceEdition, proposalDigest: item.proposalDigest, decision,
                expectedLocalCopies: item.priorCopies.map(copy => ({ resource: copy.resource, version: copy.version })) }] : [];
        });
        if (!items.length) return;
        const acceptanceId = personalOperationId(), operationId = review.operationId;
        const body: PersonalAcceptanceRequest = { acceptanceId, expectedImportVersion: review.importVersion, originalVersionId: review.originalVersionId, originalSha256: review.originalSha256, items };
        setPendingAcceptance({ operationId, acceptanceId });
        void perform('Recording chart decisions', async life => {
            // An accept that ran out of time may still have stored its decisions; the receipt, read under its own deadline, says.
            let unknown: unknown;
            try { await life.step(() => api.accept(operationId, body, callScope(life)), true); }
            catch (failure) {
                if (failure instanceof HttpError && [400, 403, 404, 409].includes(failure.status)) setPendingAcceptance(now => now?.operationId === operationId && now.acceptanceId === acceptanceId ? undefined : now);
                if (!(failure instanceof HttpError && failure.status >= 500) && !isSaveTimedOut(failure)) throw failure;
                unknown = failure;
            }
            const reader = unknown ? lives.start() : life;
            const stored = await reader.step(() => api.acceptanceStatus(operationId, acceptanceId, callScope(reader))).catch(failure => { throw unknown ?? failure; });
            showAcceptance(stored);
            const settled = () => { if (reviewNow.current === review) { setDecisions({}); setReviewed(false); } };
            if (settlePendingAcceptance(stored)) settled();
            settleOn(stored, settled);
            setNotice('Stored decisions observed. Each item and its evidence handoff have their own outcome below.');
        });
    };
    // Accepting every page runs on the server and goes on without this page; the page only starts it, shows it and stops it.
    // Each newly accepted entry makes every chart list read again, as one proved here does. The row's version rises across
    // runs of one import, so an answer older than the run shown, such as a late read of a run since replaced, is dropped.
    const showRun = (run: PersonalAcceptAllRun | undefined) => setAcceptAll(now => {
        if (run && now?.operationId === run.operationId && run.rowVersion < now.rowVersion) return now;
        if (run && run.tally.accepted > (now?.runId === run.runId ? now.tally.accepted : 0)) for (const kind of CHART_KINDS) noteWrite(kind);
        return run;
    });
    const startAcceptAll = (shown: PersonalCandidates) => perform('Starting accept-all', async life => {
        showRun(await life.step(() => api.acceptAllStart(shown.operationId, { expectedImportVersion: shown.importVersion, originalVersionId: shown.originalVersionId,
            originalSha256: shown.originalSha256 }, callScope(life))));
    });
    const stopAcceptAll = (run: PersonalAcceptAllRun) => perform('Stopping accept-all', async life => {
        showRun(await life.step(() => api.acceptAllStop(run.operationId, callScope(life))));
    });
    useEffect(() => {
        if (acceptAll?.state !== 'running') return;
        const timer = setTimeout(() => {
            const reader = lives.start();
            void reader.step(() => api.acceptAllStatus(acceptAll.operationId, callScope(reader)))
                .then(next => { if (reviewNow.current?.operationId === next.operationId) showRun(next); })
                .catch(() => undefined).finally(() => setAcceptAllTurn(turn => turn + 1));
        }, ACCEPT_ALL_POLL_MS);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [acceptAll, acceptAllTurn]);
    const checkAcceptance = (operationId: string, acceptanceId: string) => perform('Checking chart decisions', async life => {
        const stored = await life.step(() => api.acceptanceStatus(operationId, acceptanceId, callScope(life)));
        showAcceptance(stored);
        settlePendingAcceptance(stored);
    });
    const readOriginal = (operationId: string) => perform('Reading retained original', async life => {
        const body = await life.step(() => api.original(operationId, callScope(life))); setOriginal({ operationId, body });
    });
    const selected = connections.find(row => row.connectionId === connectionId && row.status === 'connected');
    const offeredTypes = selected ? grantedTypes(selected.grantedScopes) : [];
    return <section aria-label="Personal record imports" className="ak-page-body personal-imports">
        <h2>Read your records from a connected system</h2>
        <p>Choose what to read, then review the retained original before adding chart entries. Importing medication requests records what the other system said; it does not prescribe, send an order, or settle diagnostic work.</p>
        {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{busy && <p role="status">{busy}…</p>}
        <label>Connection to read <select aria-label="Connection to read" disabled={Boolean(busy)} value={selected ? connectionId : ''} onChange={event => { setConnectionId(event.target.value); setTypes([]); setSupersedes(undefined); }}>
            <option value="">Choose a connection</option>{connections.filter(row => row.status === 'connected').map(row => <option key={row.connectionId} value={row.connectionId} disabled={row.status !== 'connected' || row.renewing || row.standing === 'unknown'}>{row.vendorDisplay} · {row.environmentLabel}</option>)}
        </select></label>
        {connectionCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Loading more connections', async life => {
            const page = await life.step(() => api.connections(callScope(life), connectionCursor));
            setConnections(now => [...now, ...page.connections.filter(row => !now.some(old => old.connectionId === row.connectionId))]); setConnectionCursor(page.cursor);
        })}>More connections for import</Button>}
        <fieldset disabled={Boolean(busy)}><legend>Record types to read</legend>{offeredTypes.map(type => <label key={type}>
            <input type="checkbox" aria-label={'Read ' + type} checked={types.includes(type)} onChange={event => setTypes(now => event.target.checked ? [...now, type] : now.filter(value => value !== type))} />{type}
        </label>)}</fieldset>
        {supersedes && <p role="status">This new read explicitly supersedes {supersedes.operationId} at version {supersedes.rowVersion}. Its original and history remain retained.</p>}
        <Button type="button" disabled={Boolean(busy) || !selected || !types.length || Boolean(pendingImport)} onClick={start}>Read selected records</Button>
        {identity?.stop.kind === 'review' && identity.request.operationId === pendingImport && <section aria-label="Identity check before reading">
            <h3>Confirm these records are yours</h3>
            <p>The other system names this person: {factsWords(identity.stop.review.source)}</p>
            <p>Your record here: {factsWords(identity.stop.review.local)}</p>
            {identity.stop.code === 'name-review' && <p>The names differ. Confirm only if both are you.</p>}
            <Button type="button" disabled={Boolean(busy)} onClick={confirmIdentity}>Yes, these records are mine</Button>
        </section>}
        {identity?.stop.kind === 'hold' && identity.request.operationId === pendingImport && <p role="alert">{HOLD_WORDS[identity.stop.code]}</p>}
        {pendingImport && <p>Import operation {pendingImport} is not yet settled here. <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(pendingImport)}>Check import operation</Button></p>}
        <h2>Import history</h2>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history()}>Refresh import history</Button>
        {imports.length === 0 && !busy && <p>No import history has been returned.</p>}
        <ul className="ak-card-list">{imports.map(row => <li className="ak-card personal-imports__row" key={row.operationId}>
            <p>{row.operationId} — {row.state}, version {row.rowVersion}</p><p><span>{row.actor}</span> · {row.at}</p>
            {row.state === 'refused' && row.refusal && <p>{refusalWords(row.refusal.code)}</p>}
            {row.state === 'reading' && row.paused && <p>This read paused after {row.paused.pages} pages and can go on from there. <Button type="button" variant="outline" disabled={Boolean(busy) || Boolean(pendingImport && pendingImport !== row.operationId)} onClick={() => continueRead(row)}>Continue reading</Button></p>}
            <p>Original: {row.original.status}{row.original.sha256 ? ' · SHA256 ' + row.original.sha256 : ''}</p>
            <p>Evidence handoff: {words(row.evidence)}. Handoff is not confirmation that evidence has been stored.</p>
            <EventDelivery evidence={row.eventEvidence} />
            {row.supersededBy && <p>Superseded by {row.supersededBy}; this history is retained.</p>}
            {row.summary && <details><summary>Read summary</summary><pre>{words(row.summary)}</pre></details>}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(row.operationId)}>Check stored import</Button>
            {row.original.status === 'attached' && <>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(row.operationId)}>View retained original</Button>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void loadReview(row.operationId)}>Review chart candidates</Button>
            </>}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Resuming local original proof', async life => {
                await life.step(() => api.resumeImport(row.operationId, row.rowVersion, callScope(life)), true);
                const next = await life.step(() => api.importStatus(row.operationId, callScope(life))); install(next);
                setNotice('Local proof checked. No vendor read was repeated.');
            })}>Resume local original proof only</Button>
            {!row.supersededBy && row.rowVersion > 0 && row.original.status === 'unconfirmed' && ['reading', 'read-unconfirmed', 'original-pending', 'original-unconfirmed'].includes(row.state) && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => { setSupersedes(row); setConnectionId(row.connectionId); setTypes([]); setPendingImport(now => now === row.operationId ? undefined : now); }}>Prepare an explicit superseding read</Button>}
        </li>)}</ul>
        {historyCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history(historyCursor)}>More import history</Button>}
        {original && <details open><summary>Retained original for {original.operationId}</summary><pre>{words(original.body)}</pre></details>}
        {review && <section aria-label="Chart candidate review"><h2>Review chart candidates</h2>
            <p>Original version {review.originalVersionId} · SHA256 {review.originalSha256} · import version {review.importVersion} · mapping {review.mapping}</p>
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(review.operationId)}>Read the reviewed original</Button>
            <ul className="ak-card-list">{review.candidates.map(item => <li className="ak-card personal-imports__row" key={item.sourceIdentity + '#' + item.sourceEdition}>
                <p>{item.kind}: {item.sourceIdentity} · edition {item.sourceEdition}</p><pre>{words(item.fields)}</pre>
                {item.unavailable && <p>Held: {item.unavailable}. The original remains available.</p>}
                <p>Existing local copies reviewed: {item.priorCopies.length ? item.priorCopies.map(copy => copy.resource + ' version ' + copy.version + (copy.sameEdition ? ' (same source edition)' : '')).join(', ') : 'none returned'}</p>
                <label>Decision <select aria-label={'Decision for ' + item.sourceIdentity} value={decisions[item.sourceIdentity + '#' + item.sourceEdition] ?? ''} disabled={Boolean(busy)} onChange={event => choose(item.sourceIdentity + '#' + item.sourceEdition, event.target.value)}>
                    <option value="">Leave undecided</option><option value="accept" disabled={Boolean(item.unavailable) || item.priorCopies.some(copy => copy.sameEdition)}>Accept into chart</option><option value="decline">Decline this item</option>
                </select></label>
            </li>)}</ul>
            <details><summary>Items not offered for chart entry</summary><pre>{words(review.skipped)}</pre></details>
            <label><input type="checkbox" checked={reviewed} disabled={Boolean(busy)} onChange={event => setReviewed(event.target.checked)} />I reviewed the retained original, its source status and authors, and all existing local copies shown.</label>
            <Button type="button" disabled={Boolean(busy) || !reviewed || !Object.keys(decisions).length || Boolean(pendingAcceptance)} onClick={() => accept()}>Record selected decisions</Button>
            {acceptAll?.state !== 'running' && <Button type="button" variant="outline" disabled={Boolean(busy) || !reviewed || Boolean(pendingAcceptance)} onClick={() => void startAcceptAll(review)}>Accept every offered record on all pages</Button>}
            {acceptAll?.state === 'running' && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void stopAcceptAll(acceptAll)}>Stop accepting the remaining pages</Button>}
            {acceptAll && acceptAll.operationId === review.operationId && <div role="status">
                <p>{acceptAll.state === 'running' ? 'Accepting every offered record on all pages on the server. It keeps going if you close this page or sign out.'
                    : acceptAll.state === 'done' ? 'Every offered record on every page now has a decision.'
                        : acceptAll.state === 'stopped' ? 'Accept-all stopped. The page decision in progress finishes; no later page is decided.'
                            : `Accept-all stopped before the last page: ${acceptAll.haltCode ?? 'unknown'}. Review the candidates, then start it again.`}</p>
                <p>{acceptAll.tally.pages} pages decided · {acceptAll.tally.accepted} accepted · {acceptAll.tally.alreadyImported} already in your chart · {acceptAll.tally.held} held for review · {acceptAll.tally.refused} refused · {acceptAll.tally.skipped} not offered</p>
            </div>}
            {review.cursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void loadReview(review.operationId, review.cursor)}>More chart candidates</Button>}
        </section>}
        {pendingAcceptance && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void checkAcceptance(pendingAcceptance.operationId, pendingAcceptance.acceptanceId)}>Check acceptance operation</Button>}
        {review && <section aria-label="Chart decision history"><h2>Chart decision history</h2><ul className="ak-card-list">{acceptances.map(row => <li className="ak-card personal-imports__row" key={row.acceptanceId}>
            <EventDelivery evidence={row.eventEvidence} />
            <p>{row.acceptanceId} · original actor {row.actor} · {row.at} · receipt version {row.rowVersion}</p>
            <ul className="ak-card-list">{row.items.map(item => <li className="ak-card personal-imports__row" key={item.sourceIdentity + '#' + item.sourceEdition}>{item.kind} {item.sourceIdentity} · {item.sourceEdition} · {item.decision}: {item.phase}
                {item.reason && <span> · {item.reason}</span>}{item.proof && <span> · Proved {item.proof.resource}/_history/{item.proof.versionId}</span>}
                {item.existing !== undefined && <pre>Existing source copy: {words(item.existing)}</pre>}{item.evidence !== undefined && <pre>Evidence handoff: {words(item.evidence)}; stored evidence is not confirmed here.</pre>}
            </li>)}</ul>
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void checkAcceptance(row.operationId, row.acceptanceId)}>Check stored chart decisions</Button>
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Resuming local chart proof', async life => {
                await life.step(() => api.resumeAcceptance(row.operationId, row.acceptanceId, row.rowVersion, callScope(life)), true);
                const next = await life.step(() => api.acceptanceStatus(row.operationId, row.acceptanceId, callScope(life)));
                showAcceptance(next);
                settlePendingAcceptance(next);
                setNotice('Local chart proof and evidence handoff checked. No clinical create was repeated.');
            })}>Resume local chart proof only</Button>
        </li>)}</ul>{acceptanceCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Loading decision history', async life => {
            const page = await life.step(() => api.acceptances(review.operationId, callScope(life), acceptanceCursor));
            setAcceptances(now => [...now, ...page.acceptances.filter(row => !now.some(old => old.acceptanceId === row.acceptanceId))]); setAcceptanceCursor(page.cursor);
        })}>More chart decision history</Button>}</section>}
    </section>;
};
export default PersonalImports;
