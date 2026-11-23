import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
import { blockedByPending, entryOperationFor, entryFailureIsSettled, entryIsCompleted, entryReadIdentityMatches, readEntryRecovery, resultEntryRecovery, type PendingAttempt, type EntryRecovery } from "../../../../utils/resultEntryOperation.ts";
import { SaveRetiredError, isSaveRetired, useSaveScope } from "../../../../utils/saveOperation";
import { viewerEpoch, writeThroughViewer } from "../../../../utils/writeThroughHold";
import { useHttpService } from "../../../../services/HttpService.tsx";
import { environment } from "../../../../environments/environment.ts";
import type { EnteredResult } from "../../../../hooks/useDiagnosticResult.ts";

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
  const { get } = useHttpService();
  const entry = useRef<{ operationId: string; key: string; requestKey?: string; supersedes?: string }>();

  const row = useMemo(
    () => rows.find((candidate) => candidate.orderId === orderId),
    [rows, orderId],
  );

  const defined = useMemo(
    () => measurementsFromCatalogue(row?.test, row?.kind, orderables, row?.testCode, row?.testCodeSystem),
    [row?.test, row?.kind, row?.testCode, orderables, row?.testCodeSystem],
  );
  const seededFor = useRef<string>();

  const [observations, setObservations] = useState<ResultObservationInput[]>([blank()]);
  // Names and units lock only for definitions this opening installed; rows a person or a saved draft
  // filled stay as they are, and stay editable, whatever the catalogue says.
  const [installed, setInstalled] = useState(false);
  const seeded = installed && Boolean(defined?.length);
  const observationsNow = useRef(observations);
  observationsNow.current = observations;
  const [findings, setFindings] = useState("");
  const [impression, setImpression] = useState("");
  const [signing, setSigning] = useState(false);
  const [signed, setSigned] = useState(false);
  const [studyId, setStudyId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [recorded, setRecorded] = useState<{ count: number; state?: string }>();
  const [report, setReport] = useState<Attachment>();
  const sourceKind = useRef({ kind: row?.kind, epoch: 0 });
  if (sourceKind.current.kind !== row?.kind) {
    sourceKind.current = { kind: row?.kind, epoch: sourceKind.current.epoch + 1 };
  }
  const [sourceChoice, setSourceChoice] = useState<{ epoch: number; assertion: 'measured-here' | 'my-own-report' | 'from-another-record' }>();
  const sourceAssertion = sourceChoice?.epoch === sourceKind.current.epoch ? sourceChoice.assertion : undefined;
  const [attaching, setAttaching] = useState(false);
  const [checking, setChecking] = useState(false);
  const [takeover, setTakeover] = useState<{ recovery: EntryRecovery; held: PendingAttempt | undefined }>();
  const reviewedRecovery = useRef(takeover);
  reviewedRecovery.current = takeover;
  const checkedOwner = useRef<import('../../../../utils/saveOperation').SaveOperation>();
  const [checkedResult, setCheckedResult] = useState<EnteredResult>();
  const [checkedPendingId, setCheckedPendingId] = useState<string>();
  const recoveryKey = JSON.stringify([writeThroughViewer() ?? viewerEpoch(), orderId]);
  const uncertain = useSyncExternalStore(resultEntryRecovery.subscribe, () => Boolean(resultEntryRecovery.read(recoveryKey)));

  const isImaging = row?.kind === "imaging";
  const { activeWorkspace, canManage, permissionsSettled } = useStaffPermissionServiceContext();
  const reading = workspaceReadsStudies(activeWorkspace);
  const mayReport = permissionsSettled !== false && canManage("diagnostics") && (!isImaging || reading);
  const authority = useRef(() => mayReport);
  authority.current = () => permissionsSettled !== false && canManage("diagnostics") && (!isImaging || reading);
  const subject = mayReport && orderId ? JSON.stringify([orderId, row?.patientDisplay]) : undefined;
  const retiredSubject = useRef(subject);
  const draftFor = useRef<string>();
  const edited = useRef(false);
  const [opening, setOpening] = useState(0);
  const saves = useSaveScope(subject, () => {
    const from = retiredSubject.current ? JSON.parse(retiredSubject.current) as [string, string | undefined] : undefined;
    const to = subject ? JSON.parse(subject) as [string, string | undefined] : undefined;
    retiredSubject.current = subject;
    setBusy(false); setChecking(false); setFailure(undefined); setRecorded(undefined);
    setTakeover(undefined); setObservations([blank()]); setFindings(""); setImpression("");
    setReport(undefined); setSourceChoice(undefined); setStudyId(undefined); setSigning(false); setSigned(false);
    setCheckedResult(undefined); setCheckedPendingId(undefined); checkedOwner.current = undefined;
    entry.current = undefined; edited.current = false; setInstalled(false); observationsNow.current = [blank()];
    // The order's own queue row arriving is the same opening becoming whole: what it already seeded is seeded
    // again from the still-current reads. Any other retirement keeps its markers, so nothing old reseeds it.
    if (from && to && from[0] === to[0] && from[1] == null && to[1] != null) {
      seededFor.current = undefined;
      draftFor.current = undefined;
      setOpening((count) => count + 1);
    }
  });
  const complete = observations.filter(isComplete);

  useEffect(() => {
    if (!row?.orderId || !defined?.length) return;
    if (seededFor.current === row.orderId) return;
    seededFor.current = row.orderId;
    const untouched = observationsNow.current.every((entry) => !entry.name && !entry.value && !entry.unit);
    if (edited.current || !untouched) return;
    setObservations(defined);
    setInstalled(true);
  }, [row?.orderId, defined, opening]);

  // A saved draft opens as it was left, so the reader can return to it and its images before signing.
  const { result: draft, entryPending } = useDiagnosticResult(mayReport ? orderId : undefined);
  const serverPending = draft?.entryOperation ?? entryPending;
  const pendingEntry = serverPending?.operationId === checkedPendingId ? checkedResult?.entryOperation : serverPending;
  const pendingEntryRef = useRef(pendingEntry);
  pendingEntryRef.current = pendingEntry;
  useEffect(() => {
    if (!orderId || !draft || draft.status !== "preliminary" || draft.entryOperation || draftFor.current === orderId) return;
    draftFor.current = orderId;
    setFindings((typed) => typed || draft.findings || "");
    setImpression((typed) => typed || draft.impression || "");
    const saved = draft.measurements
      .filter((entry) => entry.name && entry.value)
      .map((entry) => ({ name: entry.name as string, value: entry.value as string, unit: entry.unit ?? "" }));
    if (saved.length) setObservations((current) => (edited.current ? current : saved));
  }, [orderId, draft, opening]);

  // A reopened draft is signed from here, but only as it was saved: the dialog releases the stored
  // draft, so words changed since are saved first rather than signed unseen.
  const reopenedDraft = row?.kind === "imaging" && row.awaitingRelease && draft?.status === "preliminary" && !draft.entryOperation ? draft : undefined;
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

  const update = (index: number, patch: Partial<ResultObservationInput>) => {
    edited.current = true;
    setObservations((prev) =>
      prev.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)),
    );
  };
  const basis = takeover?.recovery.basis ?? checkedResult?.basis ?? (row?.awaitingRelease ? draft?.basis : "none");
  const sending = {
    ...(sourceAssertion ? { sourceAssertion } : {}),
    observations: complete,
    conclusion: isImaging ? impression : undefined,
    findings: isImaging ? findings : undefined,
    report: report?.url ? { key: report.url, contentType: report.contentType ?? 'application/pdf', ...(report.title ? { title: report.title } : {}) } : null,
    imagingStudyId: isImaging ? studyId : undefined,
  };
  const requestKey = JSON.stringify([orderId, basis, sending]);
  const continuesOwn = Boolean(takeover && entry.current?.operationId === takeover.recovery.operationId
    && entry.current.requestKey === requestKey && takeover.held?.operationId === takeover.recovery.operationId
    && resultEntryRecovery.read(recoveryKey) === takeover.held);

  const canResumeStored = takeover?.recovery.canResumeStored === true;
  const submit = async (resumeStored = false) => {
    if (resumeStored !== canResumeStored || !orderId || !authority.current() || (!resumeStored && !submittable) || busy || checking || attaching || ((resultEntryRecovery.read(recoveryKey) || pendingEntry) && !takeover)) return;
    if (takeover) {
      try { checkedOwner.current?.admit(); } catch { setTakeover(undefined); return; }
      if (!checkedOwner.current?.belongs()) return;
    }

    // A result already entered is corrected on the edition it was read at; one never read is not guessed at.
    if (!basis) {
      setFailure("The saved result could not be read, so nothing was sent. Reload it before saving again.");
      return;
    }
    setBusy(true);
    setFailure(undefined);
    const save = saves.start();
    const sourceEpoch = sourceKind.current.epoch;
    let sent = false;
    let attempt: PendingAttempt | undefined;
    try {
      if (!resumeStored && !continuesOwn) {
        entry.current = { ...entryOperationFor(entry.current, JSON.stringify([requestKey, takeover?.recovery ?? null])), requestKey,
          ...(takeover ? { supersedes: takeover.recovery.operationId } : {}) };
      }
      const operationId = resumeStored ? takeover?.recovery.operationId : entry.current?.operationId;
      if (!operationId) return;
      const supersedes = entry.current?.supersedes;
      attempt = { token: Symbol(), operationId };
      const ownAttempt = attempt;
      const admit = () => {
        save.admit();
        if (!authority.current()) throw new SaveRetiredError();
        if (!sent && sourceAssertion && sourceKind.current.epoch !== sourceEpoch) throw new SaveRetiredError();
        if (!sent && reviewedRecovery.current !== takeover) throw new SaveRetiredError();
        if (!sent && pendingEntryRef.current && !takeover) throw new SaveRetiredError();
        if (!sent && takeover) {
          checkedOwner.current?.admit();
          if (!checkedOwner.current?.belongs()) throw new SaveRetiredError();
        }
        if (!sent && blockedByPending(resultEntryRecovery.read(recoveryKey), ownAttempt.token, operationId)
          && !(takeover && resultEntryRecovery.read(recoveryKey) === takeover.held)) throw new SaveRetiredError();
      };
      const response = await save.step(() => recordResult(resumeStored
        ? { orderId, operationId, basis: takeover!.recovery.basis, resumeStored: true }
        : {
        orderId,
        operationId,
        basis,
        ...(supersedes ? { supersedes } : {}),
        observations: complete,
        ...(sourceAssertion ? { sourceAssertion } : {}),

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
      }, {
        ...save.transport, admit,
        onSend: () => {
          admit();
          const reserved = takeover ? resultEntryRecovery.takeOver(recoveryKey, takeover.held, ownAttempt)
            : resultEntryRecovery.reserve(recoveryKey, ownAttempt);
          if (!reserved) throw new SaveRetiredError();
          sent = true;
          if (resumeStored) setTakeover(undefined);
        },
      }), true);
      admit();
      if (!entryIsCompleted(response, orderId, operationId)) throw new Error('The result could not be confirmed. Check the saved result before trying again.');
      resultEntryRecovery.settle(recoveryKey, ownAttempt);

      // REPORTED FROM THE RESPONSE, and deliberately not by returning to the queue. The queue is a
      // server-side projection, and reading it the instant after a write can answer without the
      // change -- the ordering screen records that same lesson. Saying what the server said is true
      // whatever the projection has caught up with.
      setRecorded({
        count: response.observationIds?.length ?? complete.length,
        state: response.state,
      });
    } catch (error: unknown) {
      if (isSaveRetired(error) || !save.belongs() || !authority.current()) return;
      if (attempt && entryFailureIsSettled(error)) resultEntryRecovery.settle(recoveryKey, attempt);
      setFailure(sent && !entryFailureIsSettled(error)
        ? 'The result could not be confirmed. Check the saved result before trying again.'
        : relayServerFailure(error, 'That result could not be recorded. Your entries are retained.'));
    } finally {
      if (save.belongs()) setBusy(false);
      save.retire();
    }
  };

  const checkSavedResult = async () => {
    if (!orderId || !authority.current() || busy || checking) return;
    const check = saves.start();
    const held = resultEntryRecovery.read(recoveryKey);
    const pendingAtCheck = pendingEntryRef.current;
    let keep = false;
    const admit = () => {
      check.admit();
      if (!authority.current() || resultEntryRecovery.read(recoveryKey) !== held
        || pendingEntryRef.current?.operationId !== pendingAtCheck?.operationId) throw new SaveRetiredError();
    };
    setChecking(true);
    try {
      const read = await check.step(() => get<EnteredResult>(`${environment.fhirBaseApi}/diagnostic-order/${encodeURIComponent(orderId)}/result?operationKind=entry`, { ...check.transport, admit }));
      admit();
      if (!entryReadIdentityMatches(read, orderId)) throw new Error('The saved result could not be confirmed.');
      // A Check may end the local hold or the pending entry it saw, never a newer one.
      const candidates = [held?.operationId, pendingAtCheck?.operationId].filter(Boolean);
      const settlement = Array.isArray(read?.entrySettlements)
        ? read.entrySettlements.find(item => candidates.includes(item.operationId) && ['completed', 'superseded', 'refused'].includes(item.outcome)) : undefined;
      if (settlement && held?.operationId === settlement.operationId) {
        resultEntryRecovery.settle(recoveryKey, held);
        entry.current = undefined;
      }
      // An order that never took a report answers with its settlements alone; that answer ends the held entry.
      if (settlement && read?.entryRecovery === undefined && !read?.entryOperation
        && read?.status === undefined && read?.measurements === undefined) {
        setTakeover(undefined);
        if (pendingAtCheck?.operationId === settlement.operationId) {
          setCheckedResult(undefined);
          setCheckedPendingId(settlement.operationId);
        }
        setFailure('The earlier entry has ended. Review the current order before entering a new result.');
        return;
      }
      const recovery = readEntryRecovery(read?.entryRecovery);
      if (read?.entryOperation && !recovery) throw new Error('The unfinished entry could not be read.');
      if (recovery) {
        checkedOwner.current = check;
        keep = true;
        setTakeover({ recovery, held: resultEntryRecovery.read(recoveryKey) });
        setFailure(recovery.canResumeStored ? 'An earlier entry is saved and still needs to finish. Resume that saved entry without sending your current measurements.'
          : 'An earlier entry is still unfinished. Review your measurements, then explicitly take over that entry.');
      } else {
        if (!read || !['preliminary', 'final'].includes(read.status ?? '') || !Array.isArray(read.measurements)
          || !read.measurements.every(item => item && typeof item === 'object'
            && [item.name, item.value, item.unit].every(value => value === undefined || typeof value === 'string'))) throw new Error('The saved result could not be confirmed.');
        setTakeover(undefined);
        setCheckedPendingId(pendingAtCheck?.operationId);
        setCheckedResult(read);
        setFailure(settlement ? 'The earlier entry has ended. Review the saved result before making another change.' : 'A result is on file. The earlier save is still unconfirmed.');
      }
    } catch (error) {
      if (!check.belongs() || isSaveRetired(error) || !authority.current()) return;
      setFailure('The saved result could not be confirmed. Check it again before trying to save.');
    } finally {
      if (check.belongs()) setChecking(false);
      if (!keep) check.retire();
    }
  };

  // WHERE THIS PERSON'S WORK LIVES, which is not one place. A radiologist reaches this screen from
  // Reading and holds no `diagnostics` section, so the queue's own route turns them away -- and
  // "Back to the queue" would have sent somebody who had just written a report to their profile.
  // Found in a browser, one press after the screen it sits on was first reachable by a clinician.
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
            withdrawn={!mayReport || !canManage("diagnostics")}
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
      {mayReport && (uncertain || pendingEntry) && !busy ? (
        <Button className="btn btn-blue" disabled={checking} onClick={() => void checkSavedResult()}>
          {checking ? 'Checking…' : 'Check saved result'}
        </Button>
      ) : null}
      {checkedResult ? (
        <section aria-label="Saved result">
          <p>{checkedResult.status === 'final' ? 'Released result' : 'Saved preliminary result'}</p>
          <dl>{checkedResult.measurements.map((measurement, at) => <div key={at}>
            <dt>{measurement.name ?? 'Measurement not named'}</dt><dd>{[measurement.value, measurement.unit].filter(Boolean).join(' ')}</dd>
          </div>)}</dl>
        </section>
      ) : null}

      {mayReport && (
        <div className="space-y-2">
          <Label htmlFor="result-source">Result source</Label>
          <select id="result-source" value={sourceAssertion ?? ''}
            disabled={busy || checking || uncertain || Boolean(pendingEntry) || canResumeStored || !row?.kind}
            onChange={(event) => {
              const value = event.target.value;
              const assertion = value === 'from-another-record' ? 'from-another-record'
                : isImaging && value === 'my-own-report' ? 'my-own-report'
                : !isImaging && value === 'measured-here' ? 'measured-here' : undefined;
              setSourceChoice(assertion ? { epoch: sourceKind.current.epoch, assertion } : undefined);
            }}>
            <option value="">Source not stated</option>
            {isImaging ? <option value="my-own-report">My own report</option> : <option value="measured-here">Measured here</option>}
            <option value="from-another-record">From another laboratory or record</option>
          </select>
          <p className="text-sm text-secondary">This records your statement about where the result came from.</p>
        </div>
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
      {!isImaging && mayReport && (
        <Card>
          <CardContent className="space-y-3 pt-6">
            <Label>The laboratory report (optional)</Label>
            <LabReportField
              orderId={orderId}
              report={report}
              onChange={setReport}
              disabled={busy || ((uncertain || Boolean(pendingEntry)) && !takeover)}
              mayAttach={() => authority.current() && (!(resultEntryRecovery.read(recoveryKey) || pendingEntry) || Boolean(takeover))}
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
                  onClick={() => { edited.current = true; setObservations((prev) => prev.filter((_, at) => at !== index)); }}
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          ))}

          {!seeded && (
          <Button
            className="btn btn-blue-ghost"
            onClick={() => { edited.current = true; setObservations((prev) => [...prev, blank()]); }}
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
          <Button className="btn btn-blue-ghost" disabled={(!canResumeStored && !submittable) || busy || checking || attaching || ((uncertain || Boolean(pendingEntry)) && !takeover)} onClick={() => void submit(canResumeStored)}>
            {busy ? "Saving…" : canResumeStored ? "Resume saved entry" : takeover ? continuesOwn ? 'Continue unfinished entry' : 'Take over unfinished entry' : "Save draft"}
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
          <Button className="btn btn-blue" disabled={(!canResumeStored && !submittable) || busy || checking || attaching || ((uncertain || Boolean(pendingEntry)) && !takeover)} onClick={() => void submit(canResumeStored)}>
            {busy ? "Recording…" : canResumeStored ? "Resume saved entry" : takeover ? continuesOwn ? 'Continue unfinished entry' : 'Take over unfinished entry' : "Record result"}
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
          withdrawn={!mayReport || !canManage("diagnostics")}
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
