import { useState } from "react";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../../../components/ui/dialog.tsx";
import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { CheckboxControl } from "../../../components/ui/checkbox-control.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { formatDateTime } from "../../../utils/dateUtils";
import { useDiagnosticResult, type VersionDelivery } from "../../../hooks/useDiagnosticResult.ts";
import { useReturnDiagnosticResult } from "../../../hooks/useReturnDiagnosticResult.ts";
import { openPdfInTab } from "../../../hooks/useSendOutDiagnosticOrder.ts";
import type { DiagnosticOrderQueueRow } from "../../../hooks/useDiagnosticOrderQueue.ts";
import { Identity } from "./QueueOrderDialogs.tsx";

// Delivery is recorded per report version and only on evidence.

interface Props {
    row?: DiagnosticOrderQueueRow;
    onClose: () => void;
    onRecorded: (returned: { version: number; outcome: string; at?: string }) => void;
}

type Attempt = { version: number; outcome: "delivered" | "failed"; at?: string };

// The return route answers a filing that failed with 502 and the attempt it recorded. Only a failed attempt naming its
// version and a readable recorded time counts; any other failure is no answer.
const recordedFailure = (failure: unknown): Attempt | undefined => {
    const { status, body } = (failure ?? {}) as { status?: unknown; body?: unknown };
    if (status !== 502) return undefined;
    const returned = (body as { returned?: { outcome?: unknown; version?: unknown; at?: unknown } } | undefined)?.returned;
    if (returned?.outcome !== "failed" || !Number.isInteger(returned.version) || (returned.version as number) < 0) return undefined;
    if (typeof returned.at !== "string" || Number.isNaN(Date.parse(returned.at))) return undefined;
    return { version: returned.version as number, outcome: "failed", at: returned.at };
};

const ReturnReportDialog = ({ row, onClose, onRecorded }: Props) => {
    const { result, error: readError, loading } = useDiagnosticResult(row?.orderId);
    const { resultPage, recordDelivery, returnAgain } = useReturnDiagnosticResult();
    // The attempt a send again recorded: the version the server returned, its outcome and time. A request that got no
    // answer is shown as failed here but is not given to the row, which keeps the evidence it has.
    const [sentAgain, setSentAgain] = useState<Attempt & { unanswered?: boolean }>();
    const [reference, setReference] = useState("");
    const [verified, setVerified] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [recorded, setRecorded] = useState<VersionDelivery[]>();

    if (!row?.orderId) return null;
    const orderId = row.orderId;
    const recipient = row.fromOutside ?? "the requesting practice";
    // The version the server says it returned, which the opened detail may not have caught up with.
    const version = sentAgain && !sentAgain.unanswered ? sentAgain.version : result?.addenda?.length ?? 0;
    const versions = recorded ?? result?.deliveries;
    const current = versions?.find((each) => each.version === version)?.delivery;
    const original = versions?.find((each) => each.version === 0)?.delivery;
    const akashic = Boolean(row.fromAkashic);
    // A read for another Akashic practice goes back to its order there, like an Akashic lab result.
    const throughAkashic = akashic || Boolean(row.readFor);
    const originalOrder = row.fromAkashic?.theirOrderId ?? row.theirOrderNumber;
    const delivered = current?.outcome === "delivered" || sentAgain?.outcome === "delivered";
    const addendum = version > 0 ? result?.addenda?.[version - 1] : undefined;

    const viewReport = async () => {
        // Opened before the await, while the click still counts as the user's.
        const tab = window.open("", "_blank");
        if (tab) tab.opener = null;
        try {
            openPdfInTab(tab, await resultPage(orderId));
        } catch (failure) {
            tab?.close();
            setError(relayServerFailure(failure, "The report page could not be made."));
        }
    };

    const submit = async () => {
        setBusy(true);
        setError(undefined);
        try {
            const saved = await recordDelivery(orderId, { version, recipient, reference: reference.trim() || undefined });
            setRecorded(saved.deliveries);
        } catch (failure) {
            console.error("Error recording a delivery:", failure);
            setError(relayServerFailure(failure, "The delivery was not recorded. Nothing changed."));
        } finally {
            setBusy(false);
        }
    };

    const sendAgain = async () => {
        setBusy(true);
        setError(undefined);
        try {
            const { returned } = await returnAgain(orderId);
            setSentAgain({
                version: Number.isInteger(returned.version) ? returned.version : version,
                outcome: returned.outcome,
                ...(returned.at ? { at: returned.at } : {}),
            });
        } catch (failure) {
            console.error("Error returning the result again:", failure);
            setSentAgain(recordedFailure(failure) ?? { version, outcome: "failed", unanswered: true });
            setError(relayServerFailure(failure, "The result did not reach the sender. Check the attempt before sending again."));
        } finally {
            setBusy(false);
        }
    };

    // The row takes the recorded state on close, so it stays in view until then.
    const close = () => {
        const attempt = sentAgain?.unanswered ? undefined : sentAgain ?? (recorded && current ? { version, outcome: current.outcome, at: current.at } : undefined);
        if (attempt) onRecorded({ version: attempt.version, outcome: attempt.outcome, ...(attempt.at ? { at: attempt.at } : {}) });
        onClose();
    };

    const title = delivered ? "Delivery recorded" : version > 0 ? "Return the updated report" : "Return released report";
    const problem = error ?? readError;

    return (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) close(); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{version > 0 ? "Updated report" : "Final report"}</DialogDescription>
                </DialogHeader>
                <Identity row={row} detail={[row.accession, row.orderedBy].filter(Boolean).join(" · ")} />

                {problem ? (
                    <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{problem}</AlertDescription>
                    </Alert>
                ) : null}
                {loading ? <p className="text-sm text-secondary">Reading the report…</p> : null}

                <dl className="grid gap-1 text-sm">
                    <div><dt className="text-secondary">Recipient</dt><dd>{recipient}</dd></div>
                    {originalOrder ? (
                        <div><dt className="text-secondary">Original order</dt><dd>{originalOrder}</dd></div>
                    ) : null}
                    <div><dt className="text-secondary">Return method</dt><dd>{throughAkashic ? "Akashic · against the sender’s original order" : "Fax · clinic workflow"}</dd></div>
                    {delivered && current?.reference ? (
                        <div><dt className="text-secondary">Delivery reference</dt><dd>{current.reference}</dd></div>
                    ) : null}
                </dl>

                {version > 0 ? (
                    <div className="grid gap-1 text-sm">
                        <p>{original?.outcome === "delivered" && original.at
                            ? `Original report: delivered ${formatDateTime(original.at)}`
                            : "Original report: delivery not confirmed"}</p>
                        {addendum ? (
                            <p>{[`Addendum: added ${addendum.at ? formatDateTime(addendum.at) : "date not recorded"}`, addendum.by].filter(Boolean).join(" · ")}</p>
                        ) : null}
                        {delivered ? null : (
                            <Alert variant="destructive">
                                <AlertTriangle className="h-4 w-4" />
                                <AlertTitle>Updated report delivery not confirmed</AlertTitle>
                                <AlertDescription>The earlier delivery receipt covers the original report, not this addendum.</AlertDescription>
                            </Alert>
                        )}
                    </div>
                ) : null}

                {!delivered && !error && current?.outcome === "failed" && current.reason ? (
                    <Alert variant="destructive" data-testid="return-not-filed">
                        <AlertTriangle className="h-4 w-4" />
                        <AlertTitle>The last return was not filed</AlertTitle>
                        <AlertDescription>{current.reason.text}</AlertDescription>
                    </Alert>
                ) : null}

                {result?.deliveriesUnavailable ? (
                    <p className="text-sm">Delivery evidence could not be read. Check the existing attempt before sending again.</p>
                ) : null}

                {delivered ? (
                    <p className="text-sm text-secondary">Recipient delivery is recorded, not clinician review.</p>
                ) : akashic ? (
                    <p className="text-sm text-secondary">
                        The return to {recipient} is not confirmed. Returning again files this same result on their
                        order; it never creates a second one.
                    </p>
                ) : (
                    <div className="grid gap-2">
                        <p className="text-sm text-secondary">
                            Review the report and verify the recipient using the practice&apos;s existing fax process. Printing or
                            downloading a report does not confirm delivery.
                        </p>
                        <h4 className="text-sm font-semibold">Record completed delivery</h4>
                        <Label htmlFor="return-reference">Delivery reference</Label>
                        <Input
                            id="return-reference"
                            value={reference}
                            disabled={busy}
                            placeholder="Fax confirmation or delivery reference"
                            onChange={(event) => setReference(event.target.value)}
                        />
                        <CheckboxControl
                            checked={verified}
                            disabled={busy}
                            onChange={setVerified}
                            label="I verified that the report was delivered to the intended recipient."
                        />
                    </div>
                )}

                <DialogFooter>
                    <Button className="btn btn-blue-ghost" onClick={() => void viewReport()}>View report</Button>
                    {delivered ? null : akashic ? (
                        <Button className="btn btn-green" disabled={busy || loading} onClick={() => void sendAgain()}>
                            {busy ? "Returning…" : "Return again"}
                        </Button>
                    ) : (
                        <Button
                            className="btn btn-green"
                            disabled={!verified || busy || loading || Boolean(readError)}
                            onClick={() => void submit()}
                        >
                            {busy ? "Recording…" : "Record delivery"}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default ReturnReportDialog;
