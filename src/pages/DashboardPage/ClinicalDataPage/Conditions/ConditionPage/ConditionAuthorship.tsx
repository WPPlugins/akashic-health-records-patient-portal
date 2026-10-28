import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Condition } from 'fhir/r4';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, SaveRetiredError, type SaveOperation, type SaveTransport } from '../../../../../utils/saveOperation';
import { describeServerRefusal } from '../../../../../utils/serverRefusalMessage';
import {
    classificationOf, readContentAssertion, CONTENT_CLASSES, CONTENT_CLASS_WORDS, type ConditionSource, type ContentClass, type ContentClassResult,
} from '../../../../../utils/conditionContentClass';
import type { SelfReportSource } from '../../../../../utils/selfReport';

const newOperationId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `op-${Date.now()}-${Math.random().toString(16).slice(2)}`);

/**
 * Where this content came from, as the clinician states it. Nothing is chosen for them: an unanswered question keeps
 * the ordinary save, which records no authorship.
 */
export const ConditionSourceQuestion = ({ value, onChange, editing, disabled }: {
    value: ConditionSource | undefined;
    onChange: (value: ConditionSource) => void;
    editing: boolean;
    disabled?: boolean;
}) => (
    <fieldset className="mb-4 rounded-md border border-border p-3" data-testid="condition-source">
        <legend className="px-1 text-sm font-semibold">{editing ? 'Is this change your own entry?' : 'Is this your own entry?'}</legend>
        {(['my-own-entry', 'from-elsewhere'] as const).map((option) => (
            <label key={option} className="flex items-center gap-2 text-sm">
                <input type="radio" name="condition-source" value={option} checked={value === option}
                       onChange={() => onChange(option)} disabled={disabled}/>
                {option === 'my-own-entry'
                    ? (editing ? 'Yes, I made this change myself, here' : 'Yes, I am recording this myself, here')
                    : 'No, it came from another record or person'}
            </label>
        ))}
        {editing && value === undefined && (
            <p className="mt-1 text-xs text-muted-foreground">
                Saving without an answer records an ordinary update: this stops counting as your own entry, and its
                content classification ends.
            </p>
        )}
    </fieldset>
);

/**
 * Where the patient says a new concern comes from. Unanswered, it is saved the ordinary way, with no origin; only their
 * own report is recorded as theirs.
 */
export const PatientConditionSourceQuestion = ({ value, onChange, disabled }: {
    value: SelfReportSource | undefined;
    onChange: (value: SelfReportSource) => void;
    disabled?: boolean;
}) => (
    <fieldset className="mb-4 rounded-md border border-border p-3" data-testid="condition-report-source">
        <legend className="px-1 text-sm font-semibold">Is this your own report?</legend>
        {(['my-own-report', 'from-another-record'] as const).map((option) => (
            <label key={option} className="flex items-center gap-2 text-sm">
                <input type="radio" name="condition-report-source" value={option} checked={value === option}
                       onChange={() => onChange(option)} disabled={disabled}/>
                {option === 'my-own-report' ? 'Yes, I am reporting this myself' : 'No, I copied it from another record'}
            </label>
        ))}
    </fieldset>
);

type Pending = {
    id: string; record: string; subject: string; viewer: string;
    version: string; choice: ContentClass;
};
// Sent identity outlives an editor opening; cached rows cannot authorize a replacement operation.
const pendingWrites = new Map<string, Pending>();
const listeners = new Set<() => void>();
const putPending = (key: string, pending?: Pending) => {
    if (pending) pendingWrites.set(key, pending);
    else pendingWrites.delete(key);
    listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const hasPendingConditionClassification = (condition: Condition, viewerKey: string) =>
    pendingWrites.has(JSON.stringify([condition.id, condition.subject?.reference ?? '', viewerKey]));

type Phase =
    | { kind: 'idle' }
    | { kind: 'sending' }
    | { kind: 'recorded'; version: string; assertionId: string }
    | { kind: 'changed'; message: string }
    | { kind: 'unknown' }
    | { kind: 'refused'; message: string };

export const ConditionContentClassSection = ({ condition, viewerKey, mayClassify, formDirty, classify,
    startOperation, readCurrent, onRecorded, onReload, onBusyChange }: {
    condition: Condition;
    viewerKey: string;
    mayClassify: boolean;
    formDirty: boolean;
    classify: (id: string, version: string, contentClass: ContentClass, operationId: string, transport: SaveTransport) => Promise<ContentClassResult>;
    startOperation: () => SaveOperation;
    readCurrent: (id: string, transport: SaveTransport) => Promise<Condition>;
    onRecorded: (condition: Condition) => void;
    onReload: () => void;
    onBusyChange: (busy: boolean) => void;
}) => {
    const current = classificationOf(condition);
    const subject = condition.subject?.reference ?? '';
    const identity = JSON.stringify([condition.id, subject, viewerKey]);
    const edition = `${identity}|${condition.meta?.versionId}`;
    const boundary = `${edition}|${mayClassify}|${formDirty}`;
    const pending = useSyncExternalStore(subscribe, () => pendingWrites.get(identity));
    const [choice, setChoice] = useState<ContentClass | undefined>(pending?.choice);
    const [phase, setPhase] = useState<Phase>(() => ({ kind: pending ? 'unknown' : 'idle' }));
    const active = useRef<SaveOperation>();
    const live = useRef({ boundary, generation: 0 });
    if (live.current.boundary !== boundary) live.current = { boundary, generation: live.current.generation + 1 };
    const seenIdentity = useRef(identity);
    useEffect(() => {
        if (seenIdentity.current !== identity) {
            seenIdentity.current = identity;
            setChoice(pendingWrites.get(identity)?.choice);
        }
        const assertion = readContentAssertion(condition);
        setPhase(was => was.kind === 'recorded' && was.version === condition.meta?.versionId
            && typeof assertion === 'object' && assertion.assertionId === was.assertionId
            ? was : { kind: pendingWrites.has(identity) ? 'unknown' : 'idle' });
        return () => active.current?.retire();
    }, [boundary]);
    useEffect(() => {
        onBusyChange(phase.kind === 'sending' || Boolean(pending));
        return () => onBusyChange(false);
    }, [phase.kind, pending, onBusyChange]);

    const matches = (record: Condition, attempt: Pending) => {
        const assertion = readContentAssertion(record);
        const [author, organization] = attempt.viewer.split('|');
        return record.resourceType === 'Condition' && record.id === attempt.record
            && record.subject?.reference === attempt.subject && Boolean(record.meta?.versionId)
            && record.meta?.versionId !== attempt.version && typeof assertion === 'object'
            && assertion.assertionId === attempt.id && assertion.class === attempt.choice
            && assertion.sourceVersion === attempt.version && assertion.author === `Practitioner/${author}`
            && assertion.organization === `Organization/${organization}`;
    };
    const send = async () => {
        if (phase.kind === 'sending' || active.current?.belongs() || !condition.id || !condition.meta?.versionId) return;
        const held = pendingWrites.get(identity);
        if (!held && (!choice || !mayClassify || formDirty || phase.kind === 'changed')) return;
        const attempt: Pending = held ?? { id: newOperationId(), record: condition.id, subject,
            viewer: viewerKey, version: condition.meta.versionId, choice: choice! };
        const operation = startOperation();
        active.current?.retire();
        active.current = operation;
        const generation = live.current.generation;
        let sent = false;
        const admit = () => {
            operation.admit();
            if (live.current.generation !== generation) throw new SaveRetiredError();
        };
        const transport: SaveTransport = { signal: operation.transport.signal, admit,
            onSend: () => {
                admit();
                const other = pendingWrites.get(identity);
                if (other && other.id !== attempt.id) throw new SaveRetiredError();
                sent = true;
                putPending(identity, attempt);
            } };
        const publish = (record: Condition) => {
            admit();
            putPending(identity);
            setPhase({ kind: 'recorded', version: record.meta!.versionId!, assertionId: attempt.id });
            onRecorded(record);
        };
        onBusyChange(true);
        setPhase({ kind: 'sending' });
        try {
            if (held) {
                const fresh = await operation.step(() => readCurrent(attempt.record, { signal: transport.signal, admit }));
                admit();
                if (matches(fresh, attempt)) { publish(fresh); return; }
                if (fresh.resourceType !== 'Condition' || fresh.id !== attempt.record || fresh.subject?.reference !== subject
                    || !fresh.meta?.versionId || readContentAssertion(fresh) === 'malformed') {
                    setPhase({ kind: 'unknown' });
                    return;
                }
                if (fresh.meta.versionId !== attempt.version) {
                    putPending(identity);
                    setPhase({ kind: 'changed', message: 'The condition changed. This classification is not confirmed as current. Review the record before classifying again.' });
                    onRecorded(fresh);
                    return;
                }
            }
            if (!mayClassify || (!held && formDirty)) { setPhase({ kind: 'unknown' }); return; }
            // A retry carries the original operation, version and class, after an exact authorized read.
            const result = await operation.step(() => classify(attempt.record, attempt.version, attempt.choice, attempt.id, transport), true);
            admit();
            if (!matches(result.condition, attempt) || result.class !== attempt.choice || result.sourceVersion !== attempt.version
                || result.recordedVersion !== result.condition.meta?.versionId) {
                setPhase(sent || held ? { kind: 'unknown' }
                    : { kind: 'refused', message: 'The classification answer could not be verified.' });
                return;
            }
            publish(result.condition);
        } catch (error) {
            if (isSaveRetired(error) || !operation.belongs() || live.current.generation !== generation) return;
            const failure = error as { status?: number; body?: { message?: string } };
            if (held || (sent && (typeof failure?.status !== 'number' || outcomeUnknown(error) || isSaveTimedOut(error)))) {
                setPhase({ kind: 'unknown' });
            } else if (failure?.status === 409) {
                putPending(identity);
                setPhase({ kind: 'changed', message: failure.body?.message ?? 'This condition changed after you read it. Nothing was recorded.' });
            } else {
                if (sent) putPending(identity);
                setPhase({ kind: 'refused', message: isSaveTimedOut(error)
                    ? 'The classification timed out before it was sent. Your choice is retained. Try again.'
                    : describeServerRefusal(error, 'The classification was not recorded') });
            }
        } finally {
            if (active.current === operation) active.current = undefined;
            if (operation.belongs() && live.current.generation === generation) onBusyChange(pendingWrites.has(identity));
            operation.retire();
        }
    };

    return (
        <section className="mb-4 rounded-md border border-border p-3" data-testid="content-class">
            <h3 className="text-sm font-semibold">Content classification</h3>
            <p className="text-sm" data-testid="content-class-status">
                {current.kind === 'classified'
                    ? `${CONTENT_CLASS_WORDS[current.contentClass].label}: classified from version ${current.sourceVersion}, recorded in version ${current.recordedVersion}.`
                    : current.kind === 'unreadable'
                        ? 'Its classification cannot be read, so it counts as not classified.'
                        : 'Not classified. Nothing about this record is released on a class until its author classifies this version.'}
            </p>
            {!mayClassify && <p className="mt-1 text-xs text-muted-foreground">Only the clinician who recorded this as their own entry here can classify it.</p>}
            {(mayClassify || pending) && (
                <div className="mt-2">
                    {CONTENT_CLASSES.map(option => (
                        <label key={option} className="flex items-start gap-2 text-sm">
                            <input type="radio" name="content-class" value={option} checked={(pending?.choice ?? choice) === option}
                                onChange={() => setChoice(option)} disabled={phase.kind === 'sending' || Boolean(pending)}/>
                            <span>{CONTENT_CLASS_WORDS[option].label}<span className="block text-xs text-muted-foreground">{CONTENT_CLASS_WORDS[option].detail}</span></span>
                        </label>
                    ))}
                    {formDirty && <p className="mt-1 text-xs text-muted-foreground">Save or discard your changes first: a class names the version on record.</p>}
                    <button type="button" className="btn btn-blue-sm mt-2" onClick={() => void send()}
                        disabled={phase.kind === 'sending' || (!pending && (!choice || formDirty || phase.kind === 'changed'))}>
                        {phase.kind === 'sending' ? 'Recording…' : pending ? 'Check again' : 'Record classification'}
                    </button>
                </div>
            )}
            {phase.kind === 'recorded' && <p className="mt-2 text-sm" role="status">Classification recorded.</p>}
            {(phase.kind === 'unknown' || (pending && phase.kind !== 'sending')) && (
                <DismissibleAlert status="warning">We could not tell whether this was recorded. Check again reads the saved record first and retains the original request identity.</DismissibleAlert>
            )}
            {phase.kind === 'changed' && <div role="alert" className="mt-2 text-sm"><p>{phase.message}</p>
                <button type="button" className="btn btn-blue-sm mt-1" onClick={onReload}>Reload record</button></div>}
            {phase.kind === 'refused' && <DismissibleAlert status="error">{phase.message}</DismissibleAlert>}
        </section>
    );
};
