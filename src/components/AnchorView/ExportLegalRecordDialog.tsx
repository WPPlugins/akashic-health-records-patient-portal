import { useRef, useState } from 'react';
import type { Bundle } from 'fhir/r4';

import { AnchorTamperedError, useCareViewAnchorServiceContext } from '../../services';
import { downloadBundleJson } from '../../utils/downloadBundleJson';
import { Checkbox } from '../ui/checkbox';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { LegalRecordPrintView } from './LegalRecordPrintView';
import { TamperedBanner } from './TamperedBanner';
import { relayServerFailure } from '../../utils/fetchFailureMessage';

/**
 * Format a Date as a `YYYY-MM-DDTHH:mm` string in the user's LOCAL wall-clock time - the same
 * approach Cap A's "as of" picker uses (`src/components/PatientSnapshot/PatientSnapshot.tsx`).
 * Duplicated (not imported) because that file only has an inline, unexported helper.
 */
function toLocalInputValue(d: Date): string {
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
}

export interface ExportLegalRecordDialogProps {
    open: boolean;
    anchorId: string;
    onClose: () => void;
}

/**
 * The B3 "Export legal record" flow, opened from `AnchorView`'s export button (shared component -
 * surfaces on both the staff and patient sides). Two rendering states:
 *
 * 1. **Form** (Radix `ui/dialog`): a toggle "Also include full record as of" + a date/time picker
 * (disabled until the toggle is on; default = now), and a single primary `btn btn-blue` "Export"
 * action. No Cancel button - the dialog's built-in X close handles cancel.
 * 2. **Success**: once `exportCareViewAnchor` resolves, the JSON download fires immediately AND the
 * signed Bundle is handed to `LegalRecordPrintView`, rendered in a full-screen container -
 * deliberately NOT inside the Radix dialog's centered, max-width-constrained box - so an
 * on-screen review and a browser Print/Save-as-PDF both capture the record itself, not dialog
 * chrome. `LegalRecordPrintView` already renders its own "Print / Save as PDF" and
 * "Download JSON" actions internally (Task 10) - this component only adds the full-screen
 * container + a Close action.
 *
 * A tampered anchor (`AnchorTamperedError`, `code === 'anchor-tampered'`) blocks the export
 * entirely - no download, no print view - and shows the same `TamperedBanner` text `AnchorView`'s
 * read-only integrity banner uses, so the two surfaces never disagree on wording.
 */
export function ExportLegalRecordDialog({ open, anchorId, onClose }: ExportLegalRecordDialogProps) {
    const { exportCareViewAnchor } = useCareViewAnchorServiceContext();

    const [includePointInTime, setIncludePointInTime] = useState(false);
    const [asOfLocal, setAsOfLocal] = useState<string>(() => toLocalInputValue(new Date()));
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [tampered, setTampered] = useState(false);
    const [bundle, setBundle] = useState<Bundle | null>(null);
    /** Set when the user dismisses the dialog while an export is in flight, so a
 * post-close resolution/rejection is a no-op (no unsolicited download, no
 * reopening the full-screen record view). Mirrors the `cancelled`-flag
 * pattern in `AnchorView.tsx`'s resolve effect. */
    const closedRef = useRef(false);

    const nowLocal = toLocalInputValue(new Date());

    const resetState = () => {
        setIncludePointInTime(false);
        setAsOfLocal(toLocalInputValue(new Date()));
        setSubmitting(false);
        setError(null);
        setTampered(false);
        setBundle(null);
    };

    const handleClose = () => {
        // Mark this attempt cancelled BEFORE resetting state, so an in-flight `handleExport`
        // continuation (its `await` may resolve after the dialog is gone) sees the guard and
        // no-ops instead of firing a download or reopening the print view.
        closedRef.current = true;
        resetState();
        onClose();
    };

    const handleExport = async () => {
        // Fresh attempt - clear any stale cancellation from a prior close.
        closedRef.current = false;
        setSubmitting(true);
        setError(null);
        setTampered(false);

        try {
            const asOfIso = includePointInTime ? new Date(asOfLocal).toISOString() : undefined;

            const result = await exportCareViewAnchor(anchorId, {
                includePointInTime,
                asOf: asOfIso,
            });

            // The dialog may have been dismissed while this request was in flight - don't
            // download or surface the record if so.
            if (closedRef.current) return;

            // Court-grade: the JSON is the authoritative artifact - always download it, then hand
            // the same signed Bundle to the human-readable print view.
            downloadBundleJson(result);
            setBundle(result);
        } catch (err: unknown) {
            if (closedRef.current) return;

            // Detect the tampered-anchor discriminant robustly: the error is expected to be an
            // `AnchorTamperedError` instance (checked first), but `code` is also checked directly
            // so the block is correct regardless of prototype chain / build-target transpilation.
            const isTampered =
                err instanceof AnchorTamperedError || (err as { code?: unknown })?.code === 'anchor-tampered';

            if (isTampered) {
                setTampered(true);
            } else {
                setError(relayServerFailure(err, 'The legal record could not be exported.'));
            }
        } finally {
            if (!closedRef.current) setSubmitting(false);
        }
    };

    // Success: full-screen printable record. Intentionally rendered instead of (not inside) the
    // Radix dialog once a signed Bundle comes back.
    if (bundle) {
        return (
            <div className="fixed inset-0 z-50 overflow-y-auto bg-background" data-akashic-legal-print-overlay>
                <div className="no-print flex justify-end gap-2 p-4">
                    <button type="button" className="btn btn-blue" onClick={handleClose}>
                        Close
                    </button>
                </div>
                <LegalRecordPrintView bundle={bundle} />
            </div>
        );
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) handleClose();
            }}
        >
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Export legal record</DialogTitle>
                </DialogHeader>

                <div className="flex items-center gap-2">
                    <Checkbox
                        id="export-legal-record-include-pit"
                        checked={includePointInTime}
                        onCheckedChange={(checked) => setIncludePointInTime(checked === true)}
                        disabled={submitting}
                    />
                    <label
                        htmlFor="export-legal-record-include-pit"
                        className="text-sm font-medium text-foreground"
                    >
                        Also include full record as of
                    </label>
                </div>

                <input
                    id="export-legal-record-as-of"
                    type="datetime-local"
                    aria-label="As of date and time"
                    value={asOfLocal}
                    max={nowLocal}
                    disabled={!includePointInTime || submitting}
                    onChange={(e) => setAsOfLocal(e.target.value)}
                    className="rounded-md border px-2 py-1 text-sm disabled:opacity-50"
                />

                {tampered && <TamperedBanner />}

                {error && <p className="text-sm text-destructive">{error}</p>}

                <div className="flex justify-end">
                    <button
                        type="button"
                        className="btn btn-blue"
                        disabled={submitting || tampered}
                        onClick={() => void handleExport()}
                    >
                        {submitting ? 'Exporting…' : 'Export'}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
}

export default ExportLegalRecordDialog;
