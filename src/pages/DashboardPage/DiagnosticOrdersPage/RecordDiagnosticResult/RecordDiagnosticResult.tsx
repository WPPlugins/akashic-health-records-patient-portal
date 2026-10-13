import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Attachment } from "fhir/r4";
import { AlertCircle, ArrowLeft, CheckCircle2, Loader2, Plus, Trash2 } from "lucide-react";

import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { Card, CardContent } from "../../../../components/ui/card.tsx";
import { Input } from "../../../../components/ui/input.tsx";
import { Label } from "../../../../components/ui/label.tsx";
import { Textarea } from "../../../../components/ui/textarea.tsx";
import { useDiagnosticCatalogue } from "../../../../hooks/useDiagnosticCatalogue.ts";
import { useDiagnosticOrderQueue, type DiagnosticOrderQueueRow } from "../../../../hooks/useDiagnosticOrderQueue.ts";
import { useDiagnosticOrderStudies } from "../../../../hooks/useDiagnosticOrderStudies.ts";
import { useDiagnosticResult } from "../../../../hooks/useDiagnosticResult.ts";
import LabReportField from "./LabReportField.tsx";
import ImagingStudyViewer from "../../DiagnosticsDataPage/ImagingStudies/ImagingStudyViewer.tsx";
import "./RecordDiagnosticResult.css";
import { measurementsFromCatalogue } from "./measurementsFromCatalogue.ts";
import {
  useRecordDiagnosticResult,
  type ResultObservationInput,
} from "../../../../hooks/useRecordDiagnosticResult.ts";
import ReleaseResultDialog from "../ReleaseResultDialog.tsx";
import { formatDateTime } from "../../../../utils/dateUtils";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import { DIAGNOSTIC_ORDER_STATE_LABELS } from "../../../../utils/diagnosticOrderQueue.ts";
import { awaitsSpecimen, AWAITS_SPECIMEN_MESSAGE } from "../queueLines.ts";
import { workspaceReadsStudies } from "../../../../utils/diagnosticReading.ts";
import { useStaffPermissionServiceContext } from "../../../../services";

/**
 * RECORDING WHAT CAME BACK.
 *
 * ITS OWN SCREEN, NOT A DIALOG ON THE QUEUE, because the queue page says so in as many words: a
 * result writes to the patient's record rather than moving a work item along, and a queue is not a
 * record. It is reached from the row it belongs to, so nobody has to find the order twice.
 *
 * THE FORM IS SHAPED BY THE ORDER'S KIND, and the server's rules are mirrored here rather than
 * guessed at. A lab result needs at least one observation with a name AND a value. An imaging result
 * is complete with findings, a study, or measurements -- because a study produces a narrative rather
 * than an analyte and a number, and requiring measurements would refuse the ordinary case.
 *
 * NOTHING ABOUT THE PATIENT IS ASKED FOR. The server copies subject, encounter and basedOn from the
 * order being filed against; a person retyping either is a person who can file into the wrong chart.
 */

const blank = (): ResultObservationInput => ({ name: "", value: "", unit: "" });

/** The server's own completeness rule for a single measurement: named AND valued. */
const isComplete = (observation: ResultObservationInput) =>
  observation.name.trim() !== "" && observation.value.trim() !== "";

/** Who read it, when a practice not on Akashic did: the server names them on the report, as here. */
const outsideReader = (row: DiagnosticOrderQueueRow): string | undefined =>
  row.outsideRead && row.outsideRead.confirmation?.outcome !== "not-received" ? row.outsideRead.reader : undefined;

const RecordDiagnosticResultEditor = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();

  // The queue is the read this caller already has. Fetching the ServiceRequest directly would need a
  // route a lab tech is not granted, and the row carries everything the form needs to shape itself.
  const { rows, loading, error: queueError } = useDiagnosticOrderQueue();
  const { orderables } = useDiagnosticCatalogue();
  const recordResult = useRecordDiagnosticResult();

  const row = useMemo(
    () => rows.find((candidate) => candidate.orderId === orderId),
    [rows, orderId],
  );

  const defined = useMemo(
    () => measurementsFromCatalogue(row?.test, row?.kind, orderables, row?.testCode, row?.testCodeSystem),
    [row?.test, row?.kind, row?.testCode, orderables, row?.testCodeSystem],
  );
  const seeded = Boolean(defined?.length);
  const seededFor = useRef<string>();

  const [observations, setObservations] = useState<ResultObservationInput[]>([blank()]);
  const [findings, setFindings] = useState("");
  const [impression, setImpression] = useState("");
  const [signing, setSigning] = useState(false);
  const [signed, setSigned] = useState(false);
  const [studyId, setStudyId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [recorded, setRecorded] = useState<{ count: number; state?: string }>();
  const [report, setReport] = useState<Attachment>();
  const [attaching, setAttaching] = useState(false);

  const isImaging = row?.kind === "imaging";
  const complete = observations.filter(isComplete);

  useEffect(() => {
    if (!row?.orderId || !defined?.length) return;
    if (seededFor.current === row.orderId) return;
    seededFor.current = row.orderId;
    setObservations(defined);
  }, [row?.orderId, defined]);

  // A saved draft opens as it was left, so the reader can return to it and its images before signing.
  const { result: draft } = useDiagnosticResult(row?.awaitingRelease ? orderId : undefined);
  const draftFor = useRef<string>();
  useEffect(() => {
    if (!orderId || !draft || draft.status === "final" || draftFor.current === orderId) return;
    draftFor.current = orderId;
    setFindings((typed) => typed || draft.findings || "");
    setImpression((typed) => typed || draft.impression || "");
    const saved = draft.measurements
      .filter((entry) => entry.name && entry.value)
      .map((entry) => ({ name: entry.name as string, value: entry.value as string, unit: entry.unit ?? "" }));
    if (saved.length) setObservations(saved);
  }, [orderId, draft]);

  // A reopened draft is signed from here, but only as it was saved: the dialog releases the stored
  // draft, so words changed since are saved first rather than signed unseen.
  const reopenedDraft = row?.kind === "imaging" && row.awaitingRelease && draft && draft.status !== "final" ? draft : undefined;
  const draftUnchanged = Boolean(reopenedDraft)
    && findings === (reopenedDraft?.findings ?? "")
    && impression === (reopenedDraft?.impression ?? "");

  // Asked about the ORDER, never about the patient: this client cannot search a patient's studies and
  // must not be able to. Only for imaging -- the route refuses a laboratory order rather than
  // answering with an empty list, because an empty list would read as a claim about the record.
  const { studies, loading: studiesLoading, error: studiesError } =
    useDiagnosticOrderStudies(orderId, isImaging);
  // The images beside the words: the study the report names, else the one filed on this order.
  const paneStudyId = studyId ?? studies?.find((study) => study.forThisOrder)?.id;

  // Mirrors the server exactly. A form that let somebody fill this in and then relayed a 400 would be
  // asking a person to discover a rule the screen already knew.
  const submittable = isImaging
    ? complete.length > 0 || findings.trim() !== "" || impression.trim() !== "" || Boolean(studyId)
    : complete.length > 0;

  const update = (index: number, patch: Partial<ResultObservationInput>) =>
    setObservations((prev) =>
      prev.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)),
    );

  const submit = async () => {
    if (!orderId || !submittable || busy || attaching) return;

    setBusy(true);
    setFailure(undefined);
    try {
      const response = await recordResult({
        orderId,
        observations: complete,
        conclusion: isImaging ? impression : undefined,
        findings: isImaging ? findings : undefined,
        // Already uploaded by the time this runs - the field settles the upload on selection, so
        // filing carries a key that exists rather than starting a transfer the success panel would
        // have nowhere to report a failure from.
        report: report?.url
          ? {
            key: report.url,
            contentType: report.contentType ?? 'application/pdf',
            ...(report.title ? { title: report.title } : {}),
          }
          : undefined,
        imagingStudyId: isImaging ? studyId : undefined,
      });

      // REPORTED FROM THE RESPONSE, and deliberately not by returning to the queue. The queue is a
      // server-side projection, and reading it the instant after a write can answer without the
      // change -- the ordering screen records that same lesson. Saying what the server said is true
      // whatever the projection has caught up with.
      setRecorded({
        count: response.observationIds?.length ?? complete.length,
        state: response.state,
      });
    } catch (error: unknown) {
      // NEVER LEAVES THE SCREEN ON FAILURE. A tech who saw the form vanish would believe the result
      // was filed, and a real pending order would read as answered.
      setFailure(relayServerFailure(error, "That result could not be recorded. Nothing was filed."));
    } finally {
      setBusy(false);
    }
  };

  // WHERE THIS PERSON'S WORK LIVES, which is not one place. A radiologist reaches this screen from
  // Reading and holds no `diagnostics` section, so the queue's own route turns them away -- and
  // "Back to the queue" would have sent somebody who had just written a report to their profile.
  // Found in a browser, one press after the screen it sits on was first reachable by a clinician.
  const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
  const reading = workspaceReadsStudies(activeWorkspace);
  // An imaging report is taken only from a reader holding diagnostics; nobody else is offered a save.
  const mayReport = !isImaging || (reading && canManage("diagnostics"));
  const backLabel = reading ? "Back to reading" : "Back to the queue";
  const backToQueue = () => navigate(reading ? "/dashboard/reading" : "/dashboard/diagnostic-orders");

  if (loading) {
    return (
      <p className="flex items-center gap-2 p-6 text-sm text-secondary">
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading the order…
      </p>
    );
  }

  if (queueError || !row) {
    return (
      <div className="ak-page-body p-6">
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {queueError ??
              "That order is not in this practice's queue, so a result cannot be filed against it."}
          </AlertDescription>
        </Alert>
        <Button className="btn btn-blue-ghost" onClick={backToQueue}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          {backLabel}
        </Button>
      </div>
    );
  }

  // A released result is changed by an addendum, never re-entered: the server refuses a second report.
  if (row.resultOnFile && !row.awaitingRelease && !recorded) {
    return (
      <div className="ak-page-body p-6">
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>
            {`${row.test ?? "This order"} has been reported and released. Add an addendum to change it.`}
          </AlertDescription>
        </Alert>
        <Button className="btn btn-blue-ghost" onClick={backToQueue}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          {backLabel}
        </Button>
      </div>
    );
  }

  // REACHABLE BY ITS ADDRESS, so it does not rely on the queue having offered no Enter result. A test
  // performed here waits for its specimen: no report is offered (it would upload on choosing, and the
  // result would then be refused, leaving a file nothing names) and no result.
  if (!recorded && awaitsSpecimen(row)) {
    return (
      <div className="ak-page-body p-6">
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{AWAITS_SPECIMEN_MESSAGE}</AlertDescription>
        </Alert>
        <Button className="btn btn-blue-ghost" onClick={backToQueue}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          {backLabel}
        </Button>
      </div>
    );
  }

  if (recorded) {
    const awaitingRelease = recorded.state !== "resulted" && recorded.state !== "reviewed";
    const settledAs = recorded.state
      ? DIAGNOSTIC_ORDER_STATE_LABELS[
          recorded.state as keyof typeof DIAGNOSTIC_ORDER_STATE_LABELS
        ]
      : undefined;

    return (
      <div className="ak-page-body p-6">
        <Alert>
          <CheckCircle2 className="h-4 w-4" />
          <AlertDescription>
            {`Result recorded for ${row.test ?? "this order"}`}
            {recorded.count > 0
              ? `, with ${recorded.count} measurement${recorded.count === 1 ? "" : "s"}`
              : ""}
            {/* The state the SERVER reports, never one assumed from having pressed the button. */}
            {settledAs ? `. The order is now ${settledAs.toLowerCase()}.` : "."}
          </AlertDescription>
        </Alert>
        <p className="text-sm text-secondary">
          {isImaging && awaitingRelease && signed
            ? "Signed and released. It is on the patient's record."
            : isImaging && awaitingRelease
            ? "Saved as a draft. Nothing reaches the chart until it is signed."
            : awaitingRelease
            ? "It is held here until you release it: nobody outside the lab can see it yet, and the practitioner is not told."
            : "A practitioner reviews it from the chart. Recording a result does not mark it reviewed, because acknowledging a result is a clinical act."}
        </p>
        <div className="flex items-center gap-2">
          {isImaging && awaitingRelease && !signed ? (
            <Button className="btn btn-green" onClick={() => setSigning(true)}>
              Sign &amp; release
            </Button>
          ) : null}
          <Button className={isImaging && awaitingRelease && !signed ? "btn btn-blue-ghost" : "btn btn-blue"} onClick={backToQueue}>
            {backLabel}
          </Button>
        </div>
        {signing ? (
          <ReleaseResultDialog
            signing
            orderId={row.orderId}
            test={row.test}
            patient={row.patientDisplay}
            orderedBy={row.orderedBy}
            readBy={outsideReader(row)}
            onClose={() => setSigning(false)}
            onReleased={() => setSigned(true)}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div className="ak-page-body p-6">
      <div>
        <Button className="btn btn-blue-ghost" onClick={backToQueue}>
          <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
          {backLabel}
        </Button>
      </div>

      <div>
        {/* h2, never h1: the theme has already titled the page and a second top-level heading is a
            second document title to a screen reader. */}
        <h1 className="ak-page-title">{isImaging ? row.test ?? "Study not named" : "Record a result"}</h1>
        <p className="ak-page-title__sub">
          {isImaging
            ? [
                row.accession,
                row.patientDisplay ?? "Patient not named",
                row.performed?.at ? "performed " + formatDateTime(row.performed.at) : undefined,
                row.orderedBy ? "ordered by " + row.orderedBy : undefined,
              ].filter(Boolean).join(" · ")
            : `${row.test ?? "Test not named"} for ${row.patientDisplay ?? "a patient not named"}`}
        </p>
      </div>

      {failure && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{failure}</AlertDescription>
        </Alert>
      )}

      {isImaging && mayReport && (
        <div className="report-read">
        <section className="report-read__images" aria-label="Study images">
          {paneStudyId ? (
            <ImagingStudyViewer key={paneStudyId} studyId={paneStudyId} embedded modality={row.modality} />
          ) : (
            <p className="report-read__none">
              {studiesLoading ? "Finding this order's study..." : "Choose the study this report reads, below, to see it here."}
            </p>
          )}
        </section>
        <Card>
          <CardContent className="space-y-2 pt-6">
            <Label htmlFor="findings">Findings</Label>
            <Textarea
              id="findings"
              value={findings}
              onChange={(event) => setFindings(event.target.value)}
              placeholder="What the study shows."
              rows={6}
            />
            <p className="text-sm text-secondary">
              For a study this is the result. Measurements below are optional.
            </p>
            <Label htmlFor="impression">Impression</Label>
            <Textarea
              id="impression"
              value={impression}
              onChange={(event) => setImpression(event.target.value)}
              placeholder="The one line every downstream reader acts on."
              rows={2}
            />
          </CardContent>
        </Card>
        </div>
      )}

      {isImaging && mayReport && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <Label>Study (optional)</Label>
            <p className="text-sm text-secondary">
              The study this report reads. Only studies imported for this order&apos;s patient are
              offered.
            </p>

            {studiesLoading && (
              <p className="flex items-center gap-2 text-sm text-secondary">
                <Loader2 className="h-4 w-4 animate-spin" />
                Looking for studies…
              </p>
            )}

            {studiesError && (
              /* Stated rather than shown as "no studies". Those look identical and mean opposite
                 things to somebody deciding whether to file a result without one. */
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{studiesError}</AlertDescription>
              </Alert>
            )}

            {studies?.length === 0 && !studiesError && (
              <p className="text-sm text-secondary">
                No studies have been imported for this patient yet. Findings alone are a complete
                result.
              </p>
            )}

            <div className="report-studies">
            {[...(studies ?? [])].sort((a, b) => Number(Boolean(b.forThisOrder)) - Number(Boolean(a.forThisOrder))).map((study) => (
              <Button
                key={study.id}
                /* The product's own button look, and a chosen study that looks chosen. A bare shadcn
                   variant renders nearly invisibly here -- every `.btn*` rule is scoped to the app
                   root -- which is how the ordering dialog once offered a choice nobody could see. */
                className={studyId === study.id ? "btn btn-blue" : "btn btn-blue-ghost"}
                aria-pressed={studyId === study.id}
                onClick={() => setStudyId(studyId === study.id ? undefined : study.id)}
              >
                {[
                  study.forThisOrder ? "This order" : undefined,
                  study.description ?? "Study not described",
                  (study.forThisOrder && row.modality) || (study.modalities ?? []).join(", ") || undefined,
                  study.started?.slice(0, 10),
                  study.numberOfInstances ? `${study.numberOfInstances} image${study.numberOfInstances === 1 ? "" : "s"}` : undefined,
                ]
                  .filter(Boolean)
                  .join(" — ")}
              </Button>
            ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* The laboratory's own report, where the test was sent out and came back on paper. Beside the
          measurements rather than instead of them: a result that exists only as a picture carries no
          unit, derives no flag and compares to nothing. An imaging read is its own report, so it has none. */}
      {!isImaging && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <Label>The laboratory report (optional)</Label>
            <LabReportField
              orderId={orderId}
              report={report}
              onChange={setReport}
              disabled={busy}
              onAttachingChange={setAttaching}
            />
          </CardContent>
        </Card>
      )}
      {/* Only somebody who may write the report is shown its fields, images and studies. */}
      {mayReport && (
      <Card>
        <CardContent className="space-y-3 pt-6">
          <Label>{isImaging ? "Measurements (optional)" : "Measurements"}</Label>

          {observations.map((observation, index) => (
            <div key={index} className="flex flex-wrap items-end gap-2">
              <div className="min-w-40 flex-1">
                <Label htmlFor={`name-${index}`}>Name</Label>
                <Input
                  id={`name-${index}`}
                  value={observation.name}
                  onChange={(event) => update(index, { name: event.target.value })}
                  placeholder={isImaging ? "Largest nodule" : "Haemoglobin"}
                  readOnly={seeded}
                />
              </div>
              <div className="w-32">
                <Label htmlFor={`value-${index}`}>Value</Label>
                {/* NOT a number input. "Positive", "Trace" and "No growth" are ordinary results, and
                    a numeric field would refuse them outright. */}
                <Input
                  id={`value-${index}`}
                  value={observation.value}
                  onChange={(event) => update(index, { value: event.target.value })}
                  placeholder={isImaging ? "8" : "13.4"}
                />
              </div>
              <div className="w-28">
                <Label htmlFor={`unit-${index}`}>Unit</Label>
                <Input
                  id={`unit-${index}`}
                  value={observation.unit ?? ""}
                  onChange={(event) => update(index, { unit: event.target.value })}
                  placeholder={isImaging ? "mm" : "g/dL"}
                  readOnly={seeded}
                />
              </div>
              {/* The app's own convention for a row-level delete, 87 times over: the ghost of the
                  danger colour with an aria-label naming what goes. This was the only one of 136
                  sitting in the neutral. */}
              {!seeded && observations.length > 1 && (
                <Button
                  className="btn btn-red-ghost"
                  aria-label={`Remove measurement ${index + 1}`}
                  onClick={() => setObservations((prev) => prev.filter((_, at) => at !== index))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}

          {!seeded && (
          <Button
            className="btn btn-blue-ghost"
            onClick={() => setObservations((prev) => [...prev, blank()])}
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Add another
          </Button>
          )}
          {seeded && defined && complete.length < defined.length && (
            <p className="text-sm text-secondary">
              This test defines {defined.length} results. You are filing {complete.length}.
            </p>
          )}
        </CardContent>
      </Card>
      )}

      {!mayReport ? (
        <p className="ak-status-line">Reports are written and signed in the Practitioner workspace, by a reader who manages diagnostics.</p>
      ) : null}

      {mayReport && isImaging ? (
        // As the reading deck draws it: a ghost Save draft with the note on the left, then Cancel and the
        // primary Sign & release together on the right. On a phone the note takes its own line under them.
        <div className="flex flex-wrap items-center gap-2">
          <Button className="btn btn-blue-ghost" disabled={!submittable || busy || attaching} onClick={() => void submit()}>
            {busy ? "Saving…" : "Save draft"}
          </Button>
          <span className="text-sm text-secondary basis-full order-last sm:order-none sm:basis-auto sm:flex-1">
            Nothing reaches the chart until it is signed.
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Button className="btn btn-blue-ghost" disabled={busy} onClick={backToQueue}>
              Cancel
            </Button>
            {reopenedDraft ? (
              <Button className="btn btn-green" disabled={!draftUnchanged || busy} onClick={() => setSigning(true)}>
                Sign &amp; release
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      {mayReport && !isImaging ? (
        <div className="flex items-center gap-2">
          <Button className="btn btn-blue" disabled={!submittable || busy || attaching} onClick={() => void submit()}>
            {busy ? "Recording…" : "Record result"}
          </Button>
          <Button className="btn btn-red-ghost" disabled={busy} onClick={backToQueue}>
            Cancel
          </Button>
        </div>
      ) : null}
      {mayReport && reopenedDraft && !draftUnchanged ? (
        <p className="text-sm text-secondary">Save the draft to sign what you changed.</p>
      ) : null}
      {signing && reopenedDraft && row ? (
        <ReleaseResultDialog
          signing
          orderId={row.orderId}
          test={row.test}
          patient={row.patientDisplay}
          orderedBy={row.orderedBy}
          readBy={outsideReader(row)}
          onClose={() => setSigning(false)}
          onReleased={() => {
            setSigned(true);
            setRecorded({ count: 0, state: row.state });
          }}
        />
      ) : null}

      {mayReport && !submittable && (
        /* Says what is missing rather than only disabling, because a disabled button with no reason
           is a screen refusing to explain itself. */
        <p className="text-sm text-secondary">
          {isImaging
            ? "Add findings or an impression, link a study, or add a measurement with a name and a value."
            : seeded
              ? "Enter a value for each result this test defines."
              : "Add at least one measurement with a name and a value."}
        </p>
      )}
    </div>
  );
};

// Keyed by order, so a report or draft entered for one order is never submitted against another.
const RecordDiagnosticResult = () => {
  const { orderId } = useParams<{ orderId: string }>();
  return <RecordDiagnosticResultEditor key={orderId} />;
};

export default RecordDiagnosticResult;
