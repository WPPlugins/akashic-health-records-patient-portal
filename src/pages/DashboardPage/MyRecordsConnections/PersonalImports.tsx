import { Button } from "../../../components/ui/button";
import "./PersonalImports.css";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { useAuthServiceContext } from '../../../services';
import { authSessionId } from '../../../services/authStorage';
import { environment } from '../../../environments/environment';
import { HttpError } from '../../../services/HttpService';
import { usePersonalRecordsService, personalOperationId, type PersonalImport, type PersonalConnection, type PersonalCandidates, type PersonalAcceptance, type PersonalAcceptanceRequest, type PersonalImportRequest, type PersonalIdentityStop, type PersonalImportStart, type PersonalAcceptAllRun } from '../../../services/PersonalRecordsService';
import { grantedTypes, type RetrievableType } from '../../../services/RecordsConnectionsService';
import { useSaveScope, isSaveRetired, isSaveTimedOut, type SaveOperation } from '../../../utils/saveOperation';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { formatDate, formatDateTime } from '../../../utils/dateUtils';
import { noteWrite } from '../../../utils/writeThroughHold';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import { isAllergyPlaceholder, isNotOnFileText } from '../../../utils/allergyPlaceholder';
import type { RecordsCallScope } from '../../../services/RecordsService';
import { DATE_NOT_GIVEN, isPlaceholderDate } from '../../../utils/placeholderDate';
import { useOpenPatientBirthDate } from '../../../services/PatientService';
import { groupConditionCandidates } from '../../../utils/conditionDisplayGroups';

const callScope = (life: SaveOperation): RecordsCallScope => ({ admit: life.admit, signal: life.transport.signal, organizationId: '' });
const words = (value: unknown) => JSON.stringify(value, null, 2) ?? 'Not confirmed yet';
const HOLD_WORDS: Record<Extract<PersonalIdentityStop, { kind: 'hold' }>['code'], string> = {
    'identity-conflict': 'Nothing was brought in: the date of birth at the other health system does not match your Akashic profile. Check the date of birth in your profile.',
    'facts-missing': 'Nothing was brought in: the other health system did not share a name and date of birth, so we could not check these records are yours. Ask that health system to complete your details there, then try again.',
    'reconnect-required': 'Nothing was brought in. Connect this health system again under Your connections, then try again.',
};
// A refused read is the server's final answer for that operation: nothing was brought in, and another read may start.
const REFUSAL_WORDS: Record<string, string> = {
    'reconnect-required': 'Nothing was brought in because access to this health system has ended. Connect again, then bring in your records.',
    'not-connected': 'Nothing was brought in because access to this health system has ended. Connect again, then bring in your records.',
    'refresh-in-flight': 'Nothing was brought in because access to this health system is being renewed right now. Try again in a few minutes.',
    'not-granted': 'Nothing was brought in: this health system did not give access to those kinds of records.',
    'connection-disconnected': 'Nothing was brought in because this health system was disconnected while we were reading.',
    'read-interrupted': 'Reading stopped before it finished, so nothing was brought in. You can start again.',
    unreadable: 'Nothing was brought in: the other health system did not answer in time. Choose Bring in these records to try again.',
};
const refusalWords = (code: string) => REFUSAL_WORDS[code] ?? 'Nothing was brought in.';
type ReadRefusal = { connectionId: string; words: string; reconnect: boolean };
const readRefusal = (failure: unknown, connectionId: string): ReadRefusal | undefined => {
    if (!(failure instanceof HttpError) || failure.status !== 409) return undefined;
    const body = failure.body as { status?: unknown; code?: unknown } | undefined;
    if (body?.status !== 'refused' || typeof body.code !== 'string') return undefined;
    return { connectionId, words: refusalWords(body.code), reconnect: body.code === 'reconnect-required' || body.code === 'not-connected' };
};
const factsWords = (facts: { birthDate: string; names: string[] }) => (facts.names.join(', ') || 'No name sent') + ' · born ' + (facts.birthDate || 'not sent');
type IdentityCapture = { request: PersonalImportRequest; opening: SaveOperation; stop: PersonalIdentityStop };
/** The starts one press sends while the server says its read paused for time; past them the row offers to go on. */
const READ_ON_TURNS = 20;
// HealthLake can take a while to serve a chart version it just acknowledged, so an acceptance left proving is resumed on
// its own after each wait, every turn a whole server step under its own deadline, until it settles; past the listed waits
// it keeps trying at the last of them.
const ACCEPT_ALL_POLL_MS = 5_000;
// Plain names for the record kinds a patient sees; an unknown kind shows as sent.
const TYPE_WORDS: Record<string, string> = { AllergyIntolerance: 'Allergies', Condition: 'Conditions', Immunization: 'Immunizations (vaccines)',
    MedicationRequest: 'Prescriptions', MedicationStatement: 'Medications you take', Observation: 'Readings & measurements', Procedure: 'Procedures' };
const typeWords = (kind: string) => TYPE_WORDS[kind] ?? kind;
// What an Add all run has done, outcome by outcome: only outcomes that happened, and reasons only where the server names them.
const tallyWords = (run: PersonalAcceptAllRun): string => {
    const { accepted, alreadyImported, held, refused, skipped, alreadyPresent, unavailable } = run.tally;
    const named = alreadyPresent !== undefined && unavailable !== undefined;
    const already = alreadyImported + (named ? alreadyPresent : 0);
    const failed = refused + (named ? unavailable : 0);
    return [
        // A run counts only what it did itself, so a second run after Stop starts again at zero; say so.
        accepted + ' added this time',
        ...(already ? [already + ' already in your chart'] : []),
        ...(held ? [held + ' on hold for review'] : []),
        ...(failed ? [failed + ' could not be added'] : []),
        ...(!named && skipped ? [skipped + ' not added this time'] : []),
        ...(run.excluded ? [run.excluded + ' cannot be added here'] : []),
    ].join(' \u00b7 ');
};
// Records a finished run did not add that a new run could still try: held, refused, or not checked.
const leftAfterRun = (run: PersonalAcceptAllRun) => run.tally.held + run.tally.refused
    + (run.tally.alreadyPresent !== undefined && run.tally.unavailable !== undefined ? run.tally.unavailable : run.tally.skipped);
const agoWords = (at: string) => {
    const minutes = Math.floor((Date.now() - Date.parse(at)) / 60_000);
    if (Number.isNaN(minutes)) return undefined;
    return minutes < 1 ? 'less than a minute ago' : minutes === 1 ? 'a minute ago' : minutes < 60 ? minutes + ' minutes ago' : 'at ' + formatDateTime(at);
};
const decidedOf = (run: PersonalAcceptAllRun) => {
    const { accepted, alreadyImported, held, refused, skipped } = run.tally;
    return Math.min(accepted + alreadyImported + held + refused + skipped, run.total ?? Infinity);
};
const countWords = (count: number) => count.toLocaleString('en-US');
// How far a run has got, when the server says how many it decides in all, with a rough time left from its pace so far.
// A new run starts again from the first record, so the count shown never falls below the furthest an earlier run reached.
const progressWords = (run: PersonalAcceptAllRun, reached = 0): string | undefined => {
    if (!run.total || run.total <= 0) return undefined;
    const decided = decidedOf(run);
    const spent = Date.parse(run.updatedAt) - Date.parse(run.startedAt);
    const minutes = run.state === 'running' && decided > 0 && decided < run.total && spent > 0
        ? Math.ceil(((run.total - decided) * spent) / decided / 60_000) : undefined;
    const left = minutes === undefined ? '' : minutes <= 1 ? ' About a minute left.' : ' About ' + minutes + ' minutes left.';
    const furthest = Math.min(reached, run.total);
    return decided >= furthest
        ? countWords(decided) + ' of ' + countWords(run.total) + ' records decided.' + left
        : countWords(furthest) + ' of ' + countWords(run.total) + ' records decided. Checking the first ' + countWords(furthest) + ' again: '
            + countWords(decided) + ' done.' + left;
};
const STATE_WORDS: Record<string, string> = { reading: 'Reading your records.', 'read-unconfirmed': 'Reading may not have finished. Check this import.',
    'original-pending': 'Saving a copy of what was sent.', 'original-unconfirmed': 'The copy may not be saved yet. Check this import.',
    attached: 'Your records were downloaded. Review them and choose what to add to your chart.',
    saved: 'Your records were downloaded. Review them and choose what to add to your chart.',
    'chart-pending': 'Adding to your chart.', refused: 'Nothing was brought in.', superseded: 'Replaced by a newer import.',
    'intent-unconfirmed': 'Not started. Nothing was read from the other health system.' };
// The stages an import can rest in; past them, nothing is left for Finish if it stopped to finish.
const SETTLED_IMPORT_STATES = ['attached', 'saved', 'chart-pending', 'refused', 'superseded', 'intent-unconfirmed'];
// Nothing was read, so there is no copy to speak of.
const NOTHING_READ_STATES = ['refused', 'intent-unconfirmed'];
const stateWords = (state: string) => STATE_WORDS[state] ?? 'In progress.';
const PHASE_WORDS: Record<string, string> = { proved: 'Added to your chart', 'already-imported': 'Already in your chart', held: 'On hold for review',
    refused: 'Could not be added', admitted: 'Being added', 'write-claimed': 'Being added' };
const phaseWords = (phase: string) => PHASE_WORDS[phase] ?? 'In progress';
// Whether the other health system says it happened, in the words for that kind of record.
const ABSENT_WORDS: Record<string, string> = { Condition: 'ruled out', AllergyIntolerance: 'ruled out', MedicationStatement: 'not taken',
    MedicationRequest: 'do not take', Immunization: 'not given', Procedure: 'not done' };
const assertionWords = (kind: string, assertion: unknown) => assertion === 'absent' ? ABSENT_WORDS[kind] ?? 'did not happen'
    : assertion === 'uncertain' ? 'not confirmed' : '';
const NONE_ON_FILE = 'None on file at the other health system';
const fieldWords = (kind: string, fields: Record<string, unknown>, birthDate?: string) => {
    if (isNotOnFileText(fields.text)) return NONE_ON_FILE;
    const said = assertionWords(kind, fields.assertion);
    const parts = ['text', 'date', 'dosage', 'value', 'reaction'].map(key => {
        const value = fields[key];
        return key === 'date' && typeof value === 'string' && value ? whenWords(value, birthDate) : value;
    })
        .filter((value): value is string => typeof value === 'string' && value !== '');
    if (said && parts.length) parts[0] += ' (' + said + ')';
    return parts.join(' \u00b7 ') || 'No details sent';
};
// Two records can read the same; saying so keeps a patient from taking them for one record shown twice.
const twinNote = (all: readonly { kind: string; fields: Record<string, unknown> }[], item: { kind: string; fields: Record<string, unknown> }) => {
    const words = fieldWords(item.kind, item.fields);
    const twins = all.filter(other => other.kind === item.kind && fieldWords(other.kind, other.fields) === words).length;
    return twins > 1 ? ' (the other health system sent ' + twins + ' records that read the same)' : '';
};
const firstText = (...values: unknown[]) => values.find((value): value is string => typeof value === 'string' && value.trim() !== '');
const whenWords = (value: string, birthDate?: string) => isPlaceholderDate(value, birthDate) ? DATE_NOT_GIVEN : value.includes('T') ? formatDateTime(value) : formatDate(value);
const conceptText = (concept: unknown) => {
    const named = concept as { text?: unknown; coding?: unknown } | undefined;
    const coding = named?.coding;
    return firstText(named?.text, ...(Array.isArray(coding) ? coding.map(code => (code as { display?: unknown } | undefined)?.display) : []));
};
// The source's own status, read the same way the server reads it for review rows.
const sourceAssertion = (record: Record<string, unknown>): string => {
    const kind = record.resourceType;
    if (kind === 'Condition' || kind === 'AllergyIntolerance') {
        const coding = (record.verificationStatus as { coding?: unknown } | undefined)?.coding;
        const code = Array.isArray(coding) ? (coding[0] as { code?: unknown } | undefined)?.code : undefined;
        return code === 'refuted' ? 'absent' : code === 'unconfirmed' || code === 'provisional' || code === 'differential' ? 'uncertain' : 'present';
    }
    if (kind === 'MedicationStatement') return record.status === 'not-taken' ? 'absent' : 'present';
    if (kind === 'MedicationRequest') return record.doNotPerform === true ? 'absent' : 'present';
    if (kind === 'Immunization' || kind === 'Procedure') return record.status === 'not-done' ? 'absent' : 'present';
    return 'present';
};
// A prescription can name its drug through a Medication sent beside it or one it contains.
const medicationName = (record: Record<string, unknown>, sent: Map<string, Record<string, unknown>>) => {
    const ref = record.medicationReference as { reference?: unknown; display?: unknown } | undefined;
    const key = typeof ref?.reference === 'string' ? ref.reference : '';
    const contained = Array.isArray(record.contained)
        ? (record.contained as Record<string, unknown>[]).find(item => '#' + String(item?.id) === key) : undefined;
    return firstText(ref?.display) ?? conceptText((contained ?? sent.get(key))?.code);
};
// The kept copy as one line per record, in the words the other health system used.
const originalLines = (body: unknown): string[] => {
    const entries = (body as { entry?: unknown } | undefined)?.entry;
    if (!Array.isArray(entries)) return [];
    const medicines = new Map<string, Record<string, unknown>>();
    for (const entry of entries) {
        const found = entry as { fullUrl?: unknown; resource?: Record<string, unknown> } | undefined;
        if (found?.resource?.resourceType !== 'Medication') continue;
        if (typeof found.resource.id === 'string') medicines.set('Medication/' + found.resource.id, found.resource);
        if (typeof found.fullUrl === 'string') medicines.set(found.fullUrl, found.resource);
    }
    const lines = entries.flatMap(entry => {
        const record = (entry as { resource?: Record<string, unknown> } | undefined)?.resource;
        if (!record || typeof record.resourceType !== 'string' || record.resourceType === 'Patient' || record.resourceType === 'Medication') return [];
        const name = conceptText(record.code) ?? conceptText(record.medicationCodeableConcept) ?? medicationName(record, medicines) ?? conceptText(record.vaccineCode)
            ?? conceptText(record.substance) ?? 'No name sent';
        const placeholder = isNotOnFileText(name) || (record.resourceType === 'AllergyIntolerance' && isAllergyPlaceholder(record as { code?: { text?: unknown; coding?: unknown } }));
        const sent = firstText(record.effectiveDateTime, record.onsetDateTime, record.occurrenceDateTime, record.authoredOn,
            record.performedDateTime, record.recordedDate, record.issued, record.dateAsserted);
        const date = sent && whenWords(sent);
        const said = assertionWords(record.resourceType, sourceAssertion(record));
        return [(TYPE_WORDS[record.resourceType] ?? 'Other record') + ': ' + (placeholder ? 'None on file at the other health system' : name + (said ? ' (' + said + ')' : '')) + (date ? ' \u00b7 ' + date : '')];
    });
    return lines.map(line => {
        const twins = lines.filter(other => other === line).length;
        return twins > 1 ? line + ' (the other health system sent ' + twins + ' records that read the same)' : line;
    });
};
const countOf = (counts: unknown) => counts && typeof counts === 'object'
    ? Object.values(counts as Record<string, unknown>).reduce<number>((sum, n) => sum + (typeof n === 'number' ? n : 0), 0) : 0;
// The server names why it left a record out; only a record its source marked as made in error gets that reason.
const leftOutWords = (skipped: unknown) => {
    const counts = skipped && typeof skipped === 'object' ? skipped as Record<string, unknown> : {};
    const inError = countOf(Object.fromEntries(Object.entries(counts).filter(([reason]) => reason.endsWith(' entered in error'))));
    const other = countOf(counts) - inError;
    return [
        ...(inError ? [inError === 1 ? '1 record was not added because your health system marked it as entered in error.'
            : inError + ' records were not added because your health system marked them as entered in error.'] : []),
        ...(other ? [other === 1 ? '1 other record from your health system cannot be added here.'
            : other + ' other records from your health system cannot be added here.'] : []),
    ];
};
// What a read brought, by kind; kinds that cannot be imported are counted together.
const readWords = (summary: Record<string, unknown>) => {
    const counts = summary.counts && typeof summary.counts === 'object' ? summary.counts as Record<string, unknown> : {};
    const known = Object.entries(counts).filter(([kind, n]) => TYPE_WORDS[kind] && typeof n === 'number').map(([kind, n]) => typeWords(kind) + ': ' + String(n));
    const other = countOf(Object.fromEntries(Object.entries(counts).filter(([kind]) => !TYPE_WORDS[kind] && kind !== 'Patient')));
    return other ? [...known, 'Other records: ' + other] : known;
};
const CHART_KINDS = ['AllergyIntolerance', 'Condition', 'MedicationStatement', 'MedicationRequest', 'Immunization', 'Observation', 'Procedure'];
const SETTLE_WAITS_MS = [2_000, 4_000, 8_000, 15_000, 30_000, 30_000, 60_000, 60_000];
const unsettled = (stored: PersonalAcceptance) => stored.items.some(item => item.phase === 'write-claimed' || item.phase === 'admitted');
/** `connectionsChanged` is raised when a connection was switched on or off elsewhere on the page; each new value reads them again.
 * `onReconnect` takes the patient to that connection's own Connect again. */
const PersonalImports = ({ onConnectionChanged, connectionsChanged, onReconnect }: {
    onConnectionChanged?: () => void; connectionsChanged?: number; onReconnect?: (connectionId: string) => void;
}) => {
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const api = usePersonalRecordsService();
    const birthDate = useOpenPatientBirthDate();
    const owner = [currentUser?.fhir?.resourceType, currentUser?.fhir?.id, currentOrganization?.id, authSessionId(), environment.sessionPortal, window.location.origin].join('|');
    const [imports, setImports] = useState<PersonalImport[]>([]);
    const [historyRead, setHistoryRead] = useState(false);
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
    // A review page that just opened takes focus, so the person lands on it rather than on the history below.
    const reviewHeading = useRef<HTMLHeadingElement>(null), reviewOpened = useRef(false);
    useEffect(() => {
        if (!review || !reviewOpened.current) return;
        reviewOpened.current = false;
        reviewHeading.current?.focus({ preventScroll: true });
        reviewHeading.current?.scrollIntoView?.({ block: 'start' });
    }, [review]);
    const reached = useRef(new Map<string, number>());
    const [decisions, setDecisions] = useState<Record<string, 'accept' | 'decline'>>({});
    const [reviewed, setReviewed] = useState(false);
    const [acceptAll, setAcceptAll] = useState<PersonalAcceptAllRun>();
    const [acceptAllTurn, setAcceptAllTurn] = useState(0);
    // The last Add all progress check failed: what is shown is the last confirmed progress, not current work.
    const [runCheckFailed, setRunCheckFailed] = useState(false);

    // Leaving a review page that holds unsaved choices waits for the person to save or discard them.
    const [leaving, setLeaving] = useState<(() => void) | undefined>(undefined);
    const leaveReview = (next: () => void) => {
        if (Object.keys(decisions).length) setLeaving(() => next);
        else next();
    };
    // Every other way out (the menu, the assistant, a link, Back, closing the tab) asks the same question.
    useLeaveGuard(Object.keys(decisions).length > 0, proceed => setLeaving(() => proceed));
    const leavingPrompt = useRef<HTMLDivElement>(null);
    useEffect(() => { if (leaving) leavingPrompt.current?.scrollIntoView?.({ block: 'center' }); }, [leaving]);
    const [acceptances, setAcceptances] = useState<PersonalAcceptance[]>([]);
    const [acceptanceCursor, setAcceptanceCursor] = useState<string>();
    const [original, setOriginal] = useState<{ operationId: string; body: unknown }>();
    const [busy, setBusy] = useState<string>();
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    // Apart from `error`, so loads that start after the refusal do not clear it before the patient has read it.
    const [refused, setRefused] = useState<ReadRefusal>();
    const [connectionsRead, setConnectionsRead] = useState(0);
    const serial = useRef(0);
    // One timer per unsettled acceptance, so proving one never stops another.
    const settling = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    // Imports whose run stopped for a reconnect: their decisions cannot move until a new connection, so they are not retried.
    const parked = useRef(new Set<string>());
    const clear = useCallback(() => {
        serial.current += 1;
        setImports([]); setHistoryRead(false); setConnections([]); setHistoryCursor(undefined); setConnectionCursor(undefined);
        setConnectionId(''); setTypes([]); setSupersedes(undefined); setPendingImport(undefined); setPendingAcceptance(undefined); setIdentity(undefined);
        setReview(undefined); setDecisions({}); setReviewed(false); setAcceptAll(undefined); setAcceptances([]); setAcceptanceCursor(undefined);
        setOriginal(undefined); setBusy(undefined); setError(undefined); setNotice(undefined); setRefused(undefined);
        settling.current.forEach(clearTimeout); settling.current.clear(); parked.current.clear();
    }, [setPendingImport, setPendingAcceptance, setIdentity]);
    const lives = useSaveScope(owner, clear);
    useEffect(clear, [owner, clear]);
    useEffect(() => () => settling.current.forEach(clearTimeout), []);
    const perform = useCallback(async (label: string, work: (life: SaveOperation) => Promise<void>) => {
        const mine = ++serial.current;
        const life = lives.start();
        setBusy(label); setError(undefined);
        try { await work(life); }
        catch (failure) { if (!isSaveRetired(failure) && life.belongs() && mine === serial.current) setError(relayServerFailure(failure, 'We could not confirm this step finished. Check it before trying again.')); }
        finally { if (life.belongs() && mine === serial.current) setBusy(undefined); }
    }, [lives]);
    const install = (next: PersonalImport) => setImports(now => {
        const previous = now.find(row => row.operationId === next.operationId);
        if (previous && previous.rowVersion > next.rowVersion) return now;
        return [next, ...now.filter(row => row.operationId !== next.operationId)];
    });
    const history = useCallback((cursor?: string) => perform('Loading your past imports', async life => {
        const page = await life.step(() => api.imports(callScope(life), cursor));
        if (!Array.isArray(page.imports)) throw new Error('Your past imports could not be loaded');
        setImports(now => {
            const byId = new Map((cursor ? now : []).map(row => [row.operationId, row]));
            for (const row of page.imports) {
                const previous = now.find(old => old.operationId === row.operationId);
                byId.set(row.operationId, previous && previous.rowVersion > row.rowVersion ? previous : row);
            }
            return [...byId.values()];
        });
        setHistoryCursor(page.cursor); setHistoryRead(true);
    }), [api, perform]);
    useEffect(() => {
        void history();
        const life = lives.start();
        void life.step(() => api.connections(callScope(life))).then(page => {
            if (life.belongs()) { setConnections(page.connections); setConnectionCursor(page.cursor); }
        }).catch(failure => { if (!isSaveRetired(failure) && life.belongs()) setError('Your connected health systems could not be loaded.'); });
        return () => life.retire();
    }, [api, history, lives, owner, connectionsChanged, connectionsRead]);
    const inspectImport = (operationId: string) => perform('Checking this import', async life => {
        const row = await life.step(() => api.importStatus(operationId, callScope(life))); install(row);
        if (SETTLED_IMPORT_STATES.includes(row.state)) setPendingImport(now => now === operationId ? undefined : now);
        setNotice(stateWords(row.state));
    });
    const observeRead = async (life: SaveOperation, operationId: string) => {
        const row = await life.step(() => api.importStatus(operationId, callScope(life))); install(row);
        const ownsPending = pendingImportNow.current === operationId;
        if (SETTLED_IMPORT_STATES.includes(row.state)) setPendingImport(now => now === operationId ? undefined : now);
        if (ownsPending) setSupersedes(undefined);
        setNotice(stateWords(row.state));
    };
    const holdIdentity = (capture: IdentityCapture) => {
        if (!capture.opening.belongs() || pendingImportNow.current !== capture.request.operationId) return;
        setIdentity(capture);
        // A hold is answered before anything is stored, so there is no import left to check or finish.
        if (capture.stop.kind === 'hold') setPendingImport(undefined);
    };
    // A read out of time pauses on the server with what it read; the same start, sent again, reads on from there.
    // Each turn is a whole server read, so each gets its own deadline, and the status read after them a fresh one.
    const readOn = async (opening: SaveOperation, request: PersonalImportRequest, first: PersonalImportStart): Promise<{ answer: PersonalImportStart; life: SaveOperation }> => {
        let answer = first;
        for (let turn = 0; answer.kind === 'started' && answer.continue && turn < READ_ON_TURNS && opening.belongs(); turn += 1) {
            setBusy('Still reading your records');
            const reader = lives.start();
            answer = await reader.step(() => api.startImport(request, callScope(reader)), true);
        }
        return { answer, life: lives.start() };
    };
    const send = (request: PersonalImportRequest) => {
        const { operationId } = request;
        setPendingImport(operationId); setIdentity(undefined); setRefused(undefined);
        void perform('Reading your records', async life => {
            let answer: PersonalImportStart, last: SaveOperation;
            try { ({ answer, life: last } = await readOn(life, request, await life.step(() => api.startImport(request, callScope(life)), true))); }
            catch (failure) {
                const refusal = readRefusal(failure, request.connectionId);
                if (!refusal || !life.belongs()) throw failure;
                // A refused read may mean its connection moved on, so both lists are read again as they now are.
                setPendingImport(now => now === operationId ? undefined : now); setRefused(refusal);
                setConnectionsRead(count => count + 1); onConnectionChanged?.(); return;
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
            let answer: PersonalImportStart, last: SaveOperation;
            try { ({ answer, life: last } = await readOn(life, capture.request, await life.step(() => api.startImport({ ...capture.request, link }, callScope(life)), true))); }
            catch (failure) {
                const refusal = readRefusal(failure, capture.request.connectionId);
                if (!refusal || !life.belongs()) throw failure;
                // A refusal is final for this import: the question is closed, so the next press starts a new one.
                setIdentity(undefined); setPendingImport(now => now === capture.request.operationId ? undefined : now);
                setRefused(refusal); setConnectionsRead(count => count + 1); onConnectionChanged?.(); return;
            }
            if (identityNow.current !== capture || !capture.opening.belongs()) return;
            if (answer.kind !== 'started') {
                if (answer.requestDigest !== capture.stop.requestDigest) throw new Error('Your answer no longer matches this import. Start it again.');
                return holdIdentity({ ...capture, stop: answer });
            }
            setIdentity(undefined);
            await observeRead(last, capture.request.operationId);
        });
    };
    // No run stored for this import reads as none; any other failure fails the load.
    const storedRun = (operationId: string, life: SaveOperation) => api.acceptAllStatus(operationId, callScope(life))
        .catch(failure => { if (failure instanceof HttpError && failure.status === 404) return undefined; throw failure; });
    const loadReview = (operationId: string, cursor?: string) => perform('Loading records to review', async life => {
        const [page, previous, run] = await life.step(() => Promise.all([api.candidates(operationId, callScope(life), cursor), api.acceptances(operationId, callScope(life)),
            storedRun(operationId, life)]));
        setReview(page); setDecisions({}); setReviewed(false); setOriginal(undefined); setLeaving(undefined); reviewOpened.current = true;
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
        if (!unsettled(stored) || parked.current.has(stored.operationId)) return;
        settling.current.set(stored.acceptanceId, setTimeout(() => {
            void perform('Adding records to your chart', async life => {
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
        setLeaving(undefined);
        const acceptanceId = personalOperationId(), operationId = review.operationId;
        const body: PersonalAcceptanceRequest = { acceptanceId, expectedImportVersion: review.importVersion, originalVersionId: review.originalVersionId, originalSha256: review.originalSha256, items };
        setPendingAcceptance({ operationId, acceptanceId });
        void perform('Saving your choices', async life => {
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
            // Only the choices this save sent are done; one changed or added since stays for the person to save.
            const sent = Object.fromEntries(items.map(item => [item.sourceIdentity + '#' + item.sourceEdition, item.decision]));
            const settled = () => {
                if (reviewNow.current !== review) return;
                setDecisions(now => Object.fromEntries(Object.entries(now).filter(([key, decision]) => sent[key] !== decision)));
                setReviewed(false);
            };
            if (settlePendingAcceptance(stored)) settled();
            settleOn(stored, settled);
            setNotice('Your choices were saved. The result for each record is shown below.');
        });
    };
    // Accepting every page runs on the server and goes on without this page; the page only starts it, shows it and stops it.
    // Each newly accepted entry makes every chart list read again, as one proved here does. The row's version rises across
    // runs of one import, so an answer older than the run shown, such as a late read of a run since replaced, is dropped.
    const showRun = (run: PersonalAcceptAllRun | undefined) => { setRunCheckFailed(false);
        if (run) reached.current.set(run.operationId, Math.max(reached.current.get(run.operationId) ?? 0, decidedOf(run)));
        setAcceptAll(now => {
        if (run && now?.operationId === run.operationId && run.rowVersion < now.rowVersion) return now;
        if (run && run.tally.accepted > (now?.runId === run.runId ? now.tally.accepted : 0)) for (const kind of CHART_KINDS) noteWrite(kind);
        return run;
    }); };
    // A finished run has decided every record, not added every one: rows, choices and a new run for the rest stay offered.
    const runDone = Boolean(acceptAll && review && acceptAll.state === 'done' && acceptAll.operationId === review.operationId);
    // A row the run added carries a copy of that same edition; a row without one may simply have been read before it.
    const listBeforeRun = runDone && Boolean(review?.candidates.some(item => !item.unavailable && !item.priorCopies.some(copy => copy.sameEdition)));
    // Once every record that can be added is in, the list read before the run has nothing left to decide.
    const allAdded = runDone && Boolean(acceptAll) && !leftAfterRun(acceptAll!);
    const offerAll = acceptAll?.state !== 'running' && !allAdded;
    const startAcceptAll = (shown: PersonalCandidates) => perform('Starting to add every record', async life => {
        parked.current.delete(shown.operationId);
        showRun(await life.step(() => api.acceptAllStart(shown.operationId, { expectedImportVersion: shown.importVersion, originalVersionId: shown.originalVersionId,
            originalSha256: shown.originalSha256 }, callScope(life))));
    });
    const stopAcceptAll = (run: PersonalAcceptAllRun) => perform('Stopping', async life => {
        showRun(await life.step(() => api.acceptAllStop(run.operationId, callScope(life))));
    });
    // A run stopped for a reconnect means the link no longer holds: the connections above read again, so the card offers Connect again.
    const haltedForReconnect = acceptAll?.haltCode === 'reconnect-required' ? acceptAll.runId : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!haltedForReconnect || !acceptAll) return;
        parked.current.add(acceptAll.operationId);
        for (const row of acceptances) if (row.operationId === acceptAll.operationId) { clearTimeout(settling.current.get(row.acceptanceId)); settling.current.delete(row.acceptanceId); }
        onConnectionChanged?.();
    }, [haltedForReconnect]);
    useEffect(() => {
        if (acceptAll?.state !== 'running') return;
        const timer = setTimeout(() => {
            const reader = lives.start();
            void reader.step(() => api.acceptAllStatus(acceptAll.operationId, callScope(reader)))
                .then(next => { if (reviewNow.current?.operationId === next.operationId) showRun(next); })
                .catch(() => { if (reader.belongs()) setRunCheckFailed(true); }).finally(() => setAcceptAllTurn(turn => turn + 1));
        }, ACCEPT_ALL_POLL_MS);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [acceptAll, acceptAllTurn]);
    const checkAcceptance = (operationId: string, acceptanceId: string) => perform('Checking your choices', async life => {
        const stored = await life.step(() => api.acceptanceStatus(operationId, acceptanceId, callScope(life)));
        showAcceptance(stored);
        settlePendingAcceptance(stored);
    });
    const readOriginal = (operationId: string) => perform('Opening the copy we kept', async life => {
        const body = await life.step(() => api.original(operationId, callScope(life))); setOriginal({ operationId, body });
    });
    const selected = connections.find(row => row.connectionId === connectionId && row.status === 'connected');
    const offeredTypes = selected ? grantedTypes(selected.grantedScopes) : [];
    return <section aria-label="Bring in your records" className="ak-page-body personal-imports">
        <h2>Bring in records from a connected health system</h2>
        <p>Choose what to bring in. We keep a copy of what the other health system sends, and you review it before anything is added to your chart. Bringing in prescriptions only records what the other health system said; it does not prescribe anything, send an order, or complete any test.</p>
        {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{busy && <p role="status">{busy}…</p>}
        <label>Health system <select aria-label="Health system" disabled={Boolean(busy)} value={selected ? connectionId : ''} onChange={event => { setConnectionId(event.target.value); setTypes([]); setSupersedes(undefined); setRefused(undefined); }}>
            <option value="">Choose a health system</option>{connections.filter(row => row.status === 'connected').map(row => <option key={row.connectionId} value={row.connectionId} disabled={row.status !== 'connected' || row.renewing || row.standing === 'unknown'}>{row.vendorDisplay} · {row.environmentLabel}</option>)}
        </select></label>
        {connectionCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Loading more connections', async life => {
            const page = await life.step(() => api.connections(callScope(life), connectionCursor));
            setConnections(now => [...now, ...page.connections.filter(row => !now.some(old => old.connectionId === row.connectionId))]); setConnectionCursor(page.cursor);
        })}>Show more health systems</Button>}
        <fieldset disabled={Boolean(busy)}><legend>Kinds of records to bring in</legend>{offeredTypes.map(type => <label key={type}>
            <input type="checkbox" aria-label={'Bring in ' + typeWords(type)} checked={types.includes(type)} onChange={event => setTypes(now => event.target.checked ? [...now, type] : now.filter(value => value !== type))} />{typeWords(type)}
        </label>)}</fieldset>
        {supersedes && <p role="status">This new import replaces an earlier one. The earlier import and its copy are kept.</p>}
        <Button type="button" disabled={Boolean(busy) || !selected || !types.length || Boolean(pendingImport)} onClick={start}>Bring in these records</Button>
        {refused && <div role="alert"><p>{refused.words}</p>
            {refused.reconnect && onReconnect && <Button type="button" onClick={() => onReconnect(refused.connectionId)}>Connect again</Button>}</div>}
        {identity?.stop.kind === 'review' && identity.request.operationId === pendingImport && <section aria-label="Confirm these records are yours">
            <h3>Confirm these records are yours</h3>
            <p>The other health system has: {factsWords(identity.stop.review.source)}</p>
            <p>Your record here: {factsWords(identity.stop.review.local)}</p>
            {identity.stop.code === 'name-review' && <p>The names differ. Confirm only if both are you.</p>}
            <Button type="button" disabled={Boolean(busy)} onClick={confirmIdentity}>Yes, these records are mine</Button>
        </section>}
        {identity?.stop.kind === 'hold' && <p role="alert">{HOLD_WORDS[identity.stop.code]}</p>}
        {identity?.stop.kind === 'hold' && identity.stop.code === 'identity-conflict' && <details>
            <summary>What else can I do?</summary>
            <p>If your date of birth is wrong, correct it in your profile or ask Akashic support. If it is right, ask that health system to correct theirs. If you signed in there as someone else, switch off this connection and connect again with your own account.</p>
        </details>}
        {pendingImport && identity?.request.operationId !== pendingImport && <p>Your import has not finished yet. <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(pendingImport)}>Check this import</Button></p>}
        {original && <details open><summary>Copy of what was sent</summary>
            {originalLines(original.body).length ? <ul>{originalLines(original.body).map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>No records in this copy.</p>}
            <details><summary>Technical details</summary><pre className="text-xs">{words(original.body)}</pre></details>
        </details>}
        {review && <section className="personal-imports__review" aria-label="Review records to add"><h2 ref={reviewHeading} tabIndex={-1}>Review records to add</h2>
            {!runDone ? <p>Choose records below and select Save my choices. To add records from every page, use Add all records below.</p>
                : allAdded ? null : <p>{listBeforeRun ? 'Add all records has finished. Refresh this list to see which records are in your chart now.'
                    : 'Add all records has finished. Records it added show as already in your chart.'}</p>}
            {listBeforeRun && !allAdded && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(review.operationId))}>Refresh this list</Button>}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(review.operationId)}>View the copy we kept</Button>
            {!allAdded && <ul className="ak-card-list">{groupConditionCandidates(review.candidates).map(group => <li className="ak-card personal-imports__row" key={group[0].sourceIdentity + '#' + group[0].sourceEdition}>
                <p><strong>{typeWords(group[0].kind)}:</strong> {fieldWords(group[0].kind, group[0].fields, birthDate)}{group.length === 1 && twinNote(review.candidates, group[0])}</p>
                {group.length > 1 && <p>{group.length} records</p>}
                {group.map((item, index) => <div key={item.sourceIdentity + '#' + item.sourceEdition}>
                    {group.length > 1 && <p>Record {index + 1}</p>}
                    {item.unavailable && <p>On hold: some details are missing. The copy we kept is still available.</p>}
                    {item.priorCopies.length > 0 && <p>{fieldWords(item.kind, item.fields) === NONE_ON_FILE
                        ? 'This note is already in your chart.'
                        : item.priorCopies.some(copy => copy.sameEdition) ? 'This record is already in your chart.' : 'An earlier version of this record is already in your chart.'}</p>}
                    {!item.priorCopies.some(copy => copy.sameEdition) && <label>Your choice <select aria-label={'Your choice for ' + typeWords(item.kind) + ': ' + fieldWords(item.kind, item.fields, birthDate) + (group.length > 1 ? ` (record ${index + 1} of ${group.length})` : '')} value={decisions[item.sourceIdentity + '#' + item.sourceEdition] ?? ''} disabled={Boolean(busy)} onChange={event => choose(item.sourceIdentity + '#' + item.sourceEdition, event.target.value)}>
                        <option value="">Decide later</option><option value="accept" disabled={Boolean(item.unavailable) || item.priorCopies.some(copy => copy.sameEdition)}>Add to my chart</option><option value="decline">Do not add</option>
                    </select></label>}
                </div>)}
            </li>)}</ul>}
            {leftOutWords(review.skipped).map(line => <p key={line}>{line}</p>)}
            {!allAdded && <><label className="personal-imports__check"><input type="checkbox" checked={reviewed} disabled={Boolean(busy)} onChange={event => setReviewed(event.target.checked)} />I reviewed these records, where they came from, and what is already in my chart.</label>
            <Button type="button" disabled={Boolean(busy) || !reviewed || !Object.keys(decisions).length || Boolean(pendingAcceptance)} onClick={() => accept()}>Save my choices</Button></>}
            {offerAll && <Button type="button" variant="outline" disabled={Boolean(busy) || !reviewed || Boolean(pendingAcceptance)} onClick={() => void startAcceptAll(review)}>{runDone ? 'Try adding the rest again' : 'Add all records'}</Button>}
            {offerAll && !reviewed && <p>To add all records, first tick the box above to say you reviewed them.</p>}
            {offerAll && reviewed && pendingAcceptance && <p>Add all records is available once your saved choices finish.</p>}
            {acceptAll?.state === 'running' && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void stopAcceptAll(acceptAll)}>Stop adding records</Button>}
            {acceptAll && acceptAll.operationId === review.operationId && <div role="status">
                {acceptAll.state === 'running' && runCheckFailed && <p>We could not check progress just now, so this may be out of date. Last confirmed {formatDateTime(acceptAll.updatedAt)}. We will try again.</p>}
                {acceptAll.state === 'running' && !runCheckFailed && acceptAll.progressAt && agoWords(acceptAll.progressAt) && <p>Last record handled {agoWords(acceptAll.progressAt)}.</p>}
                <p>{acceptAll.state === 'running' ? (runCheckFailed ? 'Last confirmed: adding all records.' : 'Adding all records. This keeps going if you close this page or sign out.')
                    : acceptAll.state === 'done' ? (leftAfterRun(acceptAll) ? 'Done. Some records were not added; the counts are below.' : 'Done. Every record that can be added is in your chart.')
                        : acceptAll.state === 'stopped' ? 'Stopped. Records already added stay in your chart; no more are added.'
                            : acceptAll.haltCode === 'reconnect-required' ? 'Stopped because this health system needs to be connected again. Records already added stay in your chart. On this health system above, choose Connect again or Find this health system to connect again. Then choose Bring in these records and add the rest.'
                                : 'Stopped before finishing. Review the records, then start again.'}</p>
                {progressWords(acceptAll, reached.current.get(acceptAll.operationId)) && <p>{progressWords(acceptAll, reached.current.get(acceptAll.operationId))}</p>}
                <p>{tallyWords(acceptAll)}</p>
            </div>}
            {review.cursor && !allAdded && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(review.operationId, review.cursor))}>More records to review</Button>}
            {leaving && <div role="alert" ref={leavingPrompt}>
                <p>Your choices on this page are not saved yet.</p>
                {!reviewed && <p>To save them, tick the box above to say you reviewed these records.</p>}
                <Button type="button" disabled={Boolean(busy) || !reviewed || Boolean(pendingAcceptance)} onClick={() => accept()}>Save my choices</Button>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => { const next = leaving; setLeaving(undefined); setDecisions({}); next(); }}>Leave without saving</Button>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => setLeaving(undefined)}>Stay on this page</Button>
            </div>}
        </section>}
        <h2>Past imports</h2>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history()}>Refresh past imports</Button>
        {historyRead && imports.length === 0 && !busy && <p>No past imports yet.</p>}
        <ul className="ak-card-list">{imports.map(row => <li className="ak-card personal-imports__row" key={row.operationId}>
            <p>{formatDateTime(row.at)} · {row.types.map(typeWords).join(', ')}</p><p>{stateWords(row.state)}</p>
            {row.state === 'refused' && row.refusal && <p>{refusalWords(row.refusal.code)}</p>}
            {row.state === 'reading' && row.paused && <p>Reading paused part way. You can pick up where it stopped. <Button type="button" variant="outline" disabled={Boolean(busy) || Boolean(pendingImport && pendingImport !== row.operationId)} onClick={() => continueRead(row)}>Continue reading</Button></p>}
            {!NOTHING_READ_STATES.includes(row.state) && <p>{row.original.status === 'attached' ? 'A copy of what was sent is kept.' : 'The copy of what was sent is not confirmed yet.'}</p>}
            {row.supersededBy && <p>Replaced by a newer import. This one is kept for your records.</p>}
            {row.summary && <details><summary>What was read</summary><ul>{readWords(row.summary).map(line => <li key={line}>{line}</li>)}</ul></details>}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(row.operationId)}>Check this import</Button>
            {row.original.status === 'attached' && <>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(row.operationId)}>View the copy we kept</Button>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(row.operationId))}>Review records to add</Button>
            </>}
            {row.original.status !== 'attached' && !SETTLED_IMPORT_STATES.includes(row.state) && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Finishing this import', async life => {
                await life.step(() => api.resumeImport(row.operationId, row.rowVersion, callScope(life)), true);
                const next = await life.step(() => api.importStatus(row.operationId, callScope(life))); install(next);
                setNotice('Checked. The other health system was not contacted again.');
            })}>Finish if it stopped</Button>}
            {!row.supersededBy && row.rowVersion > 0 && row.original.status === 'unconfirmed' && ['reading', 'read-unconfirmed', 'original-pending', 'original-unconfirmed'].includes(row.state) && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => { setSupersedes(row); setConnectionId(row.connectionId); setTypes([]); setPendingImport(now => now === row.operationId ? undefined : now); }}>Start a new import to replace this one</Button>}
        </li>)}</ul>
        {historyCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history(historyCursor)}>More past imports</Button>}
        {pendingAcceptance && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void checkAcceptance(pendingAcceptance.operationId, pendingAcceptance.acceptanceId)}>Check your saved choices</Button>}
        {review && <section aria-label="Past choices"><h2>Past choices</h2><ul className="ak-card-list">{acceptances.map(row => <li className="ak-card personal-imports__row" key={row.acceptanceId}>
            <p>{formatDateTime(row.at)}</p>
            <ul className="ak-card-list">{row.items.map(item => <li className="ak-card personal-imports__row" key={item.sourceIdentity + '#' + item.sourceEdition}>{typeWords(item.kind)}: {item.decision === 'decline' ? 'Not added' : phaseWords(item.phase)}
            </li>)}</ul>
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void checkAcceptance(row.operationId, row.acceptanceId)}>Check these choices</Button>
            {unsettled(row) ? <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Finishing adding to your chart', async life => {
                await life.step(() => api.resumeAcceptance(row.operationId, row.acceptanceId, row.rowVersion, callScope(life)), true);
                const next = await life.step(() => api.acceptanceStatus(row.operationId, row.acceptanceId, callScope(life)));
                showAcceptance(next);
                settlePendingAcceptance(next);
                setNotice('Checked. No record was added to your chart twice.');
            })}>Finish adding to my chart</Button> : <p>Finished. Nothing more to add from these choices.</p>}
        </li>)}</ul>{acceptanceCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Loading past choices', async life => {
            const page = await life.step(() => api.acceptances(review.operationId, callScope(life), acceptanceCursor));
            setAcceptances(now => [...now, ...page.acceptances.filter(row => !now.some(old => old.acceptanceId === row.acceptanceId))]); setAcceptanceCursor(page.cursor);
        })}>More past choices</Button>}</section>}
    </section>;
};
export default PersonalImports;
