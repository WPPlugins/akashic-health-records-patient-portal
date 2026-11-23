import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { AppSpinner } from '../../../components';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle,
} from '../../../components/ui/alert-dialog';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService.tsx';
import {
    cancelRefusalOf, startRefusalOf, usePracticeMigrationService, KEPT_REASONS,
    type CancelRefusal, type EhrSourceStatus, type KeptReason, type MigrationPatient, type MigrationStatus, type MigrationVendor,
} from '../../../services/PracticeMigrationService.tsx';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
import MigratedPatientCandidates from './MigratedPatientCandidates';
import {
    bringsIn, canStopMigration, KEPT_LABELS, migrationCountLines, migrationStateLabel, notReady, OPERATOR_STEP_LABELS,
    PATIENT_STATE_LABELS, patientCountLines, sourcePatientId, startedOn, stateLabel, STOP_REFUSED, VENDOR_NAMES,
} from './practiceMigration';

// - an EHR as the source of a practice's patients, beside the file upload.
//
// This shows one EHR source, what it still needs, and the import running from it. A source that is not ready says
// so and names what is not set up; it does not fall back to anything. Its writes start an import and stop one, each
// after the person confirms. The patient list is reviewed in the file import's own steps. ZERO WordPress.

const MORE = String.fromCharCode(8230);

/** Thrown by a read whose request has moved on; its caller publishes nothing. */
class ReadRetired extends Error {}

/** One read at a time: a later read, a new viewer or leaving the panel retires the one before it. */
const useReadFence = () => {
    const mounted = useRef(true);
    const generation = useRef(0);
    const inFlight = useRef<AbortController | undefined>(undefined);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; generation.current += 1; inFlight.current?.abort(); };
    }, []);
    return useCallback(() => {
        generation.current += 1;
        inFlight.current?.abort();
        const controller = new AbortController();
        inFlight.current = controller;
        const owner = { generation: generation.current, viewer: viewerEpoch() };
        const current = () => mounted.current && generation.current === owner.generation && viewerEpoch() === owner.viewer;
        const admit = () => { if (!current()) throw new ReadRetired(); };
        return { current, transport: { admit, signal: controller.signal } };
    }, []);
};

type StartProblem = 'not-ready' | 'types-changed' | 'failed';

/** One EHR source of the practice, read when it is chosen and again for each new viewer. */
export const EhrSourcePanel: React.FC<{ vendor: MigrationVendor; onReviewRoster: (batchId: string, opId: string) => void }> = ({ vendor, onReviewRoster }) => {
    const { listSources, startMigration } = usePracticeMigrationService();
    const { canManage } = useStaffPermissionServiceContext();
    const mayManage = canManage('records');
    const begin = useReadFence();
    const [source, setSource] = useState<EhrSourceStatus | null>(null);
    const [failed, setFailed] = useState(false);
    const [opened, setOpened] = useState<string | null>(null);
    // An import started from this screen runs until the next read of the source says otherwise.
    const [startedHere, setStartedHere] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [starting, setStarting] = useState(false);
    const [startProblem, setStartProblem] = useState<StartProblem | null>(null);
    const name = VENDOR_NAMES[vendor];

    const read = useCallback(() => {
        const op = begin();
        setSource(null);
        setFailed(false);
        setOpened(null);
        setStartedHere(false);
        listSources(op.transport).then((list) => {
            if (!op.current()) return;
            const found = list.find((each) => each.vendor === vendor);
            if (!found) { setFailed(true); return; }
            setSource(found);
            // An import already under way is opened, so a person coming back sees where it stands.
            if (found.activeMigration) setOpened(found.activeMigration.opId);
        }, () => {
            // A refused, failed or unreadable list is said, never shown as a source that is not set up.
            if (op.current()) setFailed(true);
        });
    }, [begin, listSources, vendor]);

    useEffect(() => {
        read();
        return onViewerChange(read);
    }, [read]);

    const start = useCallback(() => {
        setConfirming(false);
        if (!source?.activated) return;
        const op = begin();
        setStarting(true);
        setStartProblem(null);
        startMigration(source, op.transport).then((started) => {
            if (op.current()) { setOpened(started.opId); setStartedHere(true); setStarting(false); }
        }, (error: unknown) => {
            if (!op.current()) return;
            setStarting(false);
            const refusal = startRefusalOf(error);
            // One already running is opened; a source that stopped being ready shows what it needs now.
            if (refusal.kind === 'active') { setOpened(refusal.opId); setStartedHere(true); }
            else if (refusal.kind === 'not-ready') { setSource({ ...source, activated: false, missing: refusal.missing }); setStartProblem('not-ready'); }
            else if (refusal.kind === 'types-changed') { setSource({ ...source, types: refusal.types }); setStartProblem('types-changed'); }
            else setStartProblem('failed');
        });
    }, [begin, source, startMigration]);

    return (
        <section className="mt-6" aria-label={'Import from ' + name}>
            {failed && (
                <div className="mt-2">
                    <div role="alert" className="text-sm font-medium text-destructive">We could not check your {name} setup. Please try again.</div>
                    <button type="button" className="btn btn-blue-ghost-sm mt-2" onClick={read}>Try again</button>
                </div>
            )}
            {!failed && !source && <AppSpinner message={'Checking your ' + name + ' setup' + MORE} />}
            {source && (
                <div className="ak-card" data-testid={'ehr-source-' + source.sourceId}>
                    <div className="font-medium text-ink-strong">{name}</div>
                    {source.activated ? (
                        <div className="mt-1 flex items-center gap-2 text-sm text-ink">
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>Ready to import your patients from {name}.</span>
                        </div>
                    ) : (
                        <>
                            <div className="mt-1 flex items-start gap-2 text-sm font-medium text-amber-ink">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                                <span>{notReady(vendor)}</span>
                            </div>
                            <div className="mt-2 text-sm text-muted-foreground">Still to set up:</div>
                            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                                {source.missing.map((step) => <li key={step}>{OPERATOR_STEP_LABELS[step]}</li>)}
                            </ul>
                            <div className="mt-2 text-sm text-muted-foreground">Akashic support sets these up with your practice and {name}. You do not need to do anything here.</div>
                        </>
                    )}
                    {startProblem === 'not-ready' && (
                        <div role="alert" className="mt-2 text-sm font-medium text-destructive">The import did not start, because {name} is not fully set up yet.</div>
                    )}
                    {startProblem === 'types-changed' && (
                        <div role="alert" className="mt-2 text-sm font-medium text-destructive">The import did not start, because the records to bring in from {name} changed. Check them and start again.</div>
                    )}
                    {startProblem === 'failed' && (
                        <div role="alert" className="mt-2 text-sm font-medium text-destructive">The import did not start. Please try again.</div>
                    )}
                    {source.activated && source.types.length === 0 && (
                        <div className="mt-2 text-sm text-muted-foreground">Akashic support has not yet set which records to bring in from {name}.</div>
                    )}
                    {starting && <AppSpinner message={'Starting the import' + MORE} />}
                    {source.activated && source.types.length > 0 && !source.activeMigration && !startedHere && !starting && mayManage && (
                        <button type="button" className="btn btn-blue-sm mt-3" onClick={() => setConfirming(true)}>Import patients from {name}</button>
                    )}
                    {source.activated && !source.activeMigration && !startedHere && !mayManage && (
                        <div className="mt-2 text-sm text-muted-foreground">Ask someone who can manage records to start the import.</div>
                    )}
                </div>
            )}
            {source && source.recentMigrations.some((run) => run.opId !== opened) && (
                <section className="mt-6" aria-label={'Earlier imports from ' + name}>
                    <h3 className="text-base font-semibold text-ink-strong">Earlier imports from {name}</h3>
                    <ul className="mt-2 space-y-2">
                        {source.recentMigrations.filter((run) => run.opId !== opened).map((run) => (
                            <li key={run.opId} className="flex flex-wrap items-center gap-3 text-sm" data-testid={'earlier-import-' + run.opId}>
                                <span className="text-ink">Started {startedOn(run.startedAt)}: {stateLabel(run.state)}</span>
                                <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setOpened(run.opId)}>Open</button>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {opened && <MigrationStatusView opId={opened} mayManage={mayManage} onReviewRoster={onReviewRoster} />}
            <AlertDialog open={confirming} onOpenChange={(open) => { if (!open) setConfirming(false); }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Import patients from {name}?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {bringsIn(source?.types ?? [])} You review the patient list first, and each record before it is added to a chart.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="sm:justify-end">
                        <AlertDialogAction className="btn btn-blue-sm" onClick={start}>Start the import</AlertDialogAction>
                        <AlertDialogCancel className="btn btn-amber-sm">Go back</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </section>
    );
};

/** One import as the server holds it, read on opening and on a press. Stopping is a write, and only after a confirm. */
export const MigrationStatusView: React.FC<{ opId: string; mayManage: boolean; onReviewRoster: (batchId: string, opId: string) => void }> = ({ opId, mayManage, onReviewRoster }) => {
    const { getMigrationStatus, cancelMigration } = usePracticeMigrationService();
    const begin = useReadFence();
    const [status, setStatus] = useState<MigrationStatus | null>(null);
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);
    // The import the open confirm is for; a stop is sent only for that one.
    const [confirmFor, setConfirmFor] = useState<string | null>(null);
    const [refused, setRefused] = useState<CancelRefusal | null>(null);
    const [accessRefresh, setAccessRefresh] = useState(0);
    // A status is shown only for the import it was read for.
    const shown = status?.opId === opId ? status : null;

    const check = useCallback(() => {
        const op = begin();
        setBusy(true);
        setFailed(false);
        setRefused(null);
        getMigrationStatus(opId, op.transport).then((read) => {
            if (op.current()) { setStatus(read); setBusy(false); }
        }, () => {
            if (op.current()) { setStatus(null); setFailed(true); setBusy(false); }
        });
    }, [begin, getMigrationStatus, opId]);

    // Another import is another reader's question: nothing from the last one is kept, and this one is read.
    useEffect(() => {
        setStatus(null); setFailed(false); setConfirmFor(null); setRefused(null);
        check();
        return onViewerChange(check);
    }, [check]);

    // The stop shows only what the server answered. A refused or failed stop clears the status it was based on, so
    // the page never keeps showing an import as running, or as stopping, that the person has not read again.
    const stop = useCallback(() => {
        const target = confirmFor;
        setConfirmFor(null);
        if (target !== opId) return;
        const op = begin();
        setBusy(true);
        setRefused(null);
        cancelMigration(target, op.transport).then((read) => {
            if (op.current()) { setStatus(read); setBusy(false); }
        }, (error: unknown) => {
            if (op.current()) { setStatus(null); setRefused(cancelRefusalOf(error)); setBusy(false); }
        });
    }, [begin, cancelMigration, confirmFor, opId]);

    // Parked for an operator: its step is no longer under way, and nothing on this page can move it on.
    const stalled = shown?.lastError?.code === 'STALLED';
    const rosterBatch = shown?.state === 'roster-review' && !stalled && !shown.roster?.reviewed ? shown.roster?.batchId : undefined;
    return (
        <div className="mt-6">
            <h3 className="text-base font-semibold text-ink-strong">This import</h3>
            {failed && <div role="alert" className="mt-2 text-sm font-medium text-destructive">We could not read this import. Please check again.</div>}
            {refused && <div role="alert" className="mt-2 text-sm font-medium text-destructive">{STOP_REFUSED[refused]}</div>}
            {busy && <AppSpinner message={'Checking this import' + MORE} />}
            {!busy && shown && (
                <>
                    <div className="mt-2 text-lg font-semibold text-ink-strong">{stalled ? 'Needs Akashic support' : migrationStateLabel(shown)}</div>
                    <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
                        {migrationCountLines(shown).map((line) => <li key={line}>{line}</li>)}
                    </ul>
                    {shown.lastError && (
                        <div className="mt-2 text-sm text-muted-foreground">{stalled
                            ? 'This import stopped before it finished. Contact Akashic support to finish it.'
                            : 'The last step ran into a problem. Check again later, or contact Akashic support if it stays.'}</div>
                    )}
                    {rosterBatch && (
                        <div className="mt-3 text-sm text-ink">Your EHR sent its patient list. Check it before any records are brought in.</div>
                    )}
                </>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
                {!busy && rosterBatch && mayManage && (
                    <button type="button" className="btn btn-blue-sm" onClick={() => onReviewRoster(rosterBatch, opId)}>Review the patient list</button>
                )}
                <button type="button" className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => { check(); setAccessRefresh(count => count + 1); }}>Check again</button>
                {!busy && shown && mayManage && !stalled && canStopMigration(shown) && (
                    <button type="button" className="btn btn-red-ghost-sm" onClick={() => setConfirmFor(shown.opId)}>Stop this import</button>
                )}
            </div>
            <AlertDialog open={confirmFor !== null && confirmFor === opId} onOpenChange={(open) => { if (!open) setConfirmFor(null); }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Stop this import?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Akashic stops bringing in records from your EHR. Everything already brought in is kept.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {/* The destructive answer on the left and the way out on the right, as on the other confirms. */}
                    <AlertDialogFooter className="sm:justify-end">
                        <AlertDialogAction className="btn btn-red-sm" onClick={stop}>Stop the import</AlertDialogAction>
                        <AlertDialogCancel className="btn btn-amber-sm">Go back</AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <MigrationPatientsView opId={opId} mayManage={mayManage} accessRefresh={accessRefresh} />
            {shown && (shown.counts.unsupported > 0 || shown.counts.foreign > 0 || (shown.counts.excluded ?? 0) > 0) && <KeptLinesView opId={opId} />}
        </div>
    );
};

/** States whose records can be opened: something was received for the patient. */
const HAS_RECORDS: ReadonlySet<MigrationPatient['state']> = new Set(['retained', 'reviewing', 'filed', 'held-access']);

/**
 * One import's source patients, a page at a time, read on a press. A page that cannot be read is said; the first one
 * is never shown as an empty list, and a later one keeps the patients already read.
 */
export const MigrationPatientsView: React.FC<{ opId: string; mayManage: boolean; accessRefresh?: number }> = ({ opId, mayManage, accessRefresh }) => {
    const { listMigrationPatients } = usePracticeMigrationService();
    const begin = useReadFence();
    const [list, setList] = useState<{ opId: string; items: MigrationPatient[]; after?: string } | null>(null);
    const [failed, setFailed] = useState<'first' | 'more' | 'refresh' | null>(null);
    const [busy, setBusy] = useState(false);
    const [openKey, setOpenKey] = useState<string | null>(null);
    const [checkedAccess, setCheckedAccess] = useState<Map<string, boolean>>(new Map());
    const requested = useRef(false);
    const pagesLoaded = useRef(0);
    const lastRefresh = useRef(accessRefresh);
    const shown = list?.opId === opId ? list : null;

    const forget = useCallback(() => {
        requested.current = false;
        pagesLoaded.current = 0;
        setList(null); setFailed(null); setBusy(false); setOpenKey(null); setCheckedAccess(new Map());
    }, []);
    useEffect(() => { begin(); forget(); }, [opId, begin, forget]);
    useEffect(() => onViewerChange(forget), [forget]);

    const read = useCallback(async (from?: { items: MigrationPatient[]; after: string }) => {
        const op = begin();
        requested.current = true;
        setBusy(true);
        setFailed(null);
        const limit = from ? pagesLoaded.current + 1 : Math.max(1, pagesLoaded.current);
        const items = [...(from?.items ?? [])];
        let after = from?.after;
        let loaded = from ? pagesLoaded.current : 0;
        try {
            do {
                const page = await listMigrationPatients(opId, after, op.transport);
                if (!op.current()) return;
                items.push(...page.items);
                after = page.after;
                loaded += 1;
            } while (after && loaded < limit);
            setList({ opId, items, after });
            pagesLoaded.current = loaded;
        } catch {
            if (!op.current()) return;
            setFailed(from ? 'more' : pagesLoaded.current ? 'refresh' : 'first');
        } finally {
            if (op.current()) setBusy(false);
        }
    }, [begin, listMigrationPatients, opId]);
    useEffect(() => {
        if (lastRefresh.current === accessRefresh) return;
        lastRefresh.current = accessRefresh;
        if (requested.current) {
            setCheckedAccess(new Map());
            void read();
        }
    }, [accessRefresh, read]);
    const showAccess = useCallback((patientKey: string, allowed: boolean) => {
        setCheckedAccess(current => new Map(current).set(patientKey, allowed));
    }, []);
    const more = shown?.after ? () => read({ items: shown.items, after: shown.after as string }) : undefined;

    return (
        <section className="mt-6" aria-label="Patients in this import">
            <h3 className="text-base font-semibold text-ink-strong">Patients in this import</h3>
            {failed === 'first' && (
                <div role="alert" className="mt-2 text-sm font-medium text-destructive">We could not read the patients in this import.</div>
            )}
            {failed === 'more' && (
                <div role="alert" className="mt-2 text-sm font-medium text-destructive">We could not read more patients.</div>
            )}
            {failed === 'refresh' && (
                <div role="alert" className="mt-2 text-sm font-medium text-destructive">We could not refresh the patients in this import.</div>
            )}
            {/* Empty only when nothing more follows: the server may answer an empty page that still has a cursor. */}
            {shown && shown.items.length === 0 && !shown.after && failed !== 'refresh' && (
                <div className="mt-2 text-sm text-muted-foreground">No patients in this import yet.</div>
            )}
            {shown && shown.items.length > 0 && (
                <ul className="ak-card-list mt-3">
                    {shown.items.map((patient) => {
                        const access = checkedAccess.get(patient.key);
                        const state = access !== undefined && HAS_RECORDS.has(patient.state) && patient.state !== 'filed'
                            ? (access ? 'reviewing' : 'held-access') : patient.state;
                        return (
                            <li key={patient.key} className="ak-card" data-testid={'migration-patient-' + patient.key}>
                                <div className="font-medium text-ink-strong">EHR patient {sourcePatientId(patient)}</div>
                                <div className="mt-1 text-sm text-ink">{PATIENT_STATE_LABELS[state]}</div>
                                {patientCountLines(patient).length > 0 && (
                                    <ul className="mt-1 space-y-1 text-sm text-muted-foreground">
                                        {patientCountLines(patient).map((line) => <li key={line}>{line}</li>)}
                                    </ul>
                                )}
                                {patient.failure && <div className="mt-1 text-sm text-muted-foreground">This patient could not be brought in.</div>}
                                {HAS_RECORDS.has(patient.state) && (
                                    <button type="button" className="btn btn-blue-ghost-sm mt-2" onClick={() => setOpenKey(openKey === patient.key ? null : patient.key)}>
                                        {openKey === patient.key ? 'Hide records' : 'Review records'}
                                    </button>
                                )}
                                {openKey === patient.key && <MigratedPatientCandidates opId={opId} patientKey={patient.key} mayDecide={mayManage}
                                    accessRefresh={accessRefresh} onAccessChecked={showAccess} />}
                            </li>
                        );
                    })}
                </ul>
            )}
            {busy && <AppSpinner message={'Reading the patients' + MORE} />}
            <div className="mt-4 flex flex-wrap gap-2">
                {(!shown || failed === 'refresh') && !busy && (
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => read()}>
                        {failed ? 'Try again' : 'Show the patients'}
                    </button>
                )}
                {more && !busy && failed !== 'refresh' && (
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={more}>
                        {failed === 'more' ? 'Try again' : 'Show more patients'}
                    </button>
                )}
            </div>
        </section>
    );
};

/** The lines an import kept as sent instead of filing, counted by why; read on a press, a page at a time. */
export const KeptLinesView: React.FC<{ opId: string }> = ({ opId }) => {
    const { listKeptLines } = usePracticeMigrationService();
    const begin = useReadFence();
    const [counts, setCounts] = useState<Partial<Record<KeptReason, number>> | null>(null);
    const [next, setNext] = useState<string | undefined>();
    const [failed, setFailed] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => { begin(); setCounts(null); setNext(undefined); setFailed(false); setBusy(false); }, [opId, begin]);

    const read = useCallback((after?: string, before?: Partial<Record<KeptReason, number>>) => {
        const op = begin();
        setBusy(true);
        setFailed(false);
        listKeptLines(opId, after, op.transport).then((page) => {
            if (!op.current()) return;
            const total = { ...(before ?? {}) };
            for (const reason of KEPT_REASONS) if (page.counts[reason]) total[reason] = (total[reason] ?? 0) + (page.counts[reason] as number);
            setCounts(total);
            setNext(page.next);
            setBusy(false);
        }, () => {
            if (op.current()) { setFailed(true); setBusy(false); }
        });
    }, [begin, listKeptLines, opId]);

    const lines = counts ? KEPT_REASONS.filter((reason) => counts[reason]).map((reason) => `${counts[reason]} ${KEPT_LABELS[reason]}`) : [];
    return (
        <section className="mt-6" aria-label="Kept as sent">
            <h3 className="text-base font-semibold text-ink-strong">Kept as sent</h3>
            <div className="mt-1 text-sm text-muted-foreground">Some of what your EHR sent was not added to any chart. Akashic keeps it exactly as it was sent.</div>
            {failed && <div role="alert" className="mt-2 text-sm font-medium text-destructive">We could not read what was kept.</div>}
            {counts && lines.length === 0 && !next && <div className="mt-2 text-sm text-muted-foreground">Nothing else was kept.</div>}
            {lines.length > 0 && (
                <ul className="mt-2 space-y-1 text-sm text-muted-foreground">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
            )}
            {busy && <AppSpinner message={'Reading what was kept' + MORE} />}
            <div className="mt-3 flex flex-wrap gap-2">
                {!counts && !busy && <button type="button" className="btn btn-blue-ghost-sm" onClick={() => read()}>{failed ? 'Try again' : 'Show what was kept'}</button>}
                {counts && next && !busy && <button type="button" className="btn btn-blue-ghost-sm" onClick={() => read(next, counts)}>{failed ? 'Try again' : 'Count more'}</button>}
            </div>
        </section>
    );
};
