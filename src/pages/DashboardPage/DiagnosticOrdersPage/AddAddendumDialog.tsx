import { useState } from "react";
import { AlertCircle } from "lucide-react";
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
import { Label } from "../../../components/ui/label.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import { ReportAddenda } from "../../../components/LabReports/ReportAddenda.tsx";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { useAddReportAddendum } from "../../../hooks/useAddReportAddendum.ts";
import { useDiagnosticResult } from "../../../hooks/useDiagnosticResult.ts";
import type { ReportAddendum } from "../../../utils/reportAddendum";
import "./AddAddendumDialog.css";

// SOMETHING SEEN AFTER THE REPORT WAS SIGNED.
//
// IT SAYS THE SIGNED WORDS DO NOT CHANGE, because that is the question somebody has before they type:
// a radiologist who believes this rewrites the report will not use it, and one who believes it does
// and it does not will write as though the first version is gone.
//
// THE QUEUE IS NOT REFRESHED AFTERWARDS, and that is deliberate twice over: an addendum changes
// nothing the row shows, and refreshing from inside an open dialog destroys it -- the queue's load
// raises `loading`, and the screen draws its sections only while that is false.
//
// WHAT IS ALREADY THERE IS SHOWN BEFORE ANYTHING IS TYPED. A second addendum written without seeing
// the first repeats it, and two addenda saying the same thing is a record that reads as though
// somebody found the finding twice.

interface Props {
    orderId?: string;
    test?: string;
    patient?: string;
    onClose: () => void;
    onAdded?: (version: number, returned?: { outcome: string; version: number; at?: string }) => void;
}

const AddAddendumDialog = ({ orderId, test, patient, onClose, onAdded }: Props) => {
    const addAddendum = useAddReportAddendum();
    const { result } = useDiagnosticResult(orderId);

    const [text, setText] = useState("");
    const [added, setAdded] = useState<ReportAddendum[]>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();

    if (!orderId) return null;

    const shown = added ?? result?.addenda;

    const submit = async () => {
        setBusy(true);
        setError(undefined);
        try {
            const saved = await addAddendum(orderId, text);
            // Kept open, showing what is now on the report. An addendum is not a form somebody
            // submits and leaves; it is a thing they want to see landed beside the signed words.
            setAdded(saved.addenda);
            onAdded?.(saved.addenda?.length ?? 0, saved.returned);
            setText("");
        } catch (failure) {
            console.error("Error adding an addendum:", failure);
            setError(relayServerFailure(failure, "That could not be added. Nothing changed."));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
            <DialogContent className="add-addendum-dialog">
                <DialogHeader>
                    <DialogTitle>Add to this report</DialogTitle>
                    <DialogDescription>
                        {test ?? "This result"}
                        {patient ? ` for ${patient}` : ""}
                        {". The signed report does not change; this is added beside it, dated and in "}
                        {"your name."}
                    </DialogDescription>
                </DialogHeader>

                {error ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                ) : null}

                {shown && shown.length > 0 ? (
                    <div className="add-addendum-existing">
                        <ReportAddenda addenda={shown} />
                    </div>
                ) : null}

                <div className="add-addendum-field">
                    <Label htmlFor="addendum-text">What is being added</Label>
                    <Textarea
                        id="addendum-text"
                        value={text}
                        rows={4}
                        disabled={busy}
                        placeholder="What was found or corrected after signing, and what it changes."
                        onChange={(event) => setText(event.target.value)}
                    />
                </div>

                <DialogFooter>
                    <Button className="btn btn-red-ghost" disabled={busy} onClick={onClose}>
                        {added ? "Done" : "Cancel"}
                    </Button>
                    <Button
                        className="btn btn-blue"
                        disabled={!text.trim() || busy}
                        onClick={() => void submit()}
                    >
                        {busy ? "Adding…" : "Add to the report"}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default AddAddendumDialog;
