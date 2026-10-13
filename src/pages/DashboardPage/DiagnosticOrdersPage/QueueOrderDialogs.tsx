import { useState } from "react";
import { formatDateTime } from "../../../utils/dateUtils";
import type { Attachment } from "fhir/r4";
import { AlertCircle, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { LabReports } from "../../../components/LabReports/LabReports";
import { ReportAddenda } from "../../../components/LabReports/ReportAddenda";
import type { DiagnosticOrderQueueRow } from "../../../hooks/useDiagnosticOrderQueue.ts";
import { useLabReportsOnOrder } from "../../../hooks/useLabReportsOnOrder.ts";
import { REFUSAL_NEXT_STEPS } from "../../../hooks/useRecordOrderRefusal.ts";
import { useDiagnosticResult } from "../../../hooks/useDiagnosticResult.ts";
import { useReturnDiagnosticResult } from "../../../hooks/useReturnDiagnosticResult.ts";
import { openPdfInTab } from "../../../hooks/useSendOutDiagnosticOrder.ts";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import {
  DIAGNOSTIC_ORDER_STATE_LABELS,
  nextStatesFor,
  type DiagnosticOrderState,
} from "../../../utils/diagnosticOrderQueue.ts";
import { awaitsSpecimen, deliveryLine, isAwaitingResult, returnLine, stateLabel } from "./queueLines.ts";
import { useStaffPermissionServiceContext } from "../../../services";
import "../BenchPage/BenchPage.css";
import "./ReleaseResultDialog.css";
import "./RecordRefusalDialog.css";

const CRITICAL_CHANNEL: Record<string, string> = { telephone: "by telephone", "in-person": "in person", "secure-message": "by secure message" };

const refusalNextStep = (id?: string) => REFUSAL_NEXT_STEPS.find((step) => step.id === id)?.label;

// The queue lists each order once with one next step; everything else that can be done to an
// order lives here, with the order it belongs to.

const identity = (row: DiagnosticOrderQueueRow) =>
  `${row.patientDisplay ?? "Patient not named"} · ${row.test ?? "Test not named"}`;

export const Identity = ({ row, detail }: { row: DiagnosticOrderQueueRow; detail?: string }) => (
  <div className="bench-identity">
    <strong>{identity(row)}</strong>
    {detail ? <span>{detail}</span> : null}
  </div>
);

export const Fact = ({ term, children, hint }: { term: string; children: React.ReactNode; hint?: string }) => (
  <div className="ak-facts__item">
    <dt>{term}</dt>
    <dd>{children}</dd>
    {hint ? <dd className="ak-field-help">{hint}</dd> : null}
  </div>
);

const fromLine = (row: DiagnosticOrderQueueRow) =>
  row.fromAkashic
    ? [`From ${row.fromOutside ?? "the sending practice"}`, row.fromAkashic.orderedBy, `Sender’s order ${row.fromAkashic.theirOrderId}`]
        .filter(Boolean)
        .join(" · ")
    : row.fromOutside && row.theirOrderNumber
      ? `From ${row.fromOutside} · Sender’s order ${row.theirOrderNumber}`
      : undefined;

/** The laboratory report is fetched when somebody asks for it, not with the order. */
const useReportOnDemand = (orderId?: string) => {
  const readLabReports = useLabReportsOnOrder();
  // Keyed to the order, so a report read on one order is never shown on the next one opened.
  const [shown, setShown] = useState<{ orderId: string; reports: Attachment[] }>();
  const [failed, setFailed] = useState<{ orderId: string; message: string }>();
  const [reading, setReading] = useState(false);
  const reports = orderId && shown?.orderId === orderId ? shown.reports : undefined;
  const error = orderId && failed?.orderId === orderId ? failed.message : undefined;

  const toggle = async () => {
    if (!orderId) return;
    if (reports) { setShown(undefined); return; }
    setReading(true);
    setFailed(undefined);
    try {
      const found = await readLabReports(orderId);
      setShown({ orderId, reports: found.reports ?? [] });
    } catch (failure) {
      console.error("Error reading the lab reports on an order:", failure);
      setFailed({ orderId, message: relayServerFailure(failure, "Could not open the report just now.") });
    } finally {
      setReading(false);
    }
  };

  return { reports, error, reading, toggle };
};

type ReportOnDemand = ReturnType<typeof useReportOnDemand>;

const ReportButton = ({ report }: { report: ReportOnDemand }) => (
  <Button className="btn btn-blue-ghost" disabled={report.reading} onClick={() => void report.toggle()}>
    {report.reading ? "Opening…" : report.reports ? "Hide the report" : "View laboratory report"}
  </Button>
);

const ReportShown = ({ report }: { report: ReportOnDemand }) => (
  <>
    {report.error && (
      <Alert variant="destructive">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>{report.error}</AlertDescription>
      </Alert>
    )}
    {/* No report filed and could not ask mean opposite things, so the empty case is said. */}
    {report.reports && (report.reports.length ? (
      <LabReports reports={report.reports} />
    ) : (
      <p className="ak-field-help">No report from the laboratory was filed with this result.</p>
    ))}
  </>
);

export const QueueOrderDialog = ({
  row,
  panelOf = 1,
  busy,
  onClose,
  onAdvance,
  onSendOut,
  onSendToRead,
  onRefused,
  onRefusalDealtWith,
  onRelease,
  onEnter,
}: {
  row?: DiagnosticOrderQueueRow;
  panelOf?: number;
  busy: boolean;
  onClose: () => void;
  onAdvance: (row: DiagnosticOrderQueueRow, state: DiagnosticOrderState) => void;
  onSendOut: (row: DiagnosticOrderQueueRow) => void;
  /** A performed, unreported study, to a reader on Akashic or not; absent when it cannot go. */
  onSendToRead?: (row: DiagnosticOrderQueueRow) => void;
  onRefused: (row: DiagnosticOrderQueueRow) => void;
  onRefusalDealtWith: (row: DiagnosticOrderQueueRow) => void;
  onRelease: (row: DiagnosticOrderQueueRow) => void;
  onEnter: (row: DiagnosticOrderQueueRow) => void;
}) => {
  const report = useReportOnDemand(row?.orderId);
  if (!row) return null;

  // Offered moves come from the state, so a button whose only outcome is a refusal is never shown.
  const moves = nextStatesFor(row.kind, row.state);
  const laboratory = row.sentOut?.laboratory ?? row.akashicRoute?.laboratory;
  const delivery = deliveryLine(row);
  const from = fromLine(row);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="bench-dialog">
        <DialogHeader>
          <DialogTitle>Order details</DialogTitle>
        </DialogHeader>

        <Identity row={row} detail={[row.accession, stateLabel(row.state)].filter(Boolean).join(" · ")} />
        <DialogDescription className="sr-only">Where this order stands and what can be done with it.</DialogDescription>

        <dl className="ak-facts">
          <Fact term="Status">{stateLabel(row.state)}</Fact>
          {laboratory ? <Fact term="Performing laboratory">{laboratory}</Fact> : null}
          {delivery ? <Fact term="Delivery">{delivery}</Fact> : null}
          {from ? <Fact term="Ordered">{from}</Fact> : null}
          {panelOf > 1 ? (
            <Fact term="Panel">{`Ordered with ${panelOf - 1} other ${panelOf === 2 ? "test" : "tests"} — one draw`}</Fact>
          ) : null}
        </dl>

        {/* Still sent, because it genuinely was sent; the refusal is what says the work stopped. */}
        {row.refusal && (
          <div className="refusal-standing">
            <span className="refusal-standing-reason">
              {row.refusal.reason ?? "The laboratory refused this order"}
            </span>
            {row.refusal.theirMessage && (
              <span className="refusal-standing-said">{row.refusal.theirMessage}</span>
            )}
            {row.refusal.theirCode && <span>Their reference: {row.refusal.theirCode}</span>}
            {refusalNextStep(row.refusal.nextStep) && <span>Next: {refusalNextStep(row.refusal.nextStep)}</span>}
            {row.orderId && (
              <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => onRefusalDealtWith(row)}>
                Dealt with
              </Button>
            )}
          </div>
        )}

        {/* Dealing with a refusal ends it as work; the order still shows it happened. */}
        {row.pastRefusal && !row.refusal && (
          <section className="refusal-history" aria-labelledby="refusal-history-title">
            <h3 id="refusal-history-title" className="refusal-history-title">Order history</h3>
            <span>
              {["Laboratory refused the order", row.pastRefusal.recorded ? formatDateTime(row.pastRefusal.recorded) : undefined]
                .filter(Boolean).join(" · ")}
            </span>
            {row.pastRefusal.reason && <span className="refusal-history-reason">{row.pastRefusal.reason}</span>}
            {row.pastRefusal.theirMessage && (
              <span className="refusal-standing-said">{row.pastRefusal.theirMessage}</span>
            )}
            {row.pastRefusal.theirCode && <span>Their reference: {row.pastRefusal.theirCode}</span>}
            <span>{row.pastRefusal.resolved ? `Dealt with ${formatDateTime(row.pastRefusal.resolved)}` : "Dealt with"}</span>
          </section>
        )}

        <div className="bench-actions">
          {moves.map((state) =>
            // Sending asks where rather than just stamping; marking it without a laboratory left orders sent to nobody.
            state === "sent" ? (
              <Button key={state} className="btn btn-blue-ghost" disabled={busy || !row.orderId} onClick={() => onSendOut(row)}>
                Send out
              </Button>
            ) : (
              <Button key={state} className="btn btn-blue-ghost" disabled={busy || !row.orderId} onClick={() => onAdvance(row, state)}>
                {`Mark ${DIAGNOSTIC_ORDER_STATE_LABELS[state].toLowerCase()}`}
              </Button>
            ),
          )}
          {onSendToRead && row.orderId && (
            <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => onSendToRead(row)}>
              Send out to be read
            </Button>
          )}
          {/* A result reaches nobody until somebody releases it. */}
          {row.awaitingRelease && row.orderId && (
            <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => onRelease(row)}>
              Review &amp; release
            </Button>
          )}
          {/* A refused order waits on the refusal being dealt with, not on a result. A test performed
              here waits for its specimen to be received; one sent out is entered from the other
              laboratory's report. */}
          {isAwaitingResult(row.state) && row.orderId && !row.refusal
            && !awaitsSpecimen(row) && (
            <Button className="btn btn-blue" disabled={busy} onClick={() => onEnter(row)}>
              Enter result
            </Button>
          )}
          {row.resultOnFile && row.orderId && <ReportButton report={report} />}
          {/* The laboratory would not take it, which is not the sample being refused. */}
          {row.orderId && !row.refusal && !row.awaitingRelease && (
            <Button className="btn btn-red-ghost" disabled={busy} onClick={() => onRefused(row)}>
              Record order refusal
            </Button>
          )}
        </div>
        <ReportShown report={report} />
      </DialogContent>
    </Dialog>
  );
};

export const QueueResultDialog = ({
  row,
  panelOf = 1,
  busy,
  onClose,
  onAddendum,
  onReturn,
  onFaxBack,
}: {
  row?: DiagnosticOrderQueueRow;
  panelOf?: number;
  busy: boolean;
  onClose: () => void;
  onAddendum: (row: DiagnosticOrderQueueRow) => void;
  onReturn: (row: DiagnosticOrderQueueRow) => void;
  onFaxBack: (row: DiagnosticOrderQueueRow) => void;
}) => {
  const { result, error: readError, loading } = useDiagnosticResult(row?.orderId);
  const report = useReportOnDemand(row?.orderId);
  const { resultPage } = useReturnDiagnosticResult();
  // The server takes an addendum only from diagnostics manage; nobody else is offered one. The Admin
  // workspace reads as manage here, so a result the server just refused to show also offers none.
  const { canManage } = useStaffPermissionServiceContext();
  const mayAddend = canManage("diagnostics") && !readError;

  const [printError, setPrintError] = useState<string>();

  if (!row) return null;

  const printResult = async () => {
    if (!row.orderId) return;
    // Opened before the await, while the click still counts as the user acting.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setPrintError(undefined);
    try {
      openPdfInTab(tab, await resultPage(row.orderId));
    } catch (failure) {
      tab?.close();
      setPrintError(relayServerFailure(failure, "The result page could not be made."));
    }
  };

  const returned = returnLine(row);
  const signed = Boolean(row.resultOnFile && !row.awaitingRelease && row.orderId);
  const from = fromLine(row);

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="bench-dialog">
        <DialogHeader>
          <DialogTitle>Result details</DialogTitle>
        </DialogHeader>

        <Identity row={row} detail={[row.accession, stateLabel(row.state)].filter(Boolean).join(" · ")} />
        <DialogDescription className="sr-only">The result on file for this order.</DialogDescription>
        {/* The sender files what comes back against their own number, so the result names it. */}
        {from ? <dl className="ak-facts"><Fact term="Ordered">{from}</Fact></dl> : null}

        {loading ? (
          <p className="ak-status-line">
            <Loader2 className="h-4 w-4 animate-spin" />
            Reading the result…
          </p>
        ) : null}
        {readError ? (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{readError}</AlertDescription>
          </Alert>
        ) : null}
        {/* An imaging read is findings and impression; its measurements are optional and not missed. */}
        {result && (result.measurements.length || row.kind !== "imaging") ? (result.measurements.length ? (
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
        {result?.findings ? <p className="release-findings">{result.findings}</p> : null}
        {result?.impression ? <p className="release-findings"><strong>Impression </strong>{result.impression}</p> : null}
        {/* The order the report answers carries what was added since signing, beside the signed words. */}
        {result?.criticalFinding?.told ? (
          <p className="release-note">
            {[`Critical result told to ${result.criticalFinding.told}`,
              result.criticalFinding.how ? CRITICAL_CHANNEL[result.criticalFinding.how] ?? result.criticalFinding.how : undefined,
              result.criticalFinding.at ? formatDateTime(result.criticalFinding.at) : undefined].filter(Boolean).join(" ")}
          </p>
        ) : null}
        {result?.addenda?.length ? <ReportAddenda addenda={result.addenda} /> : null}
        {panelOf > 1 ? <p className="release-note">Other tests in this panel keep their own status.</p> : null}

        {/* Released is not reviewed; the queue never implies the clinician has seen it. */}
        <p className="ak-field-help">
          {row.state === "reviewed"
            ? "The ordering clinician has reviewed this result."
            : "Ordering clinician has not reviewed this result."}
        </p>
        {returned ? <p className="ak-field-help">{returned}</p> : null}

        <div className="bench-actions">
          {/* A laboratory's paperwork; an imaging read is its own report and has none. */}
          {row.resultOnFile && row.orderId && row.kind !== "imaging" && <ReportButton report={report} />}
          {/* Only once the result is out; before release the words belong in the report itself. */}
          {signed && mayAddend && (
            <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => onAddendum(row)}>
              Add addendum
            </Button>
          )}
          {/* The signed page the server renders for any order here, on the permission it asks for; an
              in-house imaging read has no laboratory paperwork to print instead. */}
          {signed && mayAddend && (row.fromOutside || row.kind === "imaging") && (
            <Button className="btn btn-blue-ghost" onClick={() => void printResult()}>
              Print the result
            </Button>
          )}
          {/* Back the way it came, for a practice that ordered on paper and has no login here. */}
          {signed && row.fromOutside && (
            <>
              <Button className="btn btn-blue" disabled={busy} onClick={() => onReturn(row)}>
                {row.returned?.outcome === "delivered" ? "View delivery" : "Return report"}
              </Button>
              {/* Fax is for a practice that ordered on paper; an Akashic return lands on their own order. */}
              {!row.fromAkashic && !row.readFor && (
                <Button className="btn btn-blue-ghost" disabled={busy} onClick={() => onFaxBack(row)}>
                  Fax it back
                </Button>
              )}
            </>
          )}
        </div>

        {printError && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{printError}</AlertDescription>
          </Alert>
        )}
        <ReportShown report={report} />
      </DialogContent>
    </Dialog>
  );
};
