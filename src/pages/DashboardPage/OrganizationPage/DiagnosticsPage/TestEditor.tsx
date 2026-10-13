import { useEffect, useState } from "react";
import { AlertCircle, Plus, Trash2 } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "../../../../components/ui/dialog.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { Input } from "../../../../components/ui/input.tsx";
import { Label } from "../../../../components/ui/label.tsx";
import { Checkbox } from "../../../../components/ui/checkbox.tsx";
import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import {
    draftFrom,
    draftProblem,
    type AnalyteDraft,
    type EntryQuestionDraft,
    type OrderableDraft,
    type OrderableRow,
} from "../../../../hooks/useDiagnosticCatalogue.ts";
import "./DiagnosticsPage.css";

// Adding a test, editing one, and retiring it -- which is a field on the test rather than a separate
// act, so it is a checkbox here and there is no delete anywhere.
//
// A MEASURED VALUE MUST CARRY A UNIT. Result entry refuses a number with no scale, so a test
// published without one is guaranteed to fail at the bench later. The server holds the same rule,
// because the client is never the boundary; this one exists so somebody learns while still typing.

export type EditorTarget = { mode: "add" } | { mode: "edit"; row: OrderableRow } | undefined;

interface Props {
    target: EditorTarget;
    kinds: ("laboratory" | "imaging")[];
    onClose: () => void;
    addTest: (draft: OrderableDraft) => Promise<void>;
    saveTest: (id: string, draft: OrderableDraft) => Promise<void>;
}

const emptyDraft = (kind: "laboratory" | "imaging"): OrderableDraft => ({
    name: "",
    kind,
    offered: true,
    analytes: [],
    entryQuestions: [],
});

const TestEditor = ({ target, kinds, onClose, addTest, saveTest }: Props) => {
    const [draft, setDraft] = useState<OrderableDraft>(emptyDraft(kinds[0] ?? "laboratory"));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();

    useEffect(() => {
        setDraft(
            target?.mode === "edit" ? draftFrom(target.row) : emptyDraft(kinds[0] ?? "laboratory"),
        );
        setError(undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [target]);

    if (!target) return null;

    const set = (patch: Partial<OrderableDraft>) => setDraft((prev) => ({ ...prev, ...patch }));

    const setQuestion = (index: number, patch: Partial<EntryQuestionDraft>) =>
        setDraft((prev) => ({
            ...prev,
            entryQuestions: (prev.entryQuestions ?? []).map((q, at) =>
                (at === index ? { ...q, ...patch } : q)),
        }));

    const setAnalyte = (index: number, patch: Partial<AnalyteDraft>) =>
        setDraft((prev) => ({
            ...prev,
            analytes: prev.analytes.map((a, at) => (at === index ? { ...a, ...patch } : a)),
        }));

    const numberOrUndefined = (value: string) =>
        (value.trim() === "" ? undefined : Number(value));

    const submit = async () => {
        const problem = draftProblem(draft);
        if (problem) {
            setError(problem);
            return;
        }

        setSaving(true);
        setError(undefined);
        try {
            if (target.mode === "edit") {
                await saveTest(target.row.id as string, draft);
            } else {
                await addTest(draft);
            }
            onClose();
        } catch (err) {
            console.error("Error saving the test:", err);
            setError(relayServerFailure(err, "Could not save this test. Please try again."));
        } finally {
            setSaving(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
            <DialogContent className="diagnostics-editor">
                <DialogHeader>
                    <DialogTitle>
                        {target.mode === "edit" ? "Edit a test" : "Add a test"}
                    </DialogTitle>
                    <DialogDescription>
                        What this test needs from the patient, and what it returns.
                    </DialogDescription>
                </DialogHeader>

                {error ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                ) : null}

                <div className="diagnostics-form">
                    <div className="diagnostics-field">
                        <Label htmlFor="test-name">Name</Label>
                        <Input
                            id="test-name"
                            value={draft.name}
                            onChange={(e) => set({ name: e.target.value })}
                            placeholder="Potassium"
                        />
                    </div>

                    <div className="diagnostics-field-row">
                        <div className="diagnostics-field">
                            <Label htmlFor="test-code">Your code (optional)</Label>
                            <Input
                                id="test-code"
                                value={draft.code ?? ""}
                                onChange={(e) => set({ code: e.target.value })}
                                placeholder="K"
                            />
                        </div>
                        {/* Named for its vocabulary rather than left vague: a code stored without
                            one cannot be matched against an order, which is what left an order
                            with no tube on the bench. */}
                        <div className="diagnostics-field">
                            <Label htmlFor="test-loinc">LOINC code (optional)</Label>
                            <Input
                                id="test-loinc"
                                value={draft.testCode ?? ""}
                                onChange={(e) => set({ testCode: e.target.value })}
                                placeholder="2823-3"
                            />
                        </div>
                    </div>

                    {kinds.length > 1 ? (
                        <div className="diagnostics-field">
                            <span className="diagnostics-field-label">Kind</span>
                            <div className="diagnostics-kind-choice">
                                {kinds.map((kind) => (
                                    <Button
                                        key={kind}
                                        className={draft.kind === kind ? "btn btn-blue" : "btn btn-blue-ghost"}
                                        aria-pressed={draft.kind === kind}
                                        onClick={() => set({ kind })}
                                    >
                                        {kind === "laboratory" ? "Laboratory" : "Imaging"}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {draft.kind === "laboratory" ? (
                        <div className="diagnostics-field-row">
                            <div className="diagnostics-field">
                                <Label htmlFor="test-container">Tube (optional)</Label>
                                <Input
                                    id="test-container"
                                    value={draft.container ?? ""}
                                    onChange={(e) => set({ container: e.target.value })}
                                    placeholder="Green top"
                                />
                            </div>
                            <div className="diagnostics-field">
                                <Label htmlFor="test-volume">Volume (optional)</Label>
                                <Input
                                    id="test-volume"
                                    value={draft.volume ?? ""}
                                    onChange={(e) => set({ volume: e.target.value })}
                                    placeholder="3 mL"
                                />
                            </div>
                        </div>
                    ) : null}

                    {/* WHAT THE LABORATORY ASKS BEFORE THE SAMPLE IS TAKEN, which is not what the
                        test returns. A laboratory refuses a lipid panel with no fasting status, or
                        runs it and reports a number nobody can read correctly. It appears on the
                        accession screen and on the requisition that travels with the specimen. */}
                    <div className="diagnostics-field">
                        <span className="diagnostics-field-label">What it asks first</span>
                        {(draft.entryQuestions ?? []).length === 0 ? (
                            <p className="diagnostics-note">
                                Most tests ask nothing. Add one only where the laboratory needs it
                                &mdash; fasting, last menstrual period, how long a collection ran.
                            </p>
                        ) : null}
                        {(draft.entryQuestions ?? []).map((question, at) => (
                            <div className="diagnostics-analyte" key={`question-${at}`}>
                                <Input
                                    aria-label={`Question ${at + 1} name`}
                                    value={question.name ?? ""}
                                    placeholder="Has the patient fasted?"
                                    onChange={(e) => setQuestion(at, { name: e.target.value })}
                                />
                                <Input
                                    aria-label={`Question ${at + 1} code`}
                                    value={question.code ?? ""}
                                    placeholder="fasting"
                                    onChange={(e) => setQuestion(at, { code: e.target.value })}
                                />
                                <Input
                                    aria-label={`Question ${at + 1} unit`}
                                    value={question.unit ?? ""}
                                    placeholder="unit"
                                    onChange={(e) => setQuestion(at, { unit: e.target.value })}
                                />
                                <span />
                                <Button
                                    className="btn btn-red-ghost"
                                    size="sm"
                                    aria-label={`Remove question ${at + 1}`}
                                    onClick={() => setDraft((prev) => ({
                                        ...prev,
                                        entryQuestions: (prev.entryQuestions ?? [])
                                            .filter((_, i) => i !== at),
                                    }))}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        ))}
                        <Button
                            className="btn btn-blue-ghost"
                            size="sm"
                            onClick={() => setDraft((prev) => ({
                                ...prev,
                                entryQuestions: [
                                    ...(prev.entryQuestions ?? []),
                                    { dataType: "string" },
                                ],
                            }))}
                        >
                            <Plus className="h-4 w-4" />
                            Add a question
                        </Button>
                    </div>

                    <div className="diagnostics-field">
                        <span className="diagnostics-field-label">What it returns</span>
                        {draft.analytes.length === 0 ? (
                            <p className="diagnostics-note">
                                {draft.kind === "imaging"
                                    ? "An imaging report is findings, so it usually returns none."
                                    : "None yet. Give each measured result a unit so the bench does not have to type one."}
                            </p>
                        ) : null}

                        {draft.analytes.map((analyte, index) => (
                            <div className="diagnostics-analyte" key={index}>
                                <Input
                                    aria-label={`Result ${index + 1} name`}
                                    value={analyte.name ?? ""}
                                    onChange={(e) => setAnalyte(index, { name: e.target.value })}
                                    placeholder="Potassium"
                                />
                                <Input
                                    aria-label={`Result ${index + 1} unit`}
                                    value={analyte.unit ?? ""}
                                    onChange={(e) => setAnalyte(index, { unit: e.target.value })}
                                    placeholder="mmol/L"
                                />
                                <Input
                                    aria-label={`Result ${index + 1} low`}
                                    value={analyte.low ?? ""}
                                    onChange={(e) => setAnalyte(index, { low: numberOrUndefined(e.target.value) })}
                                    placeholder="Low"
                                />
                                <Input
                                    aria-label={`Result ${index + 1} high`}
                                    value={analyte.high ?? ""}
                                    onChange={(e) => setAnalyte(index, { high: numberOrUndefined(e.target.value) })}
                                    placeholder="High"
                                />
                                <Button
                                    className="btn btn-blue-ghost"
                                    aria-label={`Remove result ${index + 1}`}
                                    onClick={() => set({
                                        analytes: draft.analytes.filter((_, at) => at !== index),
                                    })}
                                >
                                    <Trash2 className="h-4 w-4" />
                                </Button>
                            </div>
                        ))}

                        <Button
                            className="btn btn-blue-ghost"
                            onClick={() => set({ analytes: [...draft.analytes, { dataType: "Quantity" }] })}
                        >
                            <Plus className="h-4 w-4" />
                            Add a result
                        </Button>
                    </div>

                    <div className="diagnostics-choice">
                        <Checkbox
                            id="test-offered"
                            checked={draft.offered}
                            onCheckedChange={(checked) => set({ offered: checked === true })}
                        />
                        <Label htmlFor="test-offered">
                            This practice offers this test
                        </Label>
                    </div>
                </div>

                <DialogFooter>
                    <Button className="btn btn-blue" disabled={saving} onClick={() => void submit()}>
                        {target.mode === "edit" ? "Save" : "Add test"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default TestEditor;
