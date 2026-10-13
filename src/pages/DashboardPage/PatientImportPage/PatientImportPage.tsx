import React, { useCallback, useMemo, useState } from 'react';
import { UploadCloud, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { AppHeader, AppSpinner, ScrollableTab } from '../../../components';
import InvitePatientsPanel from './InvitePatientsPanel.tsx';
import {
    usePatientImportService,
    type ColumnMapping, type DryRunResult, type ImportDecision, type CommitResult, type PlannedImportRow,
} from '../../../services/PatientImportService.tsx';
import {
    commitReadiness, rowsNeedingDecision, reRunWarning, commitOutcomeSummary, fieldLabel,
    type ImportStep,
} from './patientImportWizard';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { importButtonLabel } from './importButtonLabel';

// - bringing a practice's existing patients in.
//
// THE REVIEW STEP IS THE FEATURE, NOT A CONFIRMATION SCREEN. Patient identity in Akashic is GLOBAL,
// so an import that just writes rows silently creates duplicates of people who already exist - usually
// as patients of another practice - and those duplicates stay invisible until the patient turns up
// somewhere else with half a history. This page exists to put that reconciliation in front of a human
// while it is still cheap.
//
// ZERO WordPress: Radix `ui/*` + Tailwind + lucide only. No Cancel button - Back navigates steps.

const STEP_LABELS: Array<[ImportStep, string]> = [
    ['upload', 'Choose a file'],
    ['mapping', 'Match the columns'],
    ['review', 'Review'],
    ['done', 'Done'],
];

const PatientImportPage: React.FC = () => {
    const { requestUploadPolicy, uploadFile, dryRun, commit } = usePatientImportService();

    const [step, setStep] = useState<ImportStep>('upload');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [batchId, setBatchId] = useState<string | null>(null);
    const [result, setResult] = useState<DryRunResult | undefined>();
    const [mapping, setMapping] = useState<ColumnMapping>({});
    const [decisions, setDecisions] = useState<Map<number, ImportDecision>>(new Map());
    const [outcome, setOutcome] = useState<CommitResult | null>(null);

    const readiness = useMemo(() => commitReadiness(result, decisions), [result, decisions]);
    const matches = useMemo(() => (result ? rowsNeedingDecision(result) : []), [result]);
    const reRun = useMemo(() => (result ? reRunWarning(result.summary) : undefined), [result]);

    const handleFile = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        // Cleared BEFORE the guard, so re-picking the SAME file after an error still fires `onChange`.
        // Without this a practice who picks a bad file has to pick a different one to try again.
        event.target.value = '';
        if (!file) return;

        setBusy(true);
        setError(null);

        try {
            const policy = await requestUploadPolicy();
            const sent = await uploadFile(policy, file);

            // THREE OUTCOMES, AND THE THIRD IS NOT A FAILURE. A FormData POST is a CORS-simple
            // request, so a missing bucket rule withholds the RESPONSE while S3 stores the object
            // anyway. Telling the practice it failed would send them round the loop uploading their
            // whole patient list again. We do not know - so we go and look.
            if (sent === 'failed') {
                setError('That file could not be uploaded. Please check the file and try again.');
                return;
            }

            setBatchId(policy.batchId);
            const plan = await dryRun(policy.batchId);
            setResult(plan);
            setMapping(plan.mapping);
            setStep('mapping');
        } catch (uploadError) {
            setError(uploadError instanceof Error ? uploadError.message : 'That file could not be read.');
        } finally {
            setBusy(false);
        }
    }, [requestUploadPolicy, uploadFile, dryRun]);

    /** Re-plans under the mapping the practice just confirmed. Still writes nothing. */
    const replan = useCallback(async (next: ColumnMapping) => {
        if (!batchId) return;
        setBusy(true);
        setError(null);
        try {
            const plan = await dryRun(batchId, next);
            setResult(plan);
            // Decisions are cleared: they were made against the previous plan's candidates, and a row
            // number now means something else. Carrying them forward would attach a human's answer to a
            // row they never looked at.
            setDecisions(new Map());
            setStep('review');
        } catch (planError) {
            setError(planError instanceof Error ? planError.message : 'That file could not be read.');
        } finally {
            setBusy(false);
        }
    }, [batchId, dryRun]);

    const handleCommit = useCallback(async () => {
        if (!batchId || !readiness.ready) return;
        setStep('committing');
        setError(null);
        try {
            const committed = await commit(batchId, mapping, [...decisions.values()]);
            setOutcome(committed);
            setStep('done');
        } catch (commitError) {
            setError(relayServerFailure(commitError, 'The import could not be completed.'));
            setStep('review');
        }
    }, [batchId, mapping, decisions, readiness.ready, commit]);

    const decide = (rowNumber: number, action: 'create' | 'link', patientId?: string) => {
        setDecisions((current) => new Map(current).set(rowNumber, { rowNumber, action, patientId }));
    };

    return (
        <div className="h-full">
            <AppHeader showBackButton={true} />
            <ScrollableTab>
                <div className="mx-auto w-full max-w-5xl px-4 py-6 pb-32">
                    <h2 className="text-2xl font-semibold text-ink-strong">Import your patients</h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Upload a patient list from your old system. Nothing is created until you review it and import.
                    </p>

                    <ol className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm" aria-label="Import steps">
                        {STEP_LABELS.map(([value, label], index) => {
                            const current = step === value || (step === 'committing' && value === 'review');
                            return (
                                <li
                                    key={value}
                                    aria-current={current ? 'step' : undefined}
                                    className={current ? 'font-semibold text-ink-strong' : 'text-muted-foreground'}
                                >
                                    {index + 1}. {label}
                                </li>
                            );
                        })}
                    </ol>

                    {error && (
                        <p role="alert" className="mt-4 text-sm font-medium text-destructive">{error}</p>
                    )}

                    {/* A real export takes several seconds, on an otherwise empty page. */}
                    {busy && (
                        <AppSpinner message={step === 'upload' ? 'Reading your file…' : 'Checking what will happen…'} />
                    )}

                    {!busy && step === 'upload' && (
                        <UploadStep onFile={handleFile} />
                    )}

                    {!busy && step === 'mapping' && result && (
                        <MappingStep
                            result={result}
                            mapping={mapping}
                            onChange={setMapping}
                            onContinue={() => void replan(mapping)}
                        />
                    )}

                    {!busy && (step === 'review' || step === 'committing') && result && (
                        <ReviewStep
                            result={result}
                            matches={matches}
                            decisions={decisions}
                            onDecide={decide}
                            reRun={reRun}
                            blockers={readiness.blockers}
                            ready={readiness.ready}
                            committing={step === 'committing'}
                            onBack={() => setStep('mapping')}
                            onCommit={() => void handleCommit()}
                        />
                    )}

                    {step === 'done' && outcome && <DoneStep outcome={outcome} />}
                </div>
            </ScrollableTab>
        </div>
    );
};

const UploadStep: React.FC<{ onFile: (event: React.ChangeEvent<HTMLInputElement>) => void }> = ({ onFile }) => (
    <div className="mt-6">
        <label
            htmlFor="patient-import-file"
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded border border-dashed px-4 py-10 text-center text-sm text-muted-foreground hover:bg-accent"
        >
            <UploadCloud className="h-6 w-6" />
            <span><span className="font-medium text-foreground">Choose a file</span> to upload</span>
            <span className="text-xs">
                A CSV export from your old system. Include your patient ID column if you have one.
            </span>
            <input
                id="patient-import-file"
                type="file"
                accept=".csv,text/csv"
                className="sr-only"
                onChange={onFile}
            />
        </label>

        {/* ⭐ Said BEFORE they upload, not after they commit. A practice that assumes an import creates
            portal accounts will tell a patient their portal is ready and be wrong.

            AND THE FIRST LINE USED TO PROMISE SOMETHING THE PRODUCT REFUSES. It read "Your staff can
            book and chart these patients straight away", and booking one is refused the moment it is
            tried: the Book button is disabled over "Agreements outstanding - <name> has not answered
            Consent to Treat / HIPAA Authorization / HIPAA Privacy."

            That gate is correct and is the 2026-09-02 ruling working - no booking without an answer
            on record, agreed or declined, either way. So the sentence was the wrong half of the pair:
            a panel whose whole job is to say what an import does NOT do was promising the one thing
            it does not do, on the screen a practice reads before uploading its whole patient list.

            It now says what has to happen instead, and names the door - the same ruling's other half,
            that the front desk can attest all three for somebody who agreed on paper, which is what
            keeps the gate from ever preventing care. */}
        <div className="mt-6 rounded border border-border bg-muted/40 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium text-ink-strong">
                <Info className="h-4 w-4" /> What importing does and does not do
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
                <li>Imported patients <strong>cannot sign in</strong> — they have no account until they are invited and register themselves.</li>
                <li>Importing does <strong>not</strong> create clinical authorization. Each patient still has to authorize your practice to hold their record.</li>
                <li>
                    <strong>You cannot book one until the three agreements have an answer.</strong> The
                    patient can answer them in the portal, or your front desk can record their answer
                    for them at check-in.
                </li>
                <li>Including your old system&rsquo;s patient ID lets you safely upload the same file again.</li>
            </ul>
        </div>
    </div>
);

const MappingStep: React.FC<{
    result: DryRunResult;
    mapping: ColumnMapping;
    onChange: (mapping: ColumnMapping) => void;
    onContinue: () => void;
}> = ({ result, mapping, onChange, onContinue }) => {
    const suggestions = result.inferred?.suggestions ?? [];
    const fields = useMemo(() => {
        const known = Object.keys(mapping);
        const suggested = suggestions.map((s) => s.field);
        return [...new Set([...suggested, ...known, ...Object.keys(FIELD_ORDER_FALLBACK)])];
    }, [mapping, suggestions]);

    const confidenceOf = (field: string) => suggestions.find((s) => s.field === field);

    return (
        <div className="mt-6">
            <h2 className="text-lg font-semibold text-ink-strong">Match your columns to ours</h2>
            <p className="mt-1 text-sm text-muted-foreground">
                We have matched what we could. Check anything marked <em>we guessed this</em>.
            </p>

            {/* 🚨 Two columns of the same kind is a QUESTION, never a guess — home phone and mobile phone
                hold the same values, and getting it wrong is the number the practice rings. */}
            {(result.inferred?.ambiguous ?? []).map((choice) => (
                <p key={choice.field} className="mt-3 flex items-start gap-2 text-sm text-amber-ink">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{choice.reason} ({choice.headers.join(' or ')})</span>
                </p>
            ))}

            {result.validation.errors.map((message) => (
                <p key={message} role="alert" className="mt-3 text-sm font-medium text-destructive">{message}</p>
            ))}
            {result.validation.warnings.map((message) => (
                <p key={message} className="mt-3 text-sm text-amber-ink">{message}</p>
            ))}

            <div className="mt-4 overflow-x-auto rounded border border-border">
                <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-muted/50 text-xs uppercase text-muted-foreground">
                        <tr>
                            <th scope="col" className="px-3 py-2 text-left">Our field</th>
                            <th scope="col" className="px-3 py-2 text-left">Your column</th>
                            <th scope="col" className="hidden px-3 py-2 text-left sm:table-cell">How we matched it</th>
                        </tr>
                    </thead>
                    <tbody>
                        {fields.map((field) => {
                            const suggestion = confidenceOf(field);
                            // Drawn twice: as its own column on a laptop, and under the select on a
                            // phone, where a third column squeezes the select to two letters.
                            const reason = suggestion?.confidence === 'likely'
                                ? <span className="text-amber-700">We guessed this — {suggestion.reason}</span>
                                : suggestion?.reason;
                            return (
                                <tr key={field} className="border-t border-border">
                                    <th scope="row" className="px-3 py-2 text-left font-medium text-ink-strong">
                                        {fieldLabel(field)}
                                    </th>
                                    <td className="px-3 py-2">
                                        <select
                                            aria-label={`Column for ${fieldLabel(field)}`}
                                            className="w-full rounded border border-border bg-background px-2 py-1"
                                            value={mapping[field] ?? ''}
                                            onChange={(event) => onChange({
                                                ...mapping,
                                                [field]: event.target.value || undefined,
                                            })}
                                        >
                                            <option value="">Not imported</option>
                                            {result.columns.map((column) => (
                                                <option key={column} value={column}>{column}</option>
                                            ))}
                                        </select>
                                        {reason
                                            ? <p className="mt-1 text-xs text-muted-foreground sm:hidden">{reason}</p>
                                            : null}
                                    </td>
                                    <td className="hidden px-3 py-2 text-xs text-muted-foreground sm:table-cell">
                                        {reason}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <div className="mt-4 flex justify-end">
                <button type="button" className="btn btn-blue" onClick={onContinue}>
                    Continue
                </button>
            </div>
        </div>
    );
};

const ReviewStep: React.FC<{
    result: DryRunResult;
    matches: PlannedImportRow[];
    decisions: Map<number, ImportDecision>;
    onDecide: (rowNumber: number, action: 'create' | 'link', patientId?: string) => void;
    reRun: string | undefined;
    blockers: string[];
    ready: boolean;
    committing: boolean;
    onBack: () => void;
    onCommit: () => void;
}> = ({ result, matches, decisions, onDecide, reRun, blockers, ready, committing, onBack, onCommit }) => (
    <div className="mt-6">
        <h2 className="text-lg font-semibold text-ink-strong">What will happen</h2>

        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {([
                ['New patients', result.summary.create],
                ['Need your decision', result.summary.match],
                ['Already imported', result.summary.alreadyImported],
                ['Cannot be imported', result.summary.error],
            ] as Array<[string, number]>).map(([label, value]) => (
                <div key={label} className="rounded border border-border p-3">
                    <dt className="text-xs uppercase text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold text-ink-strong">{value}</dd>
                </div>
            ))}
        </dl>

        {/* 🚨 The sentence that has to be read BEFORE the button, not discovered afterwards. */}
        {reRun && (
            <p className="mt-4 flex items-start gap-2 text-sm text-amber-ink">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{reRun}</span>
            </p>
        )}

        {matches.length > 0 && (
            <section className="mt-6">
                <h3 className="text-base font-semibold text-ink-strong">
                    Is this someone we already have?
                </h3>
                <p className="mt-1 text-sm text-muted-foreground">
                    These people may already exist — often as a patient of another practice. Adding them again
                    creates a second record that nobody can see is a duplicate.
                </p>

                <ul className="mt-3 space-y-3">
                    {matches.map((row) => {
                        const decision = decisions.get(row.rowNumber);
                        return (
                            <li key={row.rowNumber} className="rounded border border-border p-3">
                                <p className="text-sm font-medium text-ink-strong">
                                    Row {row.rowNumber}
                                    {row.sourceId ? <span className="ml-2 text-muted-foreground">({row.sourceId})</span> : null}
                                </p>
                                <div className="mt-2 flex flex-wrap gap-2">
                                    {(row.candidates ?? []).map((candidate) => (
                                        <button
                                            key={candidate.patientId}
                                            type="button"
                                            aria-pressed={decision?.action === 'link' && decision.patientId === candidate.patientId}
                                            className={
                                                decision?.action === 'link' && decision.patientId === candidate.patientId
                                                    ? 'btn btn-green-sm'
                                                    : 'btn btn-blue-ghost-sm'
                                            }
                                            onClick={() => onDecide(row.rowNumber, 'link', candidate.patientId)}
                                        >
                                            Same person as {candidate.name ?? candidate.patientId}
                                            {candidate.birthDate ? ` (${candidate.birthDate})` : ''}
                                        </button>
                                    ))}
                                    <button
                                        type="button"
                                        aria-pressed={decision?.action === 'create'}
                                        className={decision?.action === 'create' ? 'btn btn-green-sm' : 'btn btn-blue-ghost-sm'}
                                        onClick={() => onDecide(row.rowNumber, 'create')}
                                    >
                                        Not the same — add as new
                                    </button>
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </section>
        )}

        {result.summary.error > 0 && (
            <section className="mt-6">
                <h3 className="text-base font-semibold text-ink-strong">These rows will be left out</h3>
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                    {result.rows.filter((row) => row.outcome === 'error').map((row) => (
                        <li key={row.rowNumber}>Row {row.rowNumber}: {row.reason}</li>
                    ))}
                </ul>
            </section>
        )}

        {/* 🔴 CARD 413 — THIS LIST NEEDED A HEADING OF ITS OWN, because without one it is adopted by
            whatever heading came before it. Landing under "These rows will be left out" it read as
            three more exclusions: "Imported patients cannot sign in", "Importing does not create
            clinical authorization" and "Nothing here is written until you commit" are standing facts
            about the feature, not reasons a row was dropped.
            ⭐ Structurally it was always a separate list; it just had nothing saying so. */}
        {result.limitations.length > 0 && (
            <section className="mt-6 border-t border-border pt-4">
                <h3 className="text-base font-semibold text-ink-strong">What importing does and does not do</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {result.limitations.map((limitation) => <li key={limitation}>{limitation}</li>)}
                </ul>
            </section>
        )}

        {blockers.map((blocker) => (
            <p key={blocker} className="mt-3 text-sm font-medium text-destructive">{blocker}</p>
        ))}

        <div className="mt-6 flex items-center justify-between">
            <button
                type="button"
                className="rounded border px-3 py-1.5 text-sm hover:bg-accent"
                onClick={onBack}
            >
                Back
            </button>
            <button
                type="button"
                className={`btn btn-green ${committing ? 'btn-busy' : ''}`}
                disabled={!ready || committing}
                onClick={onCommit}
            >
                {importButtonLabel(result.summary.create)}
            </button>
        </div>
    </div>
);

const DoneStep: React.FC<{ outcome: CommitResult }> = ({ outcome }) => (
    <div className="mt-6">
        <p className="flex items-center gap-2 text-lg font-semibold text-ink-strong">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            {commitOutcomeSummary(outcome)}
        </p>

        {/* ⛔ Failures are shown, never swallowed. Once they are hidden, "the import succeeded" stops
            being evidence that anybody was actually created. */}
        {outcome.failed.length > 0 && (
            <section className="mt-4">
                <h3 className="text-base font-semibold text-ink-strong">These rows could not be added</h3>
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                    {outcome.failed.map((row) => (
                        <li key={row.rowNumber}>Row {row.rowNumber}: {row.reason}</li>
                    ))}
                </ul>
            </section>
        )}

        {/* ⭐ The chart exists; these are the cells we could not read. Shown with the practice's own
            words, because they know what they meant. */}
        {outcome.questions.length > 0 && (
            <section className="mt-4">
                <h3 className="text-base font-semibold text-ink-strong">Worth checking</h3>
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                    {outcome.questions.map((question) => (
                        <li key={`${question.rowNumber}-${question.field}`}>
                            Row {question.rowNumber}: we could not read &ldquo;{question.value}&rdquo; as
                            a {fieldLabel(question.field).toLowerCase()}
                            {question.ambiguous ? ' — it could be read two ways, so we left it blank' : ''}.
                        </li>
                    ))}
                </ul>
            </section>
        )}

        {/* 🚨 CARD 331 — THE IMPORT DOES NOT END HERE, AND IT MUST NOT END IN "INVITE THEM ALL" EITHER.
            Spencer's sequence: import (useful on its own — the front desk can already find, book and
            bill these people) ⇒ "we can invite these patients once your email domain is set up" ⇒
            invite, staged and throttled. ⭐ The panel renders the domain gate as a NEXT STEP rather
            than a failure: a practice that has just imported 2,000 patients and is shown an error has
            been told its import went wrong, which is false. */}
        <InvitePatientsPanel />
    </div>
);

/** The order the mapping table lists fields in when the file suggested nothing for them. */
const FIELD_ORDER_FALLBACK: Record<string, true> = {
    sourceId: true, mrn: true, ssn: true,
    prefix: true, firstname: true, middlename: true, lastname: true, suffix: true,
    birthDate: true, gender: true, maritalStatus: true, language: true, race: true, ethnicity: true,
    phone: true, phoneHome: true, phoneMobile: true, phoneWork: true, email: true,
    addressLine1: true, addressLine2: true, city: true, state: true, postalCode: true, country: true,
    emergencyContactName: true, emergencyContactPhone: true, emergencyContactRelationship: true,
};

export default PatientImportPage;
