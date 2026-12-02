import { Button } from "../../../components/ui/button";
import "./PersonalImports.css";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { Link } from 'react-router-dom';
import { useAuthServiceContext } from '../../../services';
import { authSessionId } from '../../../services/authStorage';
import { environment } from '../../../environments/environment';
import { HttpError } from '../../../services/HttpService';
import { usePersonalRecordsService, personalOperationId, type PersonalImport, type PersonalConnection, type PersonalCandidate, type PersonalCandidates, type PersonalAcceptance, type PersonalAcceptanceRequest, type PersonalImportRequest, type PersonalIdentityStop, type PersonalImportStart, type PersonalAcceptAllRun } from '../../../services/PersonalRecordsService';
import { grantedTypes, type RetrievableType } from '../../../services/RecordsConnectionsService';
import { useSaveScope, isSaveRetired, isSaveTimedOut, SaveRetiredError, type SaveOperation } from '../../../utils/saveOperation';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { formatDate, formatDateTime } from '../../../utils/dateUtils';
import { noteWrite } from '../../../utils/writeThroughHold';
import { useLeaveGuard } from '../../../hooks/useLeaveGuard';
import { isAllergyMarkerText, isAllergyPlaceholder, isNotOnFileText, mixedAllergyName } from '../../../utils/allergyPlaceholder';
import type { RecordsCallScope } from '../../../services/RecordsService';
import { DATE_NOT_GIVEN, isPlaceholderDate } from '../../../utils/placeholderDate';
import { useOpenPatientBirthDate } from '../../../services/PatientService';
import { groupConditionCandidates } from '../../../utils/conditionDisplayGroups';
import { conditionCategoryWords } from '../../../utils/conditionKind';
import { takeReconnectedImport } from '../../../utils/connectionReturn';
import { canReconnect } from '../RecordsPage/connectionWords';

const callScope = (life: SaveOperation): RecordsCallScope => ({ admit: life.admit, signal: life.transport.signal, organizationId: '' });
const words = (value: unknown) => JSON.stringify(value, null, 2) ?? 'Not confirmed yet';
const HOLD_WORDS: Record<Extract<PersonalIdentityStop, { kind: 'hold' }>['code'], string> = {
    'identity-conflict': 'Nothing was brought in: the date of birth at the other health system does not match your Akashic profile. Check the date of birth in your profile.',
    'facts-missing': 'Nothing was brought in: the other health system did not share a name and date of birth, so we could not check these records are yours. Ask that health system to complete your details there, then try again.',
    'reconnect-required': 'Nothing was brought in. Connect this health system again under Your connections, then try again.',
};
// A refused read is the server's final answer for that operation: nothing was brought in, and another read may start.
const REFUSAL_WORDS: Record<string, string> = {
    'reconnect-required': 'This import stopped when access to the health system ended.',
    'not-connected': 'This import stopped when access to the health system ended.',
    'refresh-in-flight': 'Nothing was brought in because access to this health system is being renewed right now. Try again in a few minutes.',
    'not-granted': 'Nothing was brought in: this health system did not give access to those kinds of records.',
    'import-already-started': 'An import already started for this connection. Check Past imports for its progress.',
    'connection-disconnected': 'Nothing was brought in because this health system was disconnected while we were reading.',
    'read-interrupted': 'Reading stopped before it finished, so nothing was brought in. You can start again.',
    unreadable: 'We could not read from that health system. Choose Bring in these records to try again.',
};
const refusalWords = (code: string) => REFUSAL_WORDS[code] ?? 'Nothing was brought in.';
type ReadRefusal = { connectionId: string; words: string; reconnect: boolean; checkOperationId?: string };
type ReconnectOptions = { action: 'connect' | 'find' };
const readRefusal = (value: unknown, connectionId: string): ReadRefusal | undefined => {
    const body = value as { status?: unknown; code?: unknown } | undefined;
    if (body?.status !== 'refused' || typeof body.code !== 'string') return undefined;
    return { connectionId, words: refusalWords(body.code), reconnect: body.code === 'reconnect-required' || body.code === 'not-connected' };
};
const isImportError = (failure: unknown, status: number, code: string) =>
    failure instanceof HttpError && failure.status === status && failure.awsErrorType === undefined
    && (failure.body as { code?: unknown } | undefined)?.code === code;
const factsWords = (facts: { birthDate: string; names: string[] }) => (facts.names.join(', ') || 'No name sent') + ' · born ' + (facts.birthDate || 'not sent');
const isUnreadableRead = (value: unknown): boolean => {
    const body = value as { status?: unknown; code?: unknown } | undefined;
    return body?.status === 'refused' && body.code === 'unreadable';
};
type IdentityCapture = { request: PersonalImportRequest; opening: SaveOperation; stop: PersonalIdentityStop; retryUnreadable: boolean };
type DobHold = { profileBirthDate?: string };
// Keep the choices and the date checked while the same signed-in patient visits My Profile in this tab.
let identityRetry: (DobHold & { owner: string; connectionId: string; types: RetrievableType[] }) | undefined;
/** After these automatic continuations, a paused download can be continued from its row. */
const READ_ON_TURNS = 20;
// HealthLake can take a while to serve a chart version it just acknowledged, so an acceptance left proving is resumed on
// its own after each wait, every turn a whole server step under its own deadline, until it settles; past the listed waits
// it keeps trying at the last of them.
const ACCEPT_ALL_POLL_MS = 5_000;
// Plain names for the record kinds a patient sees; an unknown kind shows as sent.
const TYPE_WORDS: Record<string, string> = { AllergyIntolerance: 'Allergies', Condition: 'Conditions', Immunization: 'Immunizations (vaccines)',
    MedicationRequest: 'Prescriptions', MedicationStatement: 'Medications you take', Observation: 'Readings & measurements', Procedure: 'Procedures' };
const typeWords = (kind: string) => TYPE_WORDS[kind] ?? kind;
const reviewKindWords = ({ kind, fields }: PersonalCandidate) =>
    kind === 'Observation' && typeof fields.text === 'string' && /^smoking (history|status)$/i.test(fields.text.trim())
        ? 'Health history' : typeWords(kind);
// What an Add all run has done, outcome by outcome: only outcomes that happened, and reasons only where the server names them.
const tallyWords = (run: PersonalAcceptAllRun): string => {
    const { accepted, alreadyImported, held, refused, skipped, alreadyPresent, unavailable } = run.tally;
    const named = alreadyPresent !== undefined && unavailable !== undefined;
    const already = alreadyImported + (named ? alreadyPresent : 0);
    const failed = refused + (named ? unavailable : 0);
    // Add all counts source notes in skipped, alongside existing or unavailable chart records.
    const sourceOnly = named ? skipped - alreadyPresent - unavailable : 0;
    return [
        // A run counts only what it did itself, so a second run after Stop starts again at zero; say so.
        accepted + ' added this time',
        ...(already ? [already + ' already in your chart'] : []),
        ...(held ? [held + ' on hold for review'] : []),
        ...(failed ? [failed + ' could not be added'] : []),
        ...(sourceOnly > 0 ? [sourceOnly + ' kept only in the original copy'] : []),
        ...(!named && skipped ? [skipped + ' not added this time'] : []),
    ].join(' \u00b7 ');
};
// Records a finished run did not add that a new run could still try: held, refused, or not checked.
const leftAfterRun = (run: PersonalAcceptAllRun) => run.tally.held + run.tally.refused
    + (run.tally.alreadyPresent !== undefined && run.tally.unavailable !== undefined ? run.tally.unavailable : run.tally.skipped);
const canCheckChartOutcome = (row: PersonalImport) =>
    row.original.status === 'attached' && !row.supersededBy && row.state !== 'superseded';
const allRecordsAdded = (run: PersonalAcceptAllRun | undefined) => run?.state === 'done' && leftAfterRun(run) === 0;
const ALL_RECORDS_ADDED = 'Every record that can be added is in your chart.';
const decidedOf = (run: PersonalAcceptAllRun) => {
    const { accepted, alreadyImported, held, refused, skipped } = run.tally;
    return Math.min(accepted + alreadyImported + held + refused + skipped, run.total ?? Infinity);
};
const countWords = (count: number) => count.toLocaleString('en-US');
// How far a run has got, when the server says how many it decides in all.
// A new run starts again from the first record, so the count shown never falls below the furthest an earlier run reached.
const progressWords = (run: PersonalAcceptAllRun, reached = 0): string | undefined => {
    if (!run.total || run.total <= 0) return undefined;
    const decided = decidedOf(run);
    const furthest = Math.min(reached, run.total);
    return decided >= furthest
        ? countWords(decided) + ' of ' + countWords(run.total) + ' records handled.'
        : countWords(furthest) + ' of ' + countWords(run.total) + ' records handled. Checking the first ' + countWords(furthest) + ' again: '
            + countWords(decided) + ' done.';
};
const STATE_WORDS: Record<string, string> = { reading: 'Reading your records.', 'read-unconfirmed': 'Reading may not have finished. Check this import.',
    'original-pending': 'Saving a copy of what was sent.', 'original-unconfirmed': 'The copy may not be saved yet. Check this import.',
    attached: 'Your records were downloaded.',
    saved: 'Your records were downloaded.',
    'chart-pending': 'Adding to your chart.', refused: 'Nothing was brought in.', superseded: 'Replaced by a newer import.',
    'intent-unconfirmed': 'Not started. Nothing was read from the other health system.' };
// The stages an import can rest in; past them, nothing is left for Finish if it stopped to finish.
const SETTLED_IMPORT_STATES = ['attached', 'saved', 'chart-pending', 'refused', 'superseded', 'intent-unconfirmed'];
// Nothing was read, so there is no copy to speak of.
const NOTHING_READ_STATES = ['refused', 'intent-unconfirmed'];
const stateWords = (state: string) => STATE_WORDS[state] ?? 'In progress.';
const importStateWords = (row: PersonalImport) => row.sourceReplaced
    ? 'This import stopped. You connected to this health system again.' : stateWords(row.state);
const importSettled = (row: PersonalImport) => row.sourceReplaced || SETTLED_IMPORT_STATES.includes(row.state);
const importDate = (row: PersonalImport) => row.completedAt ?? row.at;
const importTime = (row: PersonalImport) => {
    const time = Date.parse(importDate(row));
    return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
};
const newestImportFirst = (left: PersonalImport, right: PersonalImport) =>
    importTime(right) - importTime(left) || left.operationId.localeCompare(right.operationId, 'en');
const PHASE_WORDS: Record<string, string> = { proved: 'Added to your chart', 'already-imported': 'Already in your chart', held: 'On hold for review',
    refused: 'Could not be added', admitted: 'Being added', 'write-claimed': 'Being added' };
const phaseWords = (phase: string) => PHASE_WORDS[phase] ?? 'In progress';
type SavedChoice = PersonalAcceptance['items'][number];
const SETTLED_PHASES = new Set(['proved', 'already-imported']);
const isDeclinedChoice = (item: SavedChoice) => item.decision === 'decline' || item.reason === 'saved-decline';
const choiceOutcome = (item: SavedChoice) => isDeclinedChoice(item) ? 'Not added' : phaseWords(item.phase);
const confirmedChartChoice = (item: SavedChoice) => !isDeclinedChoice(item) && SETTLED_PHASES.has(item.phase);
const choicePriority = (item: SavedChoice) => confirmedChartChoice(item) ? 2 : isDeclinedChoice(item) ? 1 : 0;
const savedChoiceKey = (item: Pick<SavedChoice, 'kind' | 'sourceIdentity' | 'sourceEdition'>) =>
    JSON.stringify([item.kind, item.sourceIdentity, item.sourceEdition]);
const mergeChoiceReceipts = (...batches: PersonalAcceptance[][]): PersonalAcceptance[] => {
    const rows = new Map<string, PersonalAcceptance>();
    for (const row of batches.flat()) {
        if (row.rowVersion >= (rows.get(row.acceptanceId)?.rowVersion ?? 0)) rows.set(row.acceptanceId, row);
    }
    return [...rows.values()];
};
const savedChoicesFor = (rows: PersonalAcceptance[], operationId?: string) => {
    const entries = rows.filter(row => row.operationId === operationId);
    entries.sort((left, right) => left.at.localeCompare(right.at) || left.rowVersion - right.rowVersion);
    const saved = new Map<string, SavedChoice>();
    for (const row of entries) {
        for (const item of row.items) {
            if (item.decision !== 'accept' && item.decision !== 'decline') continue;
            const key = savedChoiceKey(item);
            const previous = saved.get(key);
            // A confirmed chart result outranks a decline, which outranks an unresolved bulk receipt.
            if (!previous || choicePriority(item) >= choicePriority(previous)) saved.set(key, item);
        }
    }
    return saved;
};
const hasDeclinedChoice = (rows: PersonalAcceptance[], operationId?: string) =>
    rows.some(row => row.operationId === operationId && row.items.some(isDeclinedChoice));
const alreadyInChart = (item: PersonalCandidate) => item.priorCopies.some(copy => copy.sameEdition);
/** One line per kind of record and outcome, counted: a large import repeats the same pair hundreds of times.
 * Anything not finished, held or refused comes first so it stays in view. */
const choiceSummary = (items: PersonalAcceptance['items']) => {
    const lines = new Map<string, { key: string; words: string; count: number; open: boolean }>();
    for (const item of items) {
        const outcome = choiceOutcome(item);
        const key = item.kind + '|' + outcome;
        const line = lines.get(key) ?? { key, words: typeWords(item.kind) + ': ' + outcome, count: 0,
            open: !isDeclinedChoice(item) && !SETTLED_PHASES.has(item.phase) };
        line.count += 1;
        lines.set(key, line);
    }
    return [...lines.values()].sort((left, right) => Number(right.open) - Number(left.open));
};
// Whether the other health system says it happened, in the words for that kind of record.
const ABSENT_WORDS: Record<string, string> = { Condition: 'ruled out', AllergyIntolerance: 'ruled out', MedicationStatement: 'not taken',
    MedicationRequest: 'do not take', Immunization: 'not given', Procedure: 'not done' };
const assertionWords = (kind: string, assertion: unknown) => assertion === 'absent' ? ABSENT_WORDS[kind] ?? 'did not happen'
    : assertion === 'uncertain' ? 'not confirmed' : '';
const NONE_ON_FILE = 'None on file at the other health system';
const allergiesNotOnFile = (item: PersonalCandidate) =>
    item.kind === 'AllergyIntolerance' && item.allergiesNotOnFile === true && !item.unavailable
    && isAllergyMarkerText(item.fields.text) && !item.fields.reaction && !item.fields.note;
const allergyEntryConflict = (item: PersonalCandidate) =>
    item.kind === 'AllergyIntolerance' && (item.unavailable === 'allergy-source-conflict'
        || ((item.allergiesNotOnFile || isNotOnFileText(item.fields.text)) && !allergiesNotOnFile(item)));
const ALLERGY_ENTRY_NOTE = 'The other health system did not have allergy information on file.';
const fieldWords = (kind: string, fields: Record<string, unknown>, birthDate?: string) => {
    if (kind !== 'AllergyIntolerance' && isNotOnFileText(fields.text)) return NONE_ON_FILE;
    const said = assertionWords(kind, fields.assertion);
    const parts = ['text', 'date', 'dosage', 'value', 'reaction', 'note'].map(key => {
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
// The import mapper excludes these source statuses before offering any chart choices.
const enteredInError = (kind: string, record: Record<string, unknown>): boolean => {
    if (!CHART_KINDS.includes(kind)) return false;
    const coding = (record.verificationStatus as { coding?: { code?: unknown }[] } | undefined)?.coding;
    return record.status === 'entered-in-error' || (Array.isArray(coding) && coding.some(item => item?.code === 'entered-in-error'));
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
        const inError = enteredInError(record.resourceType, record);
        const exclusion = inError ? ' · Marked as entered in error' : '';
        const allergy = record.resourceType === 'AllergyIntolerance' ? record as Parameters<typeof isAllergyPlaceholder>[0] : undefined;
        if (allergy && isAllergyPlaceholder(allergy)) return [ALLERGY_ENTRY_NOTE + exclusion];
        const name = mixedAllergyName(allergy) ?? conceptText(record.code) ?? conceptText(record.medicationCodeableConcept) ?? medicationName(record, medicines) ?? conceptText(record.vaccineCode)
            ?? conceptText(record.substance) ?? 'No name sent';
        const sent = firstText(record.effectiveDateTime, record.onsetDateTime, record.occurrenceDateTime, record.authoredOn,
            record.performedDateTime, record.recordedDate, record.issued, record.dateAsserted);
        const date = sent && whenWords(sent);
        const said = inError ? '' : assertionWords(record.resourceType, sourceAssertion(record));
        return [(TYPE_WORDS[record.resourceType] ?? 'Other record') + ': ' + (isNotOnFileText(name) ? NONE_ON_FILE : name + (said ? ' (' + said + ')' : ''))
            + (date ? ' \u00b7 ' + date : '') + exclusion];
    });
    return lines.map(line => {
        const twins = lines.filter(other => other === line).length;
        return twins > 1 ? line + ' (the other health system sent ' + twins + ' records that read the same)' : line;
    });
};
const countOf = (counts: unknown) => counts && typeof counts === 'object'
    ? Object.values(counts as Record<string, unknown>).reduce<number>((sum, n) => sum + (typeof n === 'number' ? n : 0), 0) : 0;
// The server names why it left a record out; only a record its source marked as made in error gets that reason.
const leftOutWords = (skipped: unknown, excluded = 0) => {
    const counts = skipped && typeof skipped === 'object' ? skipped as Record<string, unknown> : {};
    const inError = countOf(Object.fromEntries(Object.entries(counts).filter(([reason]) => reason.endsWith(' entered in error'))));
    const other = Math.max(countOf(counts), excluded) - inError;
    const otherRecords = inError ? ' other' : '';
    return [
        ...(inError ? [inError === 1 ? '1 record was not added because your health system marked it as entered in error.'
            : inError + ' records were not added because your health system marked them as entered in error.'] : []),
        ...(other ? [other + otherRecords + (other === 1 ? ' record' : ' records') + ' from your health system cannot be added here.'] : []),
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
const PersonalImports = ({ onConnectionChanged, connectionsChanged, onReconnect, restart }: {
    onConnectionChanged?: () => void; connectionsChanged?: number;
    onReconnect?: (connectionId: string, options?: ReconnectOptions) => void;
    restart?: { attemptId: string; practice?: string };
}) => {
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const api = usePersonalRecordsService();
    const birthDate = useOpenPatientBirthDate();
    const session = authSessionId();
    const owner = [currentUser?.fhir?.resourceType, currentUser?.fhir?.id, currentOrganization?.id, session, environment.sessionPortal, window.location.origin].join('|');
    const patientProfile = currentUser?.fhir?.resourceType === 'Patient' ? currentUser.fhir : undefined;
    const profileBirthDate = patientProfile?.birthDate;
    const retryOwner = patientProfile?.id && session ? owner : undefined;
    const [imports, setImports] = useState<PersonalImport[]>([]);
    const [historyRead, setHistoryRead] = useState(false);
    const [historyRestarted, setHistoryRestarted] = useState(false);
    const [connections, setConnections] = useState<PersonalConnection[]>([]);
    const [connectionsLoaded, setConnectionsLoaded] = useState(false);
    const [historyCursor, setHistoryCursor] = useState<string>();
    const [connectionCursor, setConnectionCursor] = useState<string>();
    const [connectionId, setConnectionId] = useState('');
    const [types, setTypes] = useState<RetrievableType[]>([]);
    const [dobHold, setDobHold] = useState<DobHold>();
    const forgetIdentityRetry = () => {
        if (identityRetry?.owner === retryOwner) identityRetry = undefined;
        setDobHold(undefined);
    };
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
    const identityAlert = useRef<HTMLParagraphElement>(null);
    useLayoutEffect(() => {
        if (identity?.stop.kind === 'hold') identityAlert.current?.focus();
    }, [identity]);
    const identityNow = useRef<IdentityCapture>();
    const confirmingIdentity = useRef<IdentityCapture>();
    const setIdentity = useCallback((next: IdentityCapture | undefined) => { identityNow.current = next; showIdentity(next); }, []);
    const [review, setReview] = useState<PersonalCandidates>();
    const [openingReview, setOpeningReview] = useState<string>();
    const [openingPreview, setOpeningPreview] = useState<PersonalCandidates>();
    const [startingAll, setStartingAll] = useState<PersonalCandidates>();
    const reviewNow = useRef(review); reviewNow.current = review;
    // Put the person at the review while it loads, above the button they pressed.
    const reviewHeading = useRef<HTMLHeadingElement>(null), reviewOpened = useRef(false);
    useLayoutEffect(() => {
        const heading = reviewHeading.current;
        if (!heading || !reviewOpened.current) return;
        reviewOpened.current = false;
        heading.scrollIntoView?.({ block: 'center' });
        heading.focus({ preventScroll: true });
    }, [openingReview, review, startingAll]);
    const reached = useRef(new Map<string, number>());
    const [decisions, setDecisions] = useState<Record<string, 'accept' | 'decline'>>({});
    const [reviewed, setReviewed] = useState(false);
    const [runsByImport, setRunsByImport] = useState<ReadonlyMap<string, PersonalAcceptAllRun>>(new Map());
    const acceptAll = review ? runsByImport.get(review.operationId) : undefined;
    const startingHere = Boolean(startingAll && startingAll === review);
    const addingAll = startingHere || acceptAll?.state === 'running';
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
    const [earlierChoices, setEarlierChoices] = useState<PersonalAcceptance[]>([]);
    const [acceptanceCursor, setAcceptanceCursor] = useState<string>();
    const [uncheckedChoices, setUncheckedChoices] = useState<string | null>();
    const choicesIncomplete = uncheckedChoices !== undefined;
    const knownAcceptances = useMemo(() => mergeChoiceReceipts(earlierChoices, acceptances), [acceptances, earlierChoices]);
    const savedChoices = useMemo(() => savedChoicesFor(knownAcceptances, review?.operationId), [knownAcceptances, review?.operationId]);
    const savedDecline = hasDeclinedChoice(knownAcceptances, review?.operationId);
    const canChoose = (item: PersonalCandidate) => !addingAll && !choicesIncomplete
        && !allergiesNotOnFile(item) && !alreadyInChart(item) && !savedChoices.has(savedChoiceKey(item));
    const [original, setOriginal] = useState<{ operationId: string; body: unknown }>();
    // The copy opens above both buttons that ask for it, so it is brought to where the eye can find it. Each request
    // opens it again: collapsing it is the browser's own state, which a rerender of the same markup keeps.
    const originalCopy = useRef<HTMLDetailsElement>(null);
    useEffect(() => {
        const copy = originalCopy.current;
        if (!original || !copy) return;
        copy.open = true;
        const heading = copy.querySelector('summary');
        heading?.focus();
        heading?.scrollIntoView?.({ block: 'start' });
    }, [original]);
    const [busy, setBusy] = useState<string>();
    const [error, setError] = useState<string>();
    const [notice, setNotice] = useState<string>();
    // Apart from `error`, so loads that start after the refusal do not clear it before the patient has read it.
    const [refused, setRefused] = useState<ReadRefusal>();
    const [earlierSignIn, setEarlierSignIn] = useState<ReadonlySet<string>>(new Set());
    const [connectionsRead, setConnectionsRead] = useState(0);
    const serial = useRef(0);
    // One timer per unsettled acceptance, so proving one never stops another.
    const settling = useRef(new Map<string, ReturnType<typeof setTimeout>>());
    // Imports whose run stopped for a reconnect: their decisions cannot move until a new connection, so they are not retried.
    const parked = useRef(new Set<string>());
    const clear = useCallback(() => {
        serial.current += 1;
        setImports([]); setHistoryRead(false); setHistoryRestarted(false); setConnections([]); setConnectionsLoaded(false); setHistoryCursor(undefined); setConnectionCursor(undefined);
        const retry = identityRetry?.owner === retryOwner ? identityRetry : undefined;
        setConnectionId(retry?.connectionId ?? ''); setTypes(retry?.types ?? []); setDobHold(retry);
        setSupersedes(undefined); setPendingImport(undefined); setPendingAcceptance(undefined); setIdentity(undefined);
        reviewOpened.current = false; setOpeningReview(undefined); setOpeningPreview(undefined); setStartingAll(undefined); setReview(undefined);
        setDecisions({}); setReviewed(false); setRunsByImport(new Map()); setAcceptances([]); setEarlierChoices([]); setAcceptanceCursor(undefined);
        setUncheckedChoices(undefined);
        setOriginal(undefined); setBusy(undefined); setError(undefined); setNotice(undefined); setRefused(undefined);
        setEarlierSignIn(new Set());
        settling.current.forEach(clearTimeout); settling.current.clear(); parked.current.clear();
    }, [retryOwner, setPendingImport, setPendingAcceptance, setIdentity]);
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
    const history = useCallback((cursor?: string, oldestVisible?: PersonalImport) => perform('Loading your past imports', async life => {
        let next = cursor;
        let restarted = false;
        const rows: PersonalImport[] = [];
        const requested = new Set<string>();
        do {
            const after = next;
            if (after) {
                if (requested.has(after)) throw new Error('Your past imports could not be loaded');
                requested.add(after);
            }
            const page = await life.step(() => api.imports(callScope(life), after));
            if (!Array.isArray(page.imports)) throw new Error('Your past imports could not be loaded');
            if (page.restarted) {
                rows.length = 0;
                restarted = true;
            }
            rows.push(...page.imports);
            next = page.cursor;
            // When More starts again at the top, keep reading until it reaches older rows or the end.
            if (!restarted || !oldestVisible || page.imports.some(row => newestImportFirst(row, oldestVisible) > 0)) break;
        } while (next);

        setImports(now => {
            const previousRows = new Map(now.map(row => [row.operationId, row]));
            const byId = cursor && !restarted ? previousRows : new Map<string, PersonalImport>();
            for (const row of rows) {
                const previous = byId.get(row.operationId) ?? previousRows.get(row.operationId);
                byId.set(row.operationId, previous && previous.rowVersion > row.rowVersion ? previous : row);
            }
            return [...byId.values()];
        });
        setHistoryCursor(next); setHistoryRead(true);
        setHistoryRestarted(restarted);
    }), [api, perform]);
    useEffect(() => {
        void history();
        const life = lives.start();
        void life.step(() => api.connections(callScope(life))).then(page => {
            if (life.belongs()) {
                setConnections(page.connections); setConnectionCursor(page.cursor); setConnectionsLoaded(true);
            }
        }).catch(failure => { if (!isSaveRetired(failure) && life.belongs()) setError('Your connected health systems could not be loaded.'); });
        return () => life.retire();
    }, [api, history, lives, owner, connectionsChanged, connectionsRead]);
    const inspectImport = (operationId: string) => perform('Checking this import', async life => {
        let row: PersonalImport;
        try {
            row = await life.step(() => api.importStatus(operationId, callScope(life)));
        } catch (failure) {
            if (refused?.checkOperationId !== operationId || pendingImportNow.current !== operationId
                || !isImportError(failure, 404, 'import-not-found')) throw failure;
            setPendingImport(undefined);
            setRefused({ connectionId: refused.connectionId, reconnect: false,
                words: 'This import did not start. Choose Bring in these records to try again.' });
            return;
        }
        install(row);
        setRefused(now => now?.checkOperationId === operationId ? undefined : now);
        if (importSettled(row)) setPendingImport(now => now === operationId ? undefined : now);
        if (canCheckChartOutcome(row)) {
            showRun(operationId, await life.step(() => storedRun(operationId, life)));
            setNotice('Import checked.');
        } else {
            setNotice(importStateWords(row));
        }
    });
    const observeRead = async (life: SaveOperation, operationId: string) => {
        const row = await life.step(() => api.importStatus(operationId, callScope(life))); install(row);
        const ownsPending = pendingImportNow.current === operationId;
        if (importSettled(row)) setPendingImport(now => now === operationId ? undefined : now);
        if (ownsPending) setSupersedes(undefined);
        setNotice(importStateWords(row));
    };
    const holdIdentity = (capture: IdentityCapture) => {
        if (!capture.opening.belongs() || pendingImportNow.current !== capture.request.operationId) return;
        setIdentity(capture);
        if (capture.stop.kind === 'hold' && capture.stop.code === 'identity-conflict') {
            const checked = { profileBirthDate };
            setDobHold(checked);
            if (retryOwner) identityRetry = {
                ...checked, owner: retryOwner, connectionId: capture.request.connectionId, types: [...capture.request.types],
            };
        }
        // A hold is answered before anything is stored, so there is no import left to check or finish.
        if (capture.stop.kind === 'hold') setPendingImport(undefined);
    };
    // Starts report an unreadable read as a conflict. Resumes can return the same refusal in their reply.
    const readStep = async (life: SaveOperation, operationId: string, work: () => Promise<PersonalImportStart>): Promise<PersonalImportStart> => {
        try { return await life.step(work, true); }
        catch (failure) {
            if (failure instanceof HttpError && failure.status === 409 && failure.awsErrorType === undefined && isUnreadableRead(failure.body)) {
                return { kind: 'started', status: 'refused', code: 'unreadable', operationId };
            }
            throw failure;
        }
    };
    const resumeRead = (life: SaveOperation, operationId: string, version: number): Promise<PersonalImportStart> =>
        readStep(life, operationId, async () => ({
            ...await api.resumeImport(operationId, version, callScope(life), true), kind: 'started',
        }));
    type ReadRequest = Pick<PersonalImportRequest, 'operationId' | 'connectionId' | 'types'>;
    type ReadAttempt = { request: ReadRequest; hasCheckpoint: boolean };
    // A paused download continues from its saved version without sending another start or identity decision.
    const readOn = async (opening: SaveOperation, attempt: ReadAttempt, first: PersonalImportStart): Promise<{ answer: PersonalImportStart; life: SaveOperation }> => {
        const { operationId } = attempt.request;
        let answer = first;
        let previousVersion = 0;
        for (let turn = 0; answer.kind === 'started' && answer.continue && turn < READ_ON_TURNS && opening.belongs(); turn += 1) {
            const version = answer.rowVersion;
            if (answer.operationId !== operationId || typeof version !== 'number' || !Number.isSafeInteger(version) || version <= previousVersion) {
                throw new Error('We could not continue reading your records. Check this import and try again.');
            }
            attempt.hasCheckpoint = true;
            previousVersion = version;
            setBusy('Still reading your records');
            answer = await resumeRead(lives.start(), operationId, version);
        }
        if (!opening.belongs()) throw new SaveRetiredError();
        return { answer, life: lives.start() };
    };
    const showReadRefusal = (body: unknown, { request, hasCheckpoint }: ReadAttempt, life: SaveOperation): boolean => {
        const refusal = readRefusal(body, request.connectionId);
        if (!refusal || !life.belongs() || pendingImportNow.current !== request.operationId) return false;
        setIdentity(undefined);
        setPendingImport(undefined);
        if (refusal.reconnect) {
            const words = hasCheckpoint
                ? 'Access to this health system ended. Connect again to finish bringing in your records.'
                : 'Access to this health system ended. Connect again, then choose Bring in these records.';
            setRefused({ ...refusal, words });
        } else {
            setRefused(refusal);
        }
        setConnectionsRead(count => count + 1);
        onConnectionChanged?.();
        return true;
    };
    const performRead = (label: string, request: ReadRequest, work: (life: SaveOperation, attempt: ReadAttempt) => Promise<void>) => perform(label, async life => {
        const attempt = { request, hasCheckpoint: false };
        try { await work(life, attempt); }
        catch (failure) {
            if (!life.belongs() || pendingImportNow.current !== request.operationId) throw failure;
            if (isImportError(failure, 403, 'import-session-mismatch')) {
                setEarlierSignIn(now => new Set(now).add(request.operationId));
                setIdentity(undefined);
                setPendingImport(undefined);
                if (!imports.some(row => row.operationId === request.operationId)) {
                    setRefused({ connectionId: request.connectionId, reconnect: false,
                        words: 'You signed in again. Refresh past imports to find this import.' });
                }
                return;
            }
            if (!(failure instanceof HttpError) || failure.status !== 409) throw failure;
            if (failure.awsErrorType === undefined && showReadRefusal(failure.body, attempt, life)) return;
            setIdentity(undefined);
            setRefused({ connectionId: request.connectionId, reconnect: false, checkOperationId: request.operationId,
                words: 'We could not confirm what happened. Choose Check this import before trying again.' });
        }
    });
    const finishRead = async (answer: PersonalImportStart, attempt: ReadAttempt, life: SaveOperation, retryUnreadable: boolean) => {
        const { request } = attempt;
        if (answer.kind === 'started' && answer.operationId === request.operationId) {
            if (retryUnreadable && isUnreadableRead(answer) && request.types?.length
                && life.belongs() && pendingImportNow.current === request.operationId) {
                // The old read ended. A new read checks the current connection without the old review or replacement.
                setSupersedes(undefined);
                send({ operationId: personalOperationId(), connectionId: request.connectionId, types: [...request.types] }, false);
                return;
            }
            if (showReadRefusal(answer, attempt, life)) return;
        }
        await observeRead(life, request.operationId);
    };
    const send = (request: PersonalImportRequest, retryUnreadable = true): void => {
        const { operationId } = request;
        forgetIdentityRetry();
        setPendingImport(operationId); setIdentity(undefined); setRefused(undefined);
        void performRead('Reading your records', request, async (life, attempt) => {
            const first = await readStep(life, operationId, () => api.startImport(request, callScope(life)));
            const { answer, life: last } = await readOn(life, attempt, first);
            if (answer.kind !== 'started') return holdIdentity({ request, opening: life, stop: answer, retryUnreadable });
            await finishRead(answer, attempt, last, retryUnreadable);
        });
    };
    const sendCurrent = useRef(send);
    sendCurrent.current = send;
    const restartAttempt = restart?.attemptId;
    const restartPractice = restart?.practice;
    const patient = patientProfile?.id;
    useEffect(() => {
        if (!restartAttempt || busy || pendingImportNow.current || !patient) return;
        // Let the history load and the mounted viewer settle before consuming the returned request.
        const turn = setTimeout(() => {
            if (pendingImportNow.current) return;
            const next = takeReconnectedImport(restartAttempt, 'Patient/' + patient, restartPractice);
            if (!next) return;
            setConnectionId(next.connectionId);
            setTypes(next.types);
            // A repeated return from the same sign-in finds the same import request.
            sendCurrent.current({ ...next, operationId: 'reconnect-' + restartAttempt, restart: true }, false);
        }, 0);
        return () => clearTimeout(turn);
    }, [busy, patient, restartAttempt, restartPractice]);
    const start = () => {
        if (!selected || !chosenTypes.length || pendingImportNow.current) return;
        send({ operationId: personalOperationId(), connectionId: selected.connectionId, types: chosenTypes,
            ...(supersedes ? { supersedes: { operationId: supersedes.operationId, expectedVersion: supersedes.rowVersion } } : {}) });
    };
    const continueRead = (row: PersonalImport) => {
        const { operationId, rowVersion } = row;
        if (pendingImportNow.current && pendingImportNow.current !== operationId) return;
        setPendingImport(operationId);
        setRefused(undefined);
        void performRead('Reading your records', row, async (life, attempt) => {
            attempt.hasCheckpoint = true;
            const { answer, life: last } = await readOn(life, attempt, await resumeRead(life, operationId, rowVersion));
            await finishRead(answer, attempt, last, true);
        });
    };
    const confirmIdentity = () => {
        const capture = identityNow.current;
        if (!capture || capture === confirmingIdentity.current || capture.stop.kind !== 'review'
            || !capture.opening.belongs() || pendingImportNow.current !== capture.request.operationId) return;
        confirmingIdentity.current = capture;
        const { review: shown, code } = capture.stop;
        const link = { evidenceDigest: shown.evidenceDigest, confirm: code === 'link-required' ? 'self' : 'self-name-reviewed' } as const;
        void performRead('Confirming these records are yours', capture.request, async (life, attempt) => {
            const first = await readStep(life, capture.request.operationId, () => api.startImport({ ...capture.request, link }, callScope(life)));
            if (identityNow.current !== capture || !capture.opening.belongs()) return;
            if (first.kind !== 'started') {
                if (first.requestDigest !== capture.stop.requestDigest) throw new Error('Your answer no longer matches this import. Start it again.');
                return holdIdentity({ ...capture, stop: first });
            }
            setIdentity(undefined);
            const { answer, life: last } = await readOn(life, attempt, first);
            await finishRead(answer, attempt, last, capture.retryUnreadable);
        }).finally(() => { if (confirmingIdentity.current === capture) confirmingIdentity.current = undefined; });
    };
    // No run stored for this import reads as none; any other failure fails the load.
    const storedRun = (operationId: string, life: SaveOperation) => api.acceptAllStatus(operationId, callScope(life))
        .catch(failure => { if (failure instanceof HttpError && failure.status === 404) return undefined; throw failure; });
    const readFirstChoices = async (operationId: string, life: SaveOperation) => {
        try {
            return await life.step(() => api.acceptances(operationId, callScope(life)));
        } catch (failure) {
            if (isSaveRetired(failure) || !life.belongs() || (failure instanceof HttpError && [401, 403].includes(failure.status))) throw failure;
            return undefined;
        }
    };
    const readEarlierChoices = async (operationId: string, cursor: string | undefined, life: SaveOperation) => {
        const rows: PersonalAcceptance[] = [];
        const requested = new Set<string>();
        let next = cursor;
        while (next && !requested.has(next)) {
            const after = next;
            requested.add(after);
            try {
                const page = await life.step(() => api.acceptances(operationId, callScope(life), after));
                rows.push(...page.acceptances);
                next = page.cursor;
            } catch (failure) {
                if (isSaveRetired(failure) || !life.belongs()) throw failure;
                break;
            }
        }
        return { rows, next };
    };
    const rememberChoices = (operationId: string, first: Awaited<ReturnType<typeof readFirstChoices>>, earlier: PersonalAcceptance[]) => {
        setAcceptances(now => mergeChoiceReceipts(now.filter(row => row.operationId === operationId), first?.acceptances ?? []));
        setEarlierChoices(now => mergeChoiceReceipts(now.filter(row => row.operationId === operationId), earlier));
        if (first) setAcceptanceCursor(first.cursor);
    };
    const retryChoices = (operationId: string, cursor: string | null) => perform('Checking saved choices', async life => {
        const first = cursor === null ? await readFirstChoices(operationId, life) : undefined;
        if (cursor === null && !first) return;
        const earlier = await readEarlierChoices(operationId, cursor ?? first?.cursor, life);
        if (!life.belongs() || reviewNow.current?.operationId !== operationId) return;
        rememberChoices(operationId, first, earlier.rows);
        setUncheckedChoices(earlier.next);
    });
    const loadReview = (operationId: string, cursor?: string) => {
        const loadingResults = allRecordsAdded(runsByImport.get(operationId));
        const loading = loadingResults ? 'Loading import results' : 'Opening import';
        return perform(loading, async life => {
            reviewOpened.current = true;
            setOpeningReview(loading);
            setOpeningPreview(undefined);
            let opening = true;
            try {
                const candidates = life.step(() => api.candidates(operationId, callScope(life), cursor)).then(page => {
                    if (opening && life.belongs() && !loadingResults) setOpeningPreview(page);
                    return page;
                });
                const saved = readFirstChoices(operationId, life).then(async previous => ({
                    previous, earlier: await readEarlierChoices(operationId, previous?.cursor, life),
                }));
                const [page, { previous, earlier }, run] = await Promise.all([
                    candidates, saved, life.step(() => storedRun(operationId, life)),
                ]);
                if (!life.belongs()) return;
                setReview(page); setDecisions({}); setReviewed(false); setOriginal(undefined); setLeaving(undefined);
                rememberChoices(operationId, previous, earlier.rows);
                if (!previous) setAcceptanceCursor(undefined);
                setUncheckedChoices(previous ? earlier.next : null); showRun(operationId, run);
            } finally {
                opening = false;
                if (life.belongs()) {
                    setOpeningReview(undefined);
                    setOpeningPreview(undefined);
                }
            }
        });
    };
    // The server wrote each proved item into the chart, so every list of its kind reads again rather than show its cache.
    const showAcceptance = (stored: PersonalAcceptance) => {
        for (const kind of new Set(stored.items.filter(item => item.phase === 'proved').map(item => item.kind))) noteWrite(kind);
        if (reviewNow.current?.operationId === stored.operationId) {
            setAcceptances(now => now.some(row => row.acceptanceId === stored.acceptanceId && row.rowVersion > stored.rowVersion)
                ? now : [stored, ...now.filter(row => row.acceptanceId !== stored.acceptanceId)]);
            const saved = new Map(stored.items.map(item => [savedChoiceKey(item), item.decision]));
            setDecisions(now => Object.fromEntries(Object.entries(now).filter(([key, decision]) => saved.get(key) !== decision)));
        }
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
        for (const row of knownAcceptances) if (unsettled(row) && !settling.current.has(row.acceptanceId)) settleOn(row);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [knownAcceptances]);
    const accept = (chosen?: Record<string, 'accept' | 'decline'>) => {
        if (!review || (!reviewed && !chosen) || pendingAcceptance) return;
        const items = review.candidates.flatMap(item => {
            const decision = (chosen ?? decisions)[savedChoiceKey(item)];
            return decision && canChoose(item) && (decision === 'decline' || !allergyEntryConflict(item))
                ? [{ sourceIdentity: item.sourceIdentity, sourceEdition: item.sourceEdition, proposalDigest: item.proposalDigest, decision,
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
                if (isImportError(failure, 409, 'decline-chart-write-started')) {
                    setError('A record you chose not to add is already being added or is in your chart. Check this import before saving choices again.');
                    return;
                }
                if (!(failure instanceof HttpError && failure.status >= 500) && !isSaveTimedOut(failure)) throw failure;
                unknown = failure;
            }
            const reader = unknown ? lives.start() : life;
            const stored = await reader.step(() => api.acceptanceStatus(operationId, acceptanceId, callScope(reader))).catch(failure => { throw unknown ?? failure; });
            showAcceptance(stored);
            const settled = () => {
                if (reviewNow.current !== review) return;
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
    const showRun = (operationId: string, run: PersonalAcceptAllRun | undefined) => {
        if (run && run.operationId !== operationId) return;
        setRunCheckFailed(false);
        if (run) reached.current.set(operationId, Math.max(reached.current.get(operationId) ?? 0, decidedOf(run)));
        setRunsByImport(runs => {
            const previous = runs.get(operationId);
            if (run && previous && run.rowVersion < previous.rowVersion) return runs;
            if (!run && !previous) return runs;
            if (run && run.tally.accepted > (previous?.runId === run.runId ? previous.tally.accepted : 0)) {
                for (const kind of CHART_KINDS) noteWrite(kind);
            }
            const updated = new Map(runs);
            if (run) updated.set(operationId, run);
            else updated.delete(operationId);
            return updated;
        });
    };
    // A finished run has decided every record, not added every one: rows, choices and a new run for the rest stay offered.
    const runDone = acceptAll?.state === 'done';
    // A row the run added carries a copy of that same edition; a row without one may simply have been read before it.
    const listBeforeRun = runDone && Boolean(review?.candidates.some(item => !allergiesNotOnFile(item)
        && !item.unavailable && !item.priorCopies.some(copy => copy.sameEdition)));
    // Once every record that can be added is in, the list read before the run has nothing left to decide.
    const allAdded = allRecordsAdded(acceptAll);
    const reviewLabel = (openingReview ? openingReview === 'Loading import results' : allAdded) ? 'Import results' : 'Review records to add';
    const hasChoicesOnPage = Boolean(review?.candidates.some(canChoose));
    const hasRecordsToReview = Boolean(review && (review.cursor || (review.total ?? 0) > review.candidates.length
        || hasChoicesOnPage || (runDone && !allAdded)));
    const offerAll = hasRecordsToReview && !addingAll && !allAdded && !choicesIncomplete && !savedDecline;
    const startAcceptAll = (shown: PersonalCandidates) => {
        if (!offerAll || pendingAcceptanceNow.current) return;
        reviewOpened.current = true;
        setStartingAll(shown);
        void perform('Preparing to add your records', async life => {
            const { operationId } = shown;
            const latest = await readFirstChoices(operationId, life);
            const earlier = await readEarlierChoices(operationId, latest?.cursor, life);
            if (!life.belongs() || reviewNow.current !== shown || pendingAcceptanceNow.current) return;
            if (!latest) {
                setUncheckedChoices(null);
                return;
            }
            rememberChoices(operationId, latest, earlier.rows);
            setUncheckedChoices(earlier.next);
            const checked = mergeChoiceReceipts(knownAcceptances, earlier.rows, latest.acceptances);
            if (earlier.next || hasDeclinedChoice(checked, operationId)) return;
            parked.current.delete(operationId);
            showRun(operationId, await life.step(() => api.acceptAllStart(operationId, { expectedImportVersion: shown.importVersion,
                originalVersionId: shown.originalVersionId, originalSha256: shown.originalSha256 }, callScope(life))));
        }).finally(() => setStartingAll(current => current === shown ? undefined : current));
    };
    const stopAcceptAll = (run: PersonalAcceptAllRun) => perform('Stopping', async life => {
        showRun(run.operationId, await life.step(() => api.acceptAllStop(run.operationId, callScope(life))));
    });
    // A run stopped for a reconnect means the link no longer holds: the connections above read again, so the card offers Connect again.
    const haltedForReconnect = acceptAll?.haltCode === 'reconnect-required' ? acceptAll.runId : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (!haltedForReconnect || !acceptAll) return;
        parked.current.add(acceptAll.operationId);
        for (const row of knownAcceptances) if (row.operationId === acceptAll.operationId) { clearTimeout(settling.current.get(row.acceptanceId)); settling.current.delete(row.acceptanceId); }
        onConnectionChanged?.();
    }, [haltedForReconnect]);
    useEffect(() => {
        if (acceptAll?.state !== 'running') return;
        const timer = setTimeout(() => {
            const reader = lives.start();
            void reader.step(() => api.acceptAllStatus(acceptAll.operationId, callScope(reader)))
                .then(next => { if (reviewNow.current?.operationId === next.operationId) showRun(acceptAll.operationId, next); })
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
    const connected = connections.filter(row => row.status === 'connected');
    const selected = connected.find(row => row.connectionId === connectionId && !row.renewing && row.standing !== 'unknown');
    const offeredTypes = selected ? grantedTypes(selected.grantedScopes) : [];
    const chosenTypes = types.filter(type => offeredTypes.includes(type));
    const heldCode = identity?.stop.kind === 'hold' ? identity.stop.code
        : dobHold && selected ? 'identity-conflict' : undefined;
    // A hold describes the profile that was checked. A retry still asks the source again.
    const checkedBirthDate = dobHold?.profileBirthDate;
    const changedBirthDate = checkedBirthDate && profileBirthDate && checkedBirthDate !== profileBirthDate;
    const holdCode = heldCode === 'identity-conflict' && changedBirthDate ? undefined : heldCode;
    const refusedConnection = refused?.reconnect ? connections.find(row => row.connectionId === refused.connectionId) : undefined;
    const reconnectRefused = Boolean(refusedConnection && refusedConnection.owner === 'Patient/' + patient && canReconnect(refusedConnection, connections));
    const refusalText = refused?.reconnect && !reconnectRefused
        ? (refusedConnection?.status === 'disconnected' ? 'This connection was switched off.' : 'This connection is unavailable.')
            + ' Choose a connected health system or find yours to connect again.'
        : refused?.words;
    const sortedImports = [...imports].sort(newestImportFirst);
    // While a yes is being sent, its progress sits under the button that was pressed, not at the top of the page.
    const reviewShown = identity?.stop.kind === 'review' && identity.request.operationId === pendingImport;
    const confirmingHere = Boolean(busy) && reviewShown && confirmingIdentity.current === identity;
    const previewRecords = openingPreview?.candidates.filter(item => !allergiesNotOnFile(item));
    return <section aria-label="Bring in your records" className="ak-page-body personal-imports">
        {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}{busy && !openingReview && !confirmingHere && !startingHere && <p role="status">{busy}…</p>}
        {holdCode && <p role="alert" ref={identityAlert} tabIndex={-1}>{HOLD_WORDS[holdCode]}</p>}
        {holdCode === 'identity-conflict' && <details>
            <summary>What else can I do?</summary>
            <p>If your date of birth is wrong, correct it in your profile or ask Akashic support. If it is right, ask that health system to correct theirs. If you signed in there as someone else, switch off this connection and connect again with your own account.</p>
        </details>}
        {connected.length > 0 ? <>
        <h2>Bring in records from a connected health system</h2>
        <p>Choose a health system and at least one kind of record. We save the original copy for you to review before you add anything to your chart.</p>
        <p>Imported prescriptions show what the other health system prescribed.</p>
        <label>Health system <select aria-label="Health system" disabled={Boolean(busy)} value={selected ? connectionId : ''} onChange={event => {
            forgetIdentityRetry();
            if (identity?.stop.kind === 'hold') setIdentity(undefined);
            setConnectionId(event.target.value);
            setTypes([]);
            setSupersedes(undefined);
            setRefused(now => now?.checkOperationId ? now : undefined);
        }}>
            <option value="">Choose a health system</option>{connected.map(row => <option key={row.connectionId} value={row.connectionId} disabled={row.renewing || row.standing === 'unknown'}>{row.vendorDisplay} · {row.environmentLabel}</option>)}
        </select></label>
        <fieldset className="personal-imports__kinds" disabled={Boolean(busy)}><legend>Kinds of records to bring in</legend>{offeredTypes.map(type => <label className="personal-imports__kind" key={type}>
            <input type="checkbox" aria-label={'Bring in ' + typeWords(type)} checked={types.includes(type)} onChange={event => setTypes(now => event.target.checked ? [...now, type] : now.filter(value => value !== type))} />{typeWords(type)}
        </label>)}</fieldset>
        {supersedes && <p role="status">This new import replaces an earlier one. The earlier import and its copy are kept.</p>}
        <Button type="button" disabled={Boolean(busy) || !selected || !chosenTypes.length || Boolean(pendingImport)} onClick={start}>Bring in these records</Button>
        </> : connectionsLoaded && !connectionCursor && <p>Connect a health system above to bring in its records.</p>}
        {connectionCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void perform('Loading more connections', async life => {
            const page = await life.step(() => api.connections(callScope(life), connectionCursor));
            setConnections(now => [...now, ...page.connections.filter(row => !now.some(old => old.connectionId === row.connectionId))]); setConnectionCursor(page.cursor);
        })}>Show more health systems</Button>}
        {refused && <div role="alert"><p>{refusalText}</p>
            {refused.reconnect && onReconnect && <Button type="button"
                onClick={() => onReconnect(refused.connectionId, { action: reconnectRefused ? 'connect' : 'find' })}>
                {reconnectRefused ? 'Connect again' : 'Find a health system'}
            </Button>}</div>}
        {reviewShown && identity?.stop.kind === 'review' && <section aria-label="Confirm these records are yours">
            <h3>Confirm these records are yours</h3>
            <p>The other health system has: {factsWords(identity.stop.review.source)}</p>
            <p>Your record here: {factsWords(identity.stop.review.local)}</p>
            {identity.stop.code === 'name-review' && <p>The names differ. Confirm only if both are you.</p>}
            <Button type="button" disabled={Boolean(busy)} onClick={confirmIdentity}>Yes, these records are mine</Button>
            {confirmingHere && <p role="status">{busy}…</p>}
        </section>}
        {pendingImport && identity?.request.operationId !== pendingImport && <p>
            {refused?.checkOperationId !== pendingImport && 'Your import has not finished yet. '}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(pendingImport)}>Check this import</Button>
        </p>}
        {original && <details open ref={originalCopy}><summary>Copy of what was sent</summary>
            {originalLines(original.body).length ? <ul>{originalLines(original.body).map((line, index) => <li key={index}>{line}</li>)}</ul> : <p>No records in this copy.</p>}
            <details><summary>Technical details</summary><pre className="text-xs">{words(original.body)}</pre></details>
        </details>}
        {(review || openingReview) && <section className="personal-imports__review" aria-label={reviewLabel}><h2 ref={reviewHeading} tabIndex={-1}>{reviewLabel}</h2>
            {openingReview ? <>
                <p role="status">{openingPreview ? 'Checking your saved choices and import status…' : `${openingReview}…`}</p>
                {previewRecords && previewRecords.length > 0 && <ul className="ak-card-list" aria-label="Records on this page">
                    {groupConditionCandidates(previewRecords).map(group => {
                        const item = group[0];
                        return <li className="ak-card personal-imports__row" key={savedChoiceKey(item)}>
                            <p><strong>{reviewKindWords(item)}:</strong> {fieldWords(item.kind, item.fields, birthDate)}</p>
                            {group.length > 1 && <p>The other health system sent {group.length} records with the details above.</p>}
                        </li>;
                    })}
                </ul>}
            </> : review && <>
            {startingHere ? <p role="status">Preparing to add your records…</p> : acceptAll && <div role="status">
                {acceptAll.state === 'running' && runCheckFailed && <p>We could not check progress just now, so this may be out of date. Last confirmed {formatDateTime(acceptAll.updatedAt)}. We will try again.</p>}
                <p>{acceptAll.state === 'running' ? (runCheckFailed ? 'Last confirmed: adding all records.' : 'Adding all records. This keeps going if you close this page or sign out.')
                    : acceptAll.state === 'done' ? (leftAfterRun(acceptAll) ? 'Done. Some records were not added; the counts are below.' : `Done. ${ALL_RECORDS_ADDED}`)
                        : acceptAll.state === 'stopped' ? 'Stopped. Records already added stay in your chart; no more are added.'
                            : acceptAll.haltCode === 'reconnect-required' ? 'Stopped because this health system needs to be connected again. Records already added stay in your chart. On this health system above, choose Connect again or Find this health system to connect again. Then choose Bring in these records and add the rest.'
                                : 'Stopped before finishing. Review the records, then start again.'}</p>
                {progressWords(acceptAll, reached.current.get(acceptAll.operationId)) && <p>{progressWords(acceptAll, reached.current.get(acceptAll.operationId))}</p>}
                <p>{tallyWords(acceptAll)}</p>
                {leftOutWords(review.skipped, acceptAll.excluded).map(line => <p key={line}>{line}</p>)}
            </div>}
            {acceptAll?.state === 'running' && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void stopAcceptAll(acceptAll)}>Stop adding records</Button>}
            {!addingAll && (runDone ? !allAdded && <p>{listBeforeRun ? 'Add all records has finished. Refresh this list to see which records are in your chart now.'
                : 'Add all records has finished. Records it added show as already in your chart.'}</p>
                : !choicesIncomplete && (hasChoicesOnPage
                    ? <p>Choose records below and select Save my choices.{offerAll && ' To add records from every page, use Add all records below.'}</p>
                    : review.candidates.length > 0 && <p>There are no more choices to make on this page.{review.cursor && ' Select More records to review to keep going.'}</p>))}
            {uncheckedChoices !== undefined && <div role="status">
                <p>We could not check all saved choices. Retry before making more choices.</p>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void retryChoices(review.operationId, uncheckedChoices)}>Retry checking saved choices</Button>
            </div>}
            {savedDecline && !allAdded && hasChoicesOnPage && <p>Choose the other records one at a time. We will keep your earlier choices.</p>}
            {listBeforeRun && !allAdded && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(review.operationId))}>Refresh this list</Button>}
            <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(review.operationId)}>View the copy we kept</Button>
            {!allAdded && <ul className="ak-card-list">{groupConditionCandidates(review.candidates).map(group => {
                const first = group[0];
                const grouped = group.length > 1;
                const categories = group.map(item => conditionCategoryWords(item.conditionCategory));
                return <li className="ak-card personal-imports__row" key={savedChoiceKey(first)}>
                    {allergiesNotOnFile(first) ? <>
                        <p>{ALLERGY_ENTRY_NOTE}</p>
                        <p>This entry stays in the copy. If an allergy is missing, ask the health system that sent it.</p>
                        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(review.operationId)}>View the source copy</Button>
                    </> : <>
                        <p><strong>{reviewKindWords(first)}:</strong> {fieldWords(first.kind, first.fields, birthDate)}{!grouped && twinNote(review.candidates, first)}</p>
                        {grouped && <p>The other health system sent {group.length} records with the details above.</p>}
                        {group.map((item, index) => {
                            const category = categories[index];
                            const number = `record ${index + 1} of ${group.length}`;
                            const recordLabel = !grouped || (category && categories.filter(label => label === category).length === 1)
                                ? category : category ? `${category} (${number})` : `Record ${index + 1} of ${group.length}`;
                            const key = savedChoiceKey(item);
                            const saved = savedChoices.get(key);
                            const outcome = alreadyInChart(item) && !(saved && confirmedChartChoice(saved))
                                ? 'This record is already in your chart.' : saved && choiceOutcome(saved);
                            const allergyConflict = allergyEntryConflict(item);
                            return <div key={key}>
                                {recordLabel && <p>{recordLabel}</p>}
                                {allergyConflict ? <p>This entry contains conflicting allergy information. Check it with the health system that sent it.</p>
                                    : item.unavailable && <p>On hold: some details are missing. The copy we kept is still available.</p>}
                                {outcome ? <p>{outcome}</p>
                                    : item.priorCopies.length > 0 && <p>An earlier version of this record is already in your chart.</p>}
                                {canChoose(item) && <label>Your choice <select aria-label={'Your choice for ' + reviewKindWords(item) + ': '
                                    + fieldWords(item.kind, item.fields, birthDate) + (recordLabel ? ` (${recordLabel})` : '')}
                                    value={decisions[key] ?? ''} disabled={Boolean(busy)} onChange={event => choose(key, event.target.value)}>
                                    <option value="">Decide later</option><option value="accept" disabled={Boolean(item.unavailable || allergyConflict)}>Add to my chart</option><option value="decline">Do not add</option>
                                </select></label>}
                            </div>;
                        })}
                    </>}
                </li>;
            })}</ul>}
            {!acceptAll && leftOutWords(review.skipped).map(line => <p key={line}>{line}</p>)}
            {!allAdded && (hasChoicesOnPage || offerAll) && <><label className="personal-imports__check"><input type="checkbox" checked={reviewed} disabled={Boolean(busy)} onChange={event => setReviewed(event.target.checked)} />I reviewed these records, where they came from, and what is already in my chart.</label>
            {hasChoicesOnPage && <Button type="button" disabled={Boolean(busy) || !reviewed || !Object.keys(decisions).length || Boolean(pendingAcceptance)} onClick={() => accept()}>Save my choices</Button>}</>}
            {offerAll && <Button type="button" variant="outline" disabled={Boolean(busy) || !reviewed || Boolean(pendingAcceptance)} onClick={() => void startAcceptAll(review)}>{runDone ? 'Try adding the rest again' : 'Add all records'}</Button>}
            {offerAll && !reviewed && <p>To add all records, first tick the box above to say you reviewed them.</p>}
            {offerAll && reviewed && pendingAcceptance && <p>Add all records is available once your saved choices finish.</p>}
            {runDone && Boolean(acceptAll?.tally.accepted) && <Link className="btn btn-blue-ghost" to="/dashboard/patient">View my record</Link>}
            {review.cursor && !allAdded && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(review.operationId, review.cursor))}>More records to review</Button>}
            {leaving && <div role="alert" ref={leavingPrompt}>
                <p>Your choices on this page are not saved yet.</p>
                {!addingAll && <>
                    {!reviewed && <p>To save them, tick the box above to say you reviewed these records.</p>}
                    <Button type="button" disabled={Boolean(busy) || !reviewed || Boolean(pendingAcceptance)} onClick={() => accept()}>Save my choices</Button>
                </>}
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => { const next = leaving; setLeaving(undefined); setDecisions({}); next(); }}>Leave without saving</Button>
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => setLeaving(undefined)}>Stay on this page</Button>
            </div>}
            </>}
        </section>}
        <h2>Past imports</h2>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history()}>Refresh past imports</Button>
        {historyRead && imports.length === 0 && !busy && <p>No past imports yet.</p>}
        <ul className="ak-card-list">{sortedImports.map(row => {
            const paused = row.state === 'reading' && Boolean(row.paused) && !row.sourceReplaced;
            const needsNewImport = paused && earlierSignIn.has(row.operationId);
            const connection = needsNewImport ? connections.find(item => item.connectionId === row.connectionId) : undefined;
            const reconnect = onReconnect && (connection?.status === 'needs-reconnect' || connection?.identity?.action === 'reconnect');
            const needsCheck = refused?.checkOperationId === row.operationId;
            const completed = canCheckChartOutcome(row) && allRecordsAdded(runsByImport.get(row.operationId));
            return <li className="ak-card personal-imports__row" key={row.operationId}>
                <p>{formatDateTime(importDate(row))} · {row.types.map(typeWords).join(', ')}</p>
                {needsNewImport ? <p role="alert">{reconnect
                    ? 'You signed in again. Connect this health system again, then start a new import.'
                    : 'You signed in again. Start a new import to replace this one.'}</p> : <p>{completed ? ALL_RECORDS_ADDED : importStateWords(row)}</p>}
                {row.state === 'refused' && row.refusal && <p>{refusalWords(row.refusal.code)}</p>}
                {paused && !needsNewImport && <p>Reading paused part way. You can pick up where it stopped. <Button type="button" variant="outline" disabled={Boolean(busy) || needsCheck || Boolean(pendingImport && pendingImport !== row.operationId)} onClick={() => continueRead(row)}>Continue reading</Button></p>}
                {!row.sourceReplaced && !NOTHING_READ_STATES.includes(row.state) && <p>{row.original.status === 'attached' ? 'A copy of what was sent is kept.' : 'We are not sure the copy of what was sent was saved.'}</p>}
                {row.supersededBy && <p>Replaced by a newer import. This one is kept for your records.</p>}
                {row.summary && <details><summary>What was read</summary><ul>{readWords(row.summary).map(line => <li key={line}>{line}</li>)}</ul></details>}
                <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void inspectImport(row.operationId)}>Check this import</Button>
                {row.original.status === 'attached' && <>
                    <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void readOriginal(row.operationId)}>View the copy we kept</Button>
                    <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => leaveReview(() => void loadReview(row.operationId))}>{completed ? 'View import results' : 'Open import'}</Button>
                </>}
                {!needsNewImport && row.original.status !== 'attached' && !importSettled(row) && <Button type="button" variant="outline" disabled={Boolean(busy) || needsCheck} onClick={() => void perform('Finishing this import', async life => {
                    await life.step(() => api.resumeImport(row.operationId, row.rowVersion, callScope(life)), true);
                    const next = await life.step(() => api.importStatus(row.operationId, callScope(life))); install(next);
                    setNotice('Checked. The other health system was not contacted again.');
                })}>Finish if it stopped</Button>}
                {reconnect && <Button type="button" onClick={() => onReconnect(row.connectionId)}>Connect again</Button>}
                {!reconnect && !row.sourceReplaced && !row.supersededBy && row.rowVersion > 0 && row.original.status === 'unconfirmed' && ['reading', 'read-unconfirmed', 'original-pending', 'original-unconfirmed'].includes(row.state) && <Button type="button" variant="outline" disabled={Boolean(busy) || needsCheck} onClick={() => { forgetIdentityRetry(); setSupersedes(row); setConnectionId(row.connectionId); setTypes([]); setPendingImport(now => now === row.operationId ? undefined : now); }}>Start a new import to replace this one</Button>}
            </li>;
        })}</ul>
        {historyRestarted && <p role="status">Past imports changed. Showing the newest first.</p>}
        {historyCursor && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void history(historyCursor, sortedImports.at(-1))}>More past imports</Button>}
        {pendingAcceptance && <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={() => void checkAcceptance(pendingAcceptance.operationId, pendingAcceptance.acceptanceId)}>Check your saved choices</Button>}
        {review && <section aria-label="Past choices"><h2>Past choices</h2>
            <p>Each entry shows one batch of saved choices.</p>
            <ul className="ak-card-list">{acceptances.map(row => <li className="ak-card personal-imports__row" key={row.acceptanceId}>
            <p>{formatDateTime(row.at)}</p>
            <ul className="ak-card-list">{choiceSummary(row.items).map(line => <li className="ak-card personal-imports__row" key={line.key}>{line.words}{line.count > 1 ? ` (${line.count})` : ''}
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
            if (reviewNow.current?.operationId !== review.operationId) return;
            setAcceptances(now => mergeChoiceReceipts(now, page.acceptances)); setAcceptanceCursor(page.cursor);
        })}>More past choices</Button>}</section>}
    </section>;
};
export default PersonalImports;
