import { useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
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
import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import type { LabConnection } from "../../../../hooks/useLabConnections.ts";
import { lastReadWords, returnWords } from "./labResultReturnWords.ts";
import "./DiagnosticsPage.css";

// Which search parameter limits a laboratory's reports to this practice, and asking the laboratory's
// server what it offers. The answer is recorded by the server later, so asking says only that it was asked.

export type ResultReturnTarget = { connection: LabConnection } | undefined;

interface Props {
    target: ResultReturnTarget;
    /** The list as it is now, so a save or a refresh shows here without reopening. */
    connections: LabConnection[];
    onClose: () => void;
    saveAccountParameter: (id: string, parameter: string | null) => Promise<void>;
    checkResultReturn: (id: string) => Promise<boolean>;
    readResults: (id: string) => Promise<boolean>;
    reload: (quiet?: boolean) => Promise<void> | void;
}

const LabResultReturnDialog = ({ target, connections, onClose, saveAccountParameter, checkResultReturn, readResults, reload }: Props) => {
    const [parameter, setParameter] = useState("");
    const [busy, setBusy] = useState(false);
    const [asked, setAsked] = useState(false);
    const [readAsked, setReadAsked] = useState(false);
    const [error, setError] = useState<string>();

    useEffect(() => {
        setParameter(target?.connection.resultReturn?.accountParameter ?? "");
        setAsked(false);
        setReadAsked(false);
        setError(undefined);
    }, [target]);

    if (!target) return null;

    const connection = connections.find((each) => each.id === target.connection.id) ?? target.connection;
    const id = connection.id as string;
    const stored = connection.resultReturn?.accountParameter ?? "";
    const changed = parameter.trim() !== stored;
    const checkable = connection.active !== false && connection.resultReturn?.state !== "not-applicable";
    // Results are read only from a switched-on laboratory whose last check found everything it needs.
    const readable = connection.active !== false && connection.resultReturn?.ready === true;

    const run = async (act: () => Promise<void>, fallback: string) => {
        setBusy(true);
        setError(undefined);
        try {
            await act();
        } catch (failure) {
            console.error("Error with laboratory result return:", failure);
            setError(relayServerFailure(failure, fallback));
        } finally {
            setBusy(false);
        }
    };

    // A saved parameter has not been asked about yet, so an earlier note about asking no longer applies.
    const save = () => void run(async () => {
        await saveAccountParameter(id, parameter.trim() || null);
        setAsked(false);
    }, "The account parameter was not saved. Please try again.");

    const notAsked = "The laboratory was not asked. Please try again.";
    const check = () => void run(async () => {
        if (await checkResultReturn(id)) setAsked(true);
        else setError(notAsked);
    }, notAsked);

    const notRead = "The laboratory's reports were not asked for. Please try again.";
    const read = () => void run(async () => {
        if (await readResults(id)) setReadAsked(true);
        else setError(notRead);
    }, notRead);

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
            <DialogContent className="diagnostics-editor">
                <DialogHeader>
                    <DialogTitle>Results from {connection.name ?? "this laboratory"}</DialogTitle>
                    <DialogDescription>
                        {returnWords(connection) ?? "Results do not come back over this kind of connection."}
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
                        <Label htmlFor="lab-account-parameter">Account search parameter</Label>
                        <Input
                            id="lab-account-parameter"
                            autoComplete="off"
                            value={parameter}
                            onChange={(e) => setParameter(e.target.value)}
                        />
                    </div>
                    <p className="diagnostics-note">
                        The name the laboratory's FHIR documentation gives the search that limits reports to your
                        account. Saving a different one means the laboratory has to be checked again.
                    </p>
                    {connection.resultReturn?.checkedAt ? (
                        <p className="diagnostics-note">
                            Last checked {new Date(connection.resultReturn.checkedAt).toLocaleString()}.
                        </p>
                    ) : null}
                    {connection.resultReturn?.lastRead ? (
                        <p className="diagnostics-note" data-testid="lab-last-read">{lastReadWords(connection.resultReturn.lastRead)}</p>
                    ) : null}
                    {asked ? (
                        <p className="diagnostics-note" role="status">
                            Asked. The answer shows here once the laboratory has been read.
                        </p>
                    ) : null}
                    {readAsked ? (
                        <p className="diagnostics-note" role="status">
                            Asked for its reports. What it returns is filed on its orders, or listed under Lab results to
                            match when it cannot be matched on its own. Nothing reaches a patient until it is released.
                        </p>
                    ) : null}
                </div>

                <DialogFooter>
                    {asked ? (
                        <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => void reload(true)}>
                            Refresh
                        </Button>
                    ) : null}
                    <Button className="btn btn-blue-ghost" disabled={busy || !checkable || changed} onClick={check}>
                        Check with the laboratory
                    </Button>
                    {readable ? (
                        <Button className="btn btn-blue-ghost" disabled={busy || changed} onClick={read}>
                            Read results now
                        </Button>
                    ) : null}
                    <Button className="btn btn-blue" disabled={busy || !changed} onClick={save}>
                        Save
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default LabResultReturnDialog;
