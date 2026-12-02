import { useEffect, useId, useState } from 'react';
import {
    Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '../../../components/ui/dialog';
import { Input } from '../../../components/ui/input';
import { useBillingExportServiceContext, type FinishedVisitChoice } from '../../../services/BillingExportService';
import { formatDateTime, isRealDay } from '../../../utils/dateUtils';
import { describeFetchFailure } from '../../../utils/fetchFailureMessage';
import { viewerEpoch } from '../../../utils/writeThroughHold';

type Props = {
    organizationId: string;
    onClose: () => void;
    onSelect: (visit: FinishedVisitChoice) => void;
    savedVisitIds: ReadonlySet<string>;
    selecting: boolean;
};

export default function FinishedVisitPicker({ organizationId, onClose, onSelect, savedVisitIds, selecting }: Props) {
    const { fetchFinishedVisits } = useBillingExportServiceContext();
    const [start, setStart] = useState(() => new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10));
    const [end, setEnd] = useState(() => new Date().toISOString().slice(0, 10));
    const [attempt, setAttempt] = useState(0);
    const [result, setResult] = useState<{ key: string; visits?: FinishedVisitChoice[]; error?: string }>();
    const id = useId();
    const viewer = viewerEpoch();
    const key = JSON.stringify([organizationId, viewer, start, end, attempt]);
    const rangeValid = isRealDay(start) && isRealDay(end) && start <= end
        && Date.parse(end) - Date.parse(start) <= 30 * 86_400_000;

    useEffect(() => {
        if (!rangeValid) return;
        const controller = new AbortController();
        void fetchFinishedVisits(start, end, organizationId, controller.signal)
            .then((visits) => {
                if (!controller.signal.aborted && viewerEpoch() === viewer) setResult({ key, visits });
            })
            .catch((error) => {
                if (!controller.signal.aborted && viewerEpoch() === viewer) {
                    setResult({ key, error: describeFetchFailure(error, 'Finished visits could not be loaded.') });
                }
            });
        return () => controller.abort();
    }, [fetchFinishedVisits, start, end, organizationId, rangeValid, viewer, key]);

    const displayed = result?.key === key ? result : undefined;
    const visits = displayed?.visits?.filter(({ id: visitId }) => !savedVisitIds.has(visitId));

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="max-h-[85vh] overflow-auto">
                <DialogHeader>
                    <DialogTitle>Bill a finished visit</DialogTitle>
                    <DialogDescription>
                        Choose a finished visit to start an invoice. If you plan to bill insurance, check that the visit record has a diagnosis code.
                    </DialogDescription>
                </DialogHeader>
                <div className="flex flex-wrap items-end gap-2">
                    <label htmlFor={`${id}-start`} className="ak-label">
                        From
                        <Input id={`${id}-start`} type="date" value={start} onChange={(event) => setStart(event.target.value)} />
                    </label>
                    <label htmlFor={`${id}-end`} className="ak-label">
                        Through
                        <Input id={`${id}-end`} type="date" value={end} onChange={(event) => setEnd(event.target.value)} />
                    </label>
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setAttempt((n) => n + 1)} disabled={!rangeValid}>
                        Refresh visits
                    </button>
                </div>
                {!rangeValid ? (
                    <p role="alert" className="ak-field-error">Choose a date range of up to 31 days.</p>
                ) : !displayed ? (
                    <p role="status" className="ak-status-line">Loading finished visits…</p>
                ) : displayed.error ? (
                    <p role="alert" className="ak-notice ak-notice--error">{displayed.error}</p>
                ) : visits?.length ? (
                    <ul className="space-y-2">
                        {visits.map((visit) => (
                            <li key={visit.id}>
                                <button type="button" className="ak-card ak-card--panel w-full text-left" onClick={() => onSelect(visit)} disabled={selecting}>
                                    <span className="block font-semibold">{visit.patientName ?? 'Unknown patient'}</span>
                                    <span>{visit.label} · {formatDateTime(visit.start)}</span>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="ak-empty ak-empty--compact">No unbilled finished visits in this date range.</p>
                )}
                {selecting && <p role="status" className="ak-status-line">Opening invoice…</p>}
            </DialogContent>
        </Dialog>
    );
}
