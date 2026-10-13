import { useEffect, useMemo, useState } from "react";
import type { Attachment } from "fhir/r4";
import { AlertCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { useDiagnosticCatalogue } from "../../../hooks/useDiagnosticCatalogue.ts";
import { useRecordDiagnosticResult } from "../../../hooks/useRecordDiagnosticResult.ts";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import LabReportField from "./RecordDiagnosticResult/LabReportField.tsx";
import "./EnterTestResultDialog.css";
import { measurementsFromCatalogue } from "./RecordDiagnosticResult/measurementsFromCatalogue.ts";

// Saved as preliminary for this test alone; release is a separate act.

export interface TestToResult {
    orderId: string;
    test?: string;
    testCode?: string;
    testCodeSystem?: string;
    patient?: string;
    detail?: string;
    inPanel?: boolean;
}

interface Props {
    order?: TestToResult;
    onClose: () => void;
    onSaved: (state?: string) => void;
}

interface ManualMeasurement {
    name?: string;
    value: string;
    unit: string;
}

const SAVE_FAILED = "Could not save. Your entries are retained; the report and test status have not changed.";

const EnterTestResultDialog = ({ order, onClose, onSaved }: Props) => {
    const { orderables, loading, error, reload } = useDiagnosticCatalogue();
    const recordResult = useRecordDiagnosticResult();
    const defined = useMemo(
        () => measurementsFromCatalogue(order?.test, "laboratory", orderables, order?.testCode, order?.testCodeSystem),
        [order?.test, order?.testCode, orderables, order?.testCodeSystem],
    );
    const [values, setValues] = useState<Record<number, string>>({});
    // Without a catalogue definition each measurement is named, valued and given a unit as reported.
    const [manual, setManual] = useState<ManualMeasurement[]>([{ value: "", unit: "" }]);
    const [report, setReport] = useState<Attachment>();
    const [busy, setBusy] = useState(false);
    const [attaching, setAttaching] = useState(false);
    const [failure, setFailure] = useState<string>();
    // Fixed once the catalogue has answered, so a later read never swaps the rows being entered.
    const [settled, setSettled] = useState<{ fields: NonNullable<typeof defined> }>();
    useEffect(() => {
        if (!settled && !loading && !error) setSettled({ fields: defined ?? [] });
    }, [settled, loading, error, defined]);

    if (!order) return null;

    const fields = settled?.fields ?? [];
    const catalogued = fields.length > 0;
    const manualEntry = Boolean(settled) && !catalogued;
    const nameOf = (row: ManualMeasurement, at: number) => (row.name ?? (at === 0 ? order.test ?? "" : "")).trim();
    const entries = catalogued
        ? fields.map((field, at) => ({ ...(field.code ? { code: field.code } : {}), name: field.name, value: (values[at] ?? "").trim(), unit: field.unit }))
        : !manualEntry ? [] : manual.map((row, at) => ({ name: nameOf(row, at), value: row.value.trim(), unit: row.unit.trim() || undefined }));
    const complete = entries.filter((entry) => entry.name && entry.value);
    // A manual row somebody typed into is finished or removed, never dropped on Save. Untouched rows,
    // including the first row's default name alone, are ignored. A unit is optional.
    const typedInto = (row: ManualMeasurement, at: number) => Boolean(row.value.trim() || row.unit.trim()
        || (row.name?.trim() && !(at === 0 && row.name.trim() === (order.test ?? "").trim())));
    const unfinished = !manualEntry ? [] : manual.map((row, at) => {
        if (!typedInto(row, at)) return undefined;
        if (!entries[at].name) return "Name this measurement, or remove it.";
        return entries[at].value ? undefined : "Enter this measurement's value, or remove it.";
    });
    const held = unfinished.some(Boolean);
    // A panel left part-entered says so; the blank components are unreported, not normal.
    const missing = catalogued && complete.length ? entries.filter((entry) => !entry.value).map((entry) => entry.name) : [];
    const setRow = (at: number, patch: Partial<ManualMeasurement>) =>
        setManual((rows) => rows.map((row, index) => (index === at ? { ...row, ...patch } : row)));

    const submit = async () => {
        if (attaching || held) return;
        setBusy(true);
        setFailure(undefined);
        try {
            const filed = report?.url
                ? { key: report.url, contentType: report.contentType ?? "application/pdf", ...(report.title ? { title: report.title } : {}) }
                : undefined;
            const saved = await recordResult({ orderId: order.orderId, observations: complete, report: filed });
            onSaved(saved.state);
            onClose();
        } catch (error) {
            console.error("Error saving a test result:", error);
            setFailure(relayServerFailure(error, SAVE_FAILED));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Enter this test&apos;s result</DialogTitle>
                    <DialogDescription>{[order.patient ?? "Patient not named", order.test ?? "Test not named"].join(" · ")}</DialogDescription>
                </DialogHeader>
                {order.detail ? <p className="text-sm text-secondary">{order.detail}</p> : null}

                {failure ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{failure}</AlertDescription>
                    </Alert>
                ) : null}

                {!settled ? (
                    error && !loading ? (
                        <Alert variant="destructive">
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription>{error}</AlertDescription>
                            <Button className="btn btn-red-ghost" onClick={() => void reload()}>Try again</Button>
                        </Alert>
                    ) : (
                        <p className="text-sm text-secondary" role="status">Reading this test&apos;s measurements from your catalogue…</p>
                    )
                ) : catalogued ? (
                    <div className="grid gap-3">
                        {fields.map((field, at) => (
                            <div key={`${field.name}-${at}`} className="grid gap-1">
                                <Label htmlFor={`result-value-${at}`}>{field.unit ? `${field.name} (${field.unit})` : field.name}</Label>
                                <Input
                                    id={`result-value-${at}`}
                                    type="number"
                                    step="any"
                                    inputMode="decimal"
                                    value={values[at] ?? ""}
                                    disabled={busy}
                                    onChange={(event) => setValues((prev) => ({ ...prev, [at]: event.target.value }))}
                                />
                            </div>
                        ))}
                    </div>
                ) : (
                    <div className="grid gap-3">
                        <p className="text-sm text-secondary">
                            Your catalogue does not define this test&apos;s measurements. Enter each one as the laboratory
                            reported it; nothing is filled in for you.
                        </p>
                        {manual.map((row, at) => (
                            <div key={at} className="result-measurement">
                                <div className="result-measurement__field">
                                    <Label htmlFor={`result-name-${at}`}>Measurement</Label>
                                    <Input
                                        id={`result-name-${at}`}
                                        value={row.name ?? (at === 0 ? order.test ?? "" : "")}
                                        disabled={busy}
                                        onChange={(event) => setRow(at, { name: event.target.value })}
                                    />
                                </div>
                                <div className="result-measurement__field">
                                    <Label htmlFor={`result-value-${at}`}>Value</Label>
                                    <Input
                                        id={`result-value-${at}`}
                                        type="number"
                                        step="any"
                                        inputMode="decimal"
                                        value={row.value}
                                        disabled={busy}
                                        onChange={(event) => setRow(at, { value: event.target.value })}
                                    />
                                </div>
                                <div className="result-measurement__field">
                                    <Label htmlFor={`result-unit-${at}`}>Unit</Label>
                                    <Input
                                        id={`result-unit-${at}`}
                                        value={row.unit}
                                        disabled={busy}
                                        onChange={(event) => setRow(at, { unit: event.target.value })}
                                    />
                                </div>
                                {manual.length > 1 ? (
                                    <Button
                                        className="btn btn-blue-ghost-sm result-measurement__remove"
                                        aria-label={`Remove measurement ${at + 1}`}
                                        disabled={busy}
                                        onClick={() => setManual((rows) => rows.filter((_, index) => index !== at))}
                                    >
                                        Remove
                                    </Button>
                                ) : null}
                                {unfinished[at] ? <p className="ak-field-error" role="alert">{unfinished[at]}</p> : null}
                            </div>
                        ))}
                        <Button
                            className="btn btn-blue-ghost"
                            disabled={busy}
                            onClick={() => setManual((rows) => [...rows, { name: "", value: "", unit: "" }])}
                        >
                            Add a measurement
                        </Button>
                    </div>
                )}

                {missing.length ? (
                    <p className="text-sm" role="status">
                        {`Not entered: ${missing.join(", ")}. Saved without them, this result is partial.`}
                    </p>
                ) : null}

                <LabReportField orderId={order.orderId} report={report} onChange={setReport} disabled={busy} onAttachingChange={setAttaching} />

                <p className="text-sm text-secondary">
                    {`Saving is preliminary. It does not release this test${order.inPanel ? " or change the other tests in this panel" : ""}.`}
                </p>

                <DialogFooter>
                    <Button className="btn btn-green" disabled={!complete.length || busy || attaching || held} onClick={() => void submit()}>
                        {busy ? "Saving…" : "Save preliminary result"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default EnterTestResultDialog;
