import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Button } from "../../../components/ui/button.tsx";
import type { BenchRow } from "../../../hooks/useBench.ts";
import { dayAndTime } from "./benchTime.ts";

interface Props {
    row?: BenchRow;
    onClose: () => void;
    onEnterResult: (row: BenchRow) => void;
    onRecordRefusal: (row: BenchRow) => void;
}

// A tube another laboratory is running: where it went, and the two answers that can come back.
export const OrderDetailsDialog = ({ row, onClose, onEnterResult, onRecordRefusal }: Props) => {
    if (!row) return null;

    const collected = dayAndTime(row.collectedAt);
    const detail = [row.accession, collected ? `Collected ${collected}` : undefined].filter(Boolean).join(" · ");

    return (
        <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
            <DialogContent className="bench-dialog">
                <DialogHeader>
                    <DialogTitle>Order details</DialogTitle>
                </DialogHeader>

                <div className="bench-identity">
                    <strong>{`${row.patientDisplay ?? "Patient not recorded"} · ${row.test ?? "Test not recorded"}`}</strong>
                    {detail ? <span>{detail}</span> : null}
                </div>

                <DialogDescription className="sr-only">Where this order was sent, and what can come back.</DialogDescription>

                <dl className="ak-facts">
                    <div className="ak-facts__item">
                        <dt>Status</dt>
                        <dd>Sent to lab</dd>
                    </div>
                    <div className="ak-facts__item">
                        <dt>Performing laboratory</dt>
                        <dd>{row.sentOut?.laboratory ?? "Not named on the send-out"}</dd>
                    </div>
                </dl>

                <div className="bench-actions">
                    <Button className="btn btn-blue-ghost" onClick={() => onEnterResult(row)}>
                        Enter result
                    </Button>
                    <Button className="btn btn-red-ghost" onClick={() => onRecordRefusal(row)}>
                        Record order refusal
                    </Button>
                </div>
            </DialogContent>
        </Dialog>
    );
};
