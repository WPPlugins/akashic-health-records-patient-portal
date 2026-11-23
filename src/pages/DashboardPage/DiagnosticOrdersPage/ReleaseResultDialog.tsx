import { useMemo, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../../components/ui/select.tsx";
import { useDiagnosticPublicationOperation } from "../../../hooks/useDiagnosticPublicationOperation";
import { ActWithdrawn } from "./ActWithdrawn.tsx";
import {
    CRITICAL_FINDING_CHANNELS,
    useReleaseDiagnosticResult,
    type CriticalFindingChannel,
} from "../../../hooks/useReleaseDiagnosticResult.ts";
import { useDiagnosticResult } from "../../../hooks/useDiagnosticResult.ts";
import { useDiagnosticCatalogue } from "../../../hooks/useDiagnosticCatalogue.ts";
import { measurementsFromCatalogue } from "./RecordDiagnosticResult/measurementsFromCatalogue.ts";
import "./ReleaseResultDialog.css";
import { controlRunLine, qualityControlNotice } from "../../../utils/qualityControlNotice";

// Reviewing and releasing one test. The entered values are read back first so nobody signs off a
// value they have not seen, and nothing is releasable until they are. Release makes this test final
// and touches no other test; a critical-finding call goes in the same act and must name somebody.

interface Props {
    orderId?: string;
    test?: string;
    /** The test's code and system, which decide its catalogue components. */
    testCode?: string;
    testCodeSystem?: string;
    patient?: string;
    /** Accession and when it was entered, as the row already says it. */
    detail?: string;
    /** One test of a panel: releasing it leaves the others as they are. */
    inPanel?: boolean;
    /** Where the other tests of the panel stand, each said as a whole clause. */
    siblings?: string[];
    /** A reader signing their own report: the act attributes it to them and sends it to the orderer. */
    signing?: boolean;
    /** Who ordered it, named when signing says where the report goes. */
    orderedBy?: string;
    /** A practice not on Akashic that read the study: the report is released in its name, not the signer's. */
    readBy?: string;
    onClose: () => void;
    /** The state the server set, so the row can move without re-reading a lagging projection. */
    onReleased: (state?: string, returned?: { outcome: string; version?: number; at?: string }) => void;
    /** The caller may no longer make this write: the dialog stays readable and closable, and cannot send. */
    withdrawn?: boolean;
    /** Where the control records are, offered beside a control warning; the dialog closes on the way. */
    onOpenControls?: () => void;
    /** Opens this order's entry, which can finish a saved entry; offered while that entry is still being saved. */
    onCheckEntry?: () => void;
}

const ReleaseResultDialog = ({ orderId, test, testCode, testCodeSystem, patient, detail, inPanel, siblings, signing, orderedBy, readBy, onClose, onReleased, withdrawn, onOpenControls, onCheckEntry }: Props) => {
    const release = useReleaseDiagnosticResult();
    const { result, error: readError, loading, loadMore, entryPending } = useDiagnosticResult(orderId);
    const { orderables } = useDiagnosticCatalogue();
    const defined = useMemo(
        () => measurementsFromCatalogue(test, "laboratory", orderables, testCode, testCodeSystem),
        [test, orderables, testCode, testCodeSystem],
    );
    // A catalogue component with no value is unreported, and releasing does not make it otherwise.
    const unreported = result && !signing
        ? (defined ?? []).map((field) => field.name).filter((name) => !result.measurements.some((m) => m.name === name && m.value))
        : [];

    const [telling, setTelling] = useState(false);
    const [told, setTold] = useState("");
    const [how, setHow] = useState<CriticalFindingChannel>("telephone");
    const [readBack, setReadBack] = useState(false);
    const [note, setNote] = useState("");
    const operation = useDiagnosticPublicationOperation('release', orderId, patient, result, !withdrawn, release, (saved, closed) => {
        onReleased(saved.state, saved.returned);
        if (closed) onClose();
    });
    const { busy, notice: error } = operation;

    if (!orderId) return null;

    // Control runs are a laboratory instrument's; an imaging read has none to show.
    const qcNotice = result && !signing ? qualityControlNotice(result.qualityControl, test) : undefined;
    const qcRun = qcNotice ? controlRunLine(result?.qualityControl) : undefined;

    // Nothing is released unseen, and a call that names nobody is not a record of a call.
    const submittable = operation.available && !operation.pending && (!telling || told.trim().length > 0);

    const submit = async () => {
        await operation.run(telling ? { criticalFinding: { told: told.trim(), how, readBack,
            ...(note.trim() ? { note: note.trim() } : {}) } } : undefined);
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
            <DialogContent className="release-result-dialog">
                <DialogHeader>
                    <DialogTitle>{signing ? "Sign & release" : "Review & release"}</DialogTitle>
                </DialogHeader>

                <div className="release-identity">
                    <strong>{`${patient ?? "Patient not named"} · ${test ?? "Test not named"}`}</strong>
                    {detail ? <span>{detail}</span> : null}
                </div>

                {qcNotice ? (
                    <div className="release-qc" role="status">
                        <p>{qcNotice}</p>
                        {qcRun ? <p className="release-qc-run">{qcRun}</p> : null}
                        {onOpenControls ? (
                            <Button className="btn btn-blue-ghost release-qc-open" disabled={busy} onClick={() => { onClose(); onOpenControls(); }}>
                                Open control records
                            </Button>
                        ) : null}
                    </div>
                ) : null}
                {result?.qualityControl?.outcome === "outside" ? (
                    <p className="release-note">
                        {`Performed by ${result.qualityControl.performer ?? "another laboratory"}. This practice’s quality control does not apply to it.`}
                    </p>
                ) : null}

                {loading ? (
                    <p className="release-note release-loading">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Reading the entered result…
                    </p>
                ) : null}

                {readError ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{readError}</AlertDescription>
                        {entryPending && onCheckEntry ? (
                            <Button className="btn btn-blue-ghost mt-2" onClick={() => { onClose(); onCheckEntry(); }}>
                                Check the entry
                            </Button>
                        ) : null}
                    </Alert>
                ) : null}

                {result ? (result.measurements.length ? (
                    <table className="release-table">
                        <thead>
                            <tr><th>Measurement</th><th>Value</th><th>Unit</th></tr>
                        </thead>
                        <tbody>
                            {result.measurements.map((measurement, index) => (
                                <tr key={`${measurement.name ?? "measurement"}-${index}`}>
                                    <td>{measurement.name ?? "Not named"}</td>
                                    <td>{[measurement.value ?? "Not recorded", measurement.flag].filter(Boolean).join(" ")}</td>
                                    <td>{measurement.unit ?? ""}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : (
                    <p className="release-note">No measurement was entered on this result.</p>
                )) : null}
                {unreported.length ? (
                    <p className="release-note" role="status">
                        {`Not reported: ${unreported.join(", ")}. Releasing makes this result final without them.`}
                    </p>
                ) : null}
                {result?.findings ? <p className="release-findings">{result.findings}</p> : null}
                {result?.impression ? <p className="release-findings"><strong>Impression </strong>{result.impression}</p> : null}

                {inPanel || siblings?.length ? (
                    <p className="release-note">{`This action affects ${test ?? "this test"} only. ${siblings?.length
                        ? `${siblings.join("; ")}.`
                        : "The other tests retain their own state."}`}</p>
                ) : null}

                <DialogDescription className="release-text">
                    {signing && readBy
                        ? "Signing releases this report as read by " + readBy + " and sends it to " + (orderedBy ?? "the clinician who ordered it") + ". It goes onto " + (patient ?? "the patient") + "'s record at the same moment, and they can read it straight away. A signed report is never edited; an addendum goes beside it."
                        : signing
                        ? "Signing attributes this report to you and sends it to " + (orderedBy ?? "the clinician who ordered it") + ". It goes onto " + (patient ?? "the patient") + "'s record at the same moment, and they can read it straight away. A signed report is never edited; an addendum goes beside it."
                        : "This makes the result final and available to the patient. It cannot be undone, and it does not mark it reviewed by the ordering clinician."}
                </DialogDescription>

                {/* Closed until somebody opens it: a form asked every time is answered by habit. */}
                <details className="release-more" open={telling}>
                    <summary onClick={(event) => { event.preventDefault(); if (!busy) setTelling(!telling); }}>
                        Record critical-result communication
                    </summary>
                    {telling ? (
                        <div className="release-form">
                            <div className="release-field">
                                <Label htmlFor="release-told">Who was told</Label>
                                <Input id="release-told" value={told} disabled={busy} onChange={(event) => setTold(event.target.value)} />
                            </div>

                            <div className="release-field">
                                <Label htmlFor="release-how">How</Label>
                                <Select value={how} disabled={busy} onValueChange={(value) => setHow(value as CriticalFindingChannel)}>
                                    <SelectTrigger id="release-how"><SelectValue /></SelectTrigger>
                                    <SelectContent>
                                        {CRITICAL_FINDING_CHANNELS.map((channel) => (
                                            <SelectItem key={channel.value} value={channel.value}>{channel.label}</SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <Label htmlFor="release-readback" className="release-inline release-wide">
                                <input
                                    id="release-readback"
                                    type="checkbox"
                                    checked={readBack}
                                    disabled={busy}
                                    onChange={(event) => setReadBack(event.target.checked)}
                                />
                                They repeated the finding back
                            </Label>
                            <div className="release-field release-wide">
                                <Label htmlFor="release-note">Communication note (optional)</Label>
                                <Textarea id="release-note" value={note} rows={2} disabled={busy} onChange={(event) => setNote(event.target.value)} />
                            </div>
                        </div>
                    ) : null}
                </details>

                {error ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                ) : null}
                {withdrawn ? <ActWithdrawn /> : null}

                <DialogFooter>
                    {operation.earlier.map(status => <Button key={status.operationId} disabled={busy}
                        onClick={() => void operation.run(undefined, status.operationId)}>
                        Check earlier release{status.startedAt ? ` (${new Date(status.startedAt).toLocaleString()})` : ''}
                    </Button>)}
                    {result?.operations?.cursor ? <Button disabled={loading || busy} onClick={loadMore}>
                        Read more saved actions
                    </Button> : null}
                    {operation.pending ? <Button className="btn btn-blue" disabled={busy} onClick={() => void operation.run()}>
                        Check / continue this release
                    </Button> : null}
                    <Button className="btn btn-green" disabled={!submittable || busy || withdrawn} onClick={() => void submit()}>
                        {busy ? (signing ? "Signing…" : "Releasing…") : signing ? "Sign & release" : "Release result"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default ReleaseResultDialog;
