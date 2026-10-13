import { useCallback, useEffect, useRef, useState } from 'react';
import { useHttpService } from '../../services';
import SandboxSampleSheet from './SandboxSampleSheet';
import RestoreSetupSheet from './RestoreSetupSheet';
import {
    readLifecycle, startSampleData, restoreFromLive, restoreLanding, restoreFinished, restoreRefusedBusy,
    refusalCopy, lastErrorCopy, operationLabel, BUSY_COPY, type SandboxLifecycle,
} from './sandboxLifecycle';
import './SandboxSamplePanel.css';

const BUSY_POLL_MS = 3_000;
const IDLE_POLL_MS = 15_000;
const EMPTY_LEAD = "Try the app with your practice's current setup. Populate sample data to see it in use.";

type SandboxSamplePanelProps = {
    canManage: boolean;
    setupSummary?: string;
    onRestored?: () => void;
};

type Confirming = 'repopulate' | 'restore' | null;

// admin-v2 sandbox dashboard: sample data state, Populate/Repopulate and Restore, and whatever
// operation any coworker has running. Every change is refused or allowed by the server.
const SandboxSamplePanel = ({ canManage, setupSummary, onRestored }: SandboxSamplePanelProps) => {
    const { get, post } = useHttpService();
    const [lifecycle, setLifecycle] = useState<SandboxLifecycle | null>(null);
    const [readFailed, setReadFailed] = useState(false);
    const [confirming, setConfirming] = useState<Confirming>(null);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [restoreExport, setRestoreExport] = useState<string | undefined>(undefined);
    const alive = useRef(true);
    useEffect(() => () => { alive.current = false; }, []);

    const refresh = useCallback(async () => {
        try {
            const next = await readLifecycle((url) => get(url));
            if (!alive.current) return;
            setLifecycle(next);
            setReadFailed(false);
        } catch {
            if (alive.current) setReadFailed(true);
        }
    }, [get]);

    useEffect(() => { void refresh(); }, [refresh]);

    const restoring = !!lifecycle && restoreLanding(lifecycle, restoreExport);
    const busy = !!lifecycle?.operation || restoring;
    useEffect(() => {
        const timer = setTimeout(() => { void refresh(); }, busy ? BUSY_POLL_MS : IDLE_POLL_MS);
        return () => clearTimeout(timer);
    }, [lifecycle, busy, refresh]);

    useEffect(() => {
        if (lifecycle && restoreRefusedBusy(lifecycle, restoreExport)) {
            setError(BUSY_COPY);
            setRestoreExport(undefined);
        }
    }, [lifecycle, restoreExport]);

    useEffect(() => {
        if (lifecycle && restoreFinished(lifecycle, restoreExport)) {
            setRestoreExport(undefined);
            onRestored?.();
        }
    }, [lifecycle, restoreExport, onRestored]);

    const run = async (work: () => Promise<unknown>) => {
        setStarting(true);
        setError(null);
        try {
            await work();
            setConfirming(null);
            await refresh();
        } catch (failure) {
            setError(refusalCopy(failure));
        } finally {
            setStarting(false);
        }
    };

    const populate = (action: 'populate' | 'repopulate') => run(() => startSampleData((url, body) => post(url, body), action));
    const restore = () => run(async () => setRestoreExport(await restoreFromLive((url, body) => post(url, body))));

    if (!lifecycle) {
        return readFailed ? (
            <section className="sbx-seed" aria-label="Sample data">
                <p role="alert" className="ak-field-error">The sandbox sample data could not be read.</p>
                <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void refresh()}>Try again</button>
            </section>
        ) : null;
    }

    const { sample, operation } = lifecycle;
    const ready = sample.state === 'ready';
    const failure = !operation ? lastErrorCopy(lifecycle.lastError) : null;
    const locked = (busy && !operation?.stale) || starting;

    const status = (
        <>
            {(operation || restoring) && (
                <div className="sbx-progress" role="status">
                    <b>{operation ? operationLabel(operation) : 'Restoring setup from live'}</b>
                    {operation && operation.total > 0 && <progress max={operation.total} value={operation.done} />}
                    <span>{operation?.stale ? 'This has stopped responding. An administrator can start it again.' : 'Everyone in this practice sandbox sees this until it finishes.'}</span>
                </div>
            )}
            {failure && <p role="alert" className="ak-field-error">{failure}</p>}
            {error && !confirming && <p role="alert" className="ak-field-error">{error}</p>}
        </>
    );

    const openSheet = (which: Confirming) => { setError(null); setConfirming(which); };

    const sheet = confirming === 'repopulate' ? (
        <SandboxSampleSheet
            title="Repopulate sample data?"
            description="Generate fresh sample records using your sandbox setup."
            points={[
                <><b>This affects everyone in this practice sandbox.</b><span>Coordinate with your coworkers first. Existing sample patients and their appointments, visits, messages and records will be replaced.</span></>,
                <><b>Your sandbox setup stays as you changed it.</b><span>New sample data uses your sandbox locations, practitioners, services and schedules.</span></>,
                <><b>Your live practice is untouched.</b><span>No real patient record is copied into the sandbox.</span></>,
            ]}
            action="Repopulate sample data"
            pending={starting}
            error={error}
            onConfirm={() => void populate('repopulate')}
            onClose={() => setConfirming(null)}
        />
    ) : confirming === 'restore' ? (
        <RestoreSetupSheet pending={starting} error={error} onConfirm={() => void restore()} onClose={() => setConfirming(null)} />
    ) : null;

    if (ready) {
        const counts = sample.counts;
        return (
            <section className="sbx-seed" aria-label="Sample data">
                <div className="sbx-data-head">
                    <p className="sbx-lead">{busy ? 'Sandbox Mode' : <>Sandbox Mode {'\u00b7'} sample patient data is ready</>}</p>
                    <span className="sbx-spacer" />
                    {canManage && (
                        <div className="sbx-data-actions">
                            <button type="button" className="btn btn-blue-ghost" disabled={locked} onClick={() => openSheet('repopulate')}>Repopulate sample data</button>
                            <button type="button" className="btn btn-blue-ghost-sm" disabled={locked} onClick={() => openSheet('restore')}>Restore setup from live</button>
                        </div>
                    )}
                </div>
                {status}
                {counts && (
                    <div className="sbx-facts">
                        <div className="ak-card ak-card--panel"><span className="ak-metric__value">{counts.patients}</span><span className="ak-metric__label">Sample patients</span></div>
                        <div className="ak-card ak-card--panel"><span className="ak-metric__value">{counts.thisWeek}</span><span className="ak-metric__label">Appointments this week</span></div>
                        <div className="ak-card ak-card--panel"><span className="ak-metric__value">{counts.encounters}</span><span className="ak-metric__label">Visits in the last 90 days</span></div>
                    </div>
                )}
                {sheet}
            </section>
        );
    }

    return (
        <section className="sbx-seed" aria-label="Sample data">
            <p className="sbx-lead">Sandbox Mode</p>
            <div className="sbx-seed-empty ak-card">
                <h2 className="ak-section-title">{sample.state === 'partial' ? 'Sample data is incomplete' : 'Sample data has not been added'}</h2>
                <p>{EMPTY_LEAD}</p>
                {setupSummary && <div className="sbx-source"><b>Copied practice setup:</b> {setupSummary}. No real patient information comes across.</div>}
                <p>Your coworkers share this sandbox. An administrator can add sample data for everyone.</p>
                {status}
                {canManage && (
                    <div className="sbx-seed-actions">
                        <button type="button" className="btn btn-green" disabled={locked} onClick={() => void populate('populate')}>Populate sample data</button>
                        <button type="button" className="btn btn-blue-ghost" disabled={locked} onClick={() => openSheet('restore')}>Restore setup from live</button>
                    </div>
                )}
            </div>
            {sheet}
        </section>
    );
};

export default SandboxSamplePanel;
