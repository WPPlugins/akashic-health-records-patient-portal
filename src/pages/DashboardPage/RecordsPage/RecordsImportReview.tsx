import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "../../../components/ui/alert-dialog.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { HttpError } from "../../../services/HttpService.tsx";
import {
  newOperationId, useRecordsService,
  type CandidateDecision, type ImportCandidate, type PriorImport, type RecordsCallScope, type RecordsImport, type RecordsIntake, type RecordsRequest,
} from "../../../services/RecordsService.tsx";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { isSaveRetired, isSaveTimedOut, SAVE_DEADLINE_MS, useSaveScope } from "../../../utils/saveOperation";
import ImportCandidateRow from "./ImportCandidateRow.tsx";
import { leftOut } from "./recordsImportWords.ts";
import { useSubjectBirthDate } from "../../../services/PatientService.tsx";

interface Props {
  request: RecordsRequest;
  intake: RecordsIntake;
  /** records manage; adding an item also needs the clinical write the server checks. */
  mayWork: boolean;
}

const POLL_MS = 5000;
/** How long one read may take before it is stopped and offered again. */
const READ_DEADLINE_MS = 20_000;
/** How long the screen keeps checking a reading in progress before it stops and asks. */
const WAIT_FOR_READING_MS = 10 * 60 * 1000;

type Waiting = "polling" | "hidden" | "stopped";

// A refusal says who can do it, so the person knows whom to ask. Adding needs clinical authority and the patient's permission.
const ADD_REFUSED = "Only a clinician at this practice, with the patient's current permission, can add records to this chart.";
const MANAGE_REFUSED = "Only staff with the Records requests permission at this practice can do this.";
// A refusal written by the gateway (awsErrorType set) carries policy text, never a reason a person can use.
const refusalWords = (failure: HttpError, who: string): string => {
  const said = failure.awsErrorType ? undefined : (failure.body as { message?: unknown } | undefined)?.message;
  return typeof said === "string" && said.trim() ? said.trim().replace(/\.?$/, ". ") + who : who;
};

/**
 * One opening of one original's reading. Every request it sends is admitted by this opening, pinned to the request's
 * practice and cancelled when the opening retires; nothing it receives is shown after that.
 */
const ImportReviewOpening = ({ request, intake, mayWork, opening }: Props & { opening: string }) => {
  const [retired, setRetired] = useState(false);
  // Retirement is permanent: nothing this opening scheduled may start a request under whoever replaced it.
  const ended = useRef(false);
  const lives = useSaveScope(opening, () => { ended.current = true; setRetired(true); });
  const callScope = useRef<RecordsCallScope>();
  const { listImports, startImport, getImport, decideCandidate, declineRemainingCandidates } = useRecordsService(() => callScope.current);
  const [record, setRecord] = useState<RecordsImport>();
  const [candidates, setCandidates] = useState<ImportCandidate[]>([]);
  // The import and attempt the items on screen were read for; another reading's items are never offered under this one.
  const [itemsOf, setItemsOf] = useState<string>();
  // Where the next page of this reading starts; none once the last page is on screen.
  const [nextPage, setNextPage] = useState<string>();
  const [paging, setPaging] = useState(false);
  const pagingNow = useRef(false);
  const readingOf = (r: RecordsImport) => r.importId + "#" + r.attempt;
  const [loaded, setLoaded] = useState(false);
  // Only the matched patient's own birth date, and only while that patient is the one open here.
  const birthDate = useSubjectBirthDate(request.patient ? { subject: { reference: `Patient/${request.patient.id}` } } : undefined);
  const [busy, setBusy] = useState<string>();
  const [bulkProgress, setBulkProgress] = useState(0);
  const [bulkComplete, setBulkComplete] = useState<string>();
  const bulkRunning = useRef(false);
  const mayWorkNow = useRef(mayWork);
  mayWorkNow.current = mayWork;
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // A refused decision is said in its own item's row, where the person pressed the button.
  const [refusedOn, setRefusedOn] = useState<Record<string, string>>({});
  const [waiting, setWaiting] = useState<Waiting>("polling");
  const readingSince = useRef<number>();
  // A retried step keeps its operation id, so a lost answer is replayed rather than applied twice.
  const pending = useRef<Record<string, { key: string; operationId: string }>>({});

  /** Runs one call under this opening; undefined means the opening retired and the answer is dropped. */
  const owned = useCallback(async <T,>(work: () => Promise<T>, write = false, deadlineMs = READ_DEADLINE_MS): Promise<T | undefined> => {
    if (ended.current) return undefined;
    const operation = lives.start(deadlineMs);
    try {
      return await operation.step(() => {
        callScope.current = { admit: operation.transport.admit, signal: operation.transport.signal, organizationId: request.organizationId };
        try {
          return work();
        } finally {
          callScope.current = undefined;
        }
      }, write);
    } catch (failure) {
      if (isSaveRetired(failure)) return undefined;
      throw failure;
    } finally {
      operation.retire();
    }
  }, [lives, request.organizationId]);

  const show = (answer: { import: RecordsImport; candidates: ImportCandidate[]; cursor?: string }) => {
    setRecord(answer.import);
    setCandidates(answer.candidates);
    setNextPage(answer.cursor);
    setItemsOf(readingOf(answer.import));
    if (answer.import.state === "recognizing") readingSince.current ??= Date.now();
  };

  const read = useCallback(async (importId: string) => {
    const answer = await owned(() => getImport(request.requestId, importId));
    if (answer) show(answer);
    return answer;
  }, [getImport, owned, request.requestId]);

  const failed = (failure: unknown, fallback: string) => {
    if (failure instanceof HttpError && failure.status === 403) setError(refusalWords(failure, MANAGE_REFUSED));
    else if (isSaveTimedOut(failure)) setError(failure.message);
    else setError(relayServerFailure(failure, fallback));
  };

  useEffect(() => {
    void (async () => {
      try {
        const imports = await owned(() => listImports(request.requestId));
        if (!imports) return;
        const latest = imports.filter((entry) => entry.intakeId === intake.intakeId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
        if (latest) await read(latest.importId);
        setLoaded(true);
      } catch (failure) {
        console.error("Error reading an outside records import:", failure);
        failed(failure, "What was read from this original could not be loaded.");
        setLoaded(true);
      }
    })();
  // Once per opening: a new request or original is a new opening, mounted fresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // While the original is read, ask again on an interval: never while the page is hidden, never past a bound, and a
  // failed ask stops and says so rather than leaving a spinner with nothing behind it.
  useEffect(() => {
    if (retired || record?.state !== "recognizing" || waiting === "stopped") return undefined;
    if (document.hidden) {
      setWaiting("hidden");
      const back = () => { if (!document.hidden) setWaiting("polling"); };
      document.addEventListener("visibilitychange", back);
      return () => document.removeEventListener("visibilitychange", back);
    }
    if (Date.now() - (readingSince.current ?? Date.now()) > WAIT_FOR_READING_MS) {
      setWaiting("stopped");
      return undefined;
    }
    // Hiding after the ask is scheduled cancels it; the ask is admitted again when it fires.
    const hide = () => { if (document.hidden) setWaiting("hidden"); };
    document.addEventListener("visibilitychange", hide);
    const timer = window.setTimeout(() => {
      if (ended.current) return;
      if (document.hidden) { setWaiting("hidden"); return; }
      // Started again once; if that fails it stays stopped, and Check again starts it again.
      if (unfinishedStructured(record)) { setWaiting("stopped"); void begin(); return; }
      read(record.importId).catch((failure) => {
        failed(failure, "Whether the reading finished could not be checked.");
        setWaiting("stopped");
      });
    }, POLL_MS);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read, record, retired, waiting]);

  const checkAgain = async () => {
    if (!record) return;
    if (unfinishedStructured(record)) { await begin(); return; }
    setError(undefined);
    readingSince.current = Date.now();
    setWaiting("polling");
    try {
      await read(record.importId);
    } catch (failure) {
      failed(failure, "Whether the reading finished could not be checked.");
      setWaiting("stopped");
    }
  };

  // A structured original is read by the request that starts it, with no worker behind it: one left reading was
  // interrupted, and starting it again finishes it from what it already stored. A scanned one has a worker; it is waited on.
  const unfinishedStructured = (shown: RecordsImport) => mayWork && shown.adapter === "fhir-bundle" && shown.state === "recognizing";

  const operationFor = (slot: string, key: string) => {
    if (pending.current[slot]?.key !== key) pending.current[slot] = { key, operationId: newOperationId() };
    return pending.current[slot].operationId;
  };

  const begin = async () => {
    setBusy("start");
    setError(undefined);
    try {
      const opened = await owned(() => startImport(request.requestId, intake.intakeId, operationFor("start", String(record?.attempt ?? 0))), true, SAVE_DEADLINE_MS);
      if (!opened) return;
      delete pending.current.start;
      setRecord(opened);
      readingSince.current = Date.now();
      setWaiting("polling");
      if (opened.state === "ready") await loadItems(opened.importId);
    } catch (failure) {
      console.error("Error starting an outside records import:", failure);
      failed(failure, "Reading the original did not start. Try again; it will not start twice.");
    } finally {
      setBusy(undefined);
    }
  };

  // A started import's items, read on their own: if they cannot be loaded the screen says so and asks again.
  const loadItems = async (importId: string) => {
    try {
      await read(importId);
    } catch (failure) {
      console.error("Error reading an outside records import:", failure);
      failed(failure, "The items read from this original could not be loaded.");
    }
  };

  // The next page is added below what is on screen, so items being corrected or decided stay as they are.
  const loadMore = async () => {
    if (!record || !nextPage || pagingNow.current) return;
    pagingNow.current = true;
    setPaging(true);
    setError(undefined);
    const reading = readingOf(record);
    try {
      const answer = await owned(() => getImport(request.requestId, record.importId, { cursor: nextPage }));
      if (!answer || readingOf(answer.import) !== reading) return;
      setCandidates((shown) => {
        const seen = new Set(shown.map((c) => c.candidateId));
        return [...shown, ...answer.candidates.filter((c) => !seen.has(c.candidateId))];
      });
      setNextPage(answer.cursor);
    } catch (failure) {
      console.error("Error reading more outside records:", failure);
      failed(failure, "More records could not be loaded. Try again.");
    } finally {
      pagingNow.current = false;
      setPaging(false);
    }
  };

  const loadAgain = async () => {
    if (!record) return;
    setBusy("items");
    setError(undefined);
    await loadItems(record.importId);
    setBusy(undefined);
  };

  const decide = async (candidate: ImportCandidate, choice: Pick<CandidateDecision, "decision" | "edits" | "confirmed" | "acknowledged">) => {
    if (!record || itemsOf !== readingOf(record) || bulkRunning.current) return;
    const operationId = operationFor(candidate.candidateId, JSON.stringify(choice) + candidate.version + candidate.digest);
    setBusy(candidate.candidateId);
    setError(undefined);
    setNotice(undefined);
    setRefusedOn(({ [candidate.candidateId]: _earlier, ...rest }) => rest);
    // A decision's answer is the candidate alone; what the review read of the chart stays with it until the next read.
    const replace = (next: ImportCandidate) =>
      setCandidates((all) => all.map((c) => (c.candidateId === next.candidateId
        ? { ...next, possibleDuplicates: c.possibleDuplicates, alreadyImported: c.alreadyImported, priorCheck: c.priorCheck } : c)));
    try {
      const answer = await owned(() => decideCandidate(request.requestId, record.importId, candidate.candidateId,
        { operationId, expectedVersion: candidate.version, digest: candidate.digest, ...choice }), true, SAVE_DEADLINE_MS);
      if (!answer) return;
      delete pending.current[candidate.candidateId];
      replace(answer.candidate);
    } catch (failure) {
      const body = failure instanceof HttpError
        ? failure.body as { reason?: string; message?: string; current?: ImportCandidate; candidate?: ImportCandidate; alreadyImported?: PriorImport[] } | undefined : undefined;
      if (failure instanceof HttpError && failure.status === 409 && body?.reason === "read-again") {
        setRecord((shown) => shown?.importId === record.importId ? { ...shown, current: false } : shown);
      }
      const latest = body?.current ?? body?.candidate;
      if (latest) replace(latest);
      // Refused over what the chart holds now: those copies, as they stand, are what the reviewer looks at next.
      if (body?.alreadyImported) {
        const found = body.alreadyImported;
        setCandidates((all) => all.map((c) => (c.candidateId === candidate.candidateId ? { ...c, alreadyImported: found } : c)));
      }
      if (failure instanceof HttpError && failure.status === 403) {
        const words = refusalWords(failure, choice.decision === "accept" || choice.decision === "retry" ? ADD_REFUSED : MANAGE_REFUSED);
        setRefusedOn((now) => ({ ...now, [candidate.candidateId]: words }));
      } else if (failure instanceof HttpError && failure.status < 500 && !failure.awsErrorType && body?.message) setNotice(body.message);
      else failed(failure, "That item was not confirmed. Try again; it will not be added twice.");
    } finally {
      setBusy(undefined);
    }
  };

  const declineRest = async () => {
    if (!record || record.state !== "ready" || itemsOf !== readingOf(record) || busy || pagingNow.current
      || bulkRunning.current || !mayWorkNow.current) return;
    const { importId, attempt, version } = record;
    const review = readingOf(record) + "#" + version;
    const operationId = operationFor("decline-rest", review);
    bulkRunning.current = true;
    setBusy("decline-rest");
    setBulkProgress(0);
    setError(undefined);
    setNotice(undefined);
    setRefusedOn({});
    let cursor: string | undefined;
    let processed = 0;
    try {
      do {
        if (!mayWorkNow.current) return;
        const turn = await owned(() => declineRemainingCandidates(request.requestId, importId, {
          attempt, expectedVersion: version, operationId, ...(cursor ? { cursor } : {}),
        }), true, SAVE_DEADLINE_MS);
        if (!turn) return;
        if (turn.cursor && (turn.cursor === cursor || turn.processed < 1)) throw new Error("Some items may still need a decision. Review the list and try again.");
        processed += turn.processed;
        setBulkProgress(processed);
        cursor = turn.cursor;
      } while (cursor);
      delete pending.current["decline-rest"];
      setBulkComplete(review);
      await loadItems(importId);
      setNotice("Remaining items declined.");
    } catch (failure) {
      if (mayWorkNow.current) await loadItems(importId);
      failed(failure, "Some items may still need a decision. Review the list and try again.");
    } finally {
      bulkRunning.current = false;
      setBusy(undefined);
    }
  };

  if (retired) return null;
  const blocked = !request.patient ? "Match the patient before adding anything to a chart."
    : intake.state !== "filed" ? "File the original to the chart first, so every item keeps the page it came from."
    : record?.current === false ? "Read this original again before adding: this reading may be missing restrictions the import now keeps." : undefined;
  const readable = intake.state === "received" || intake.state === "filed";
  if (!loaded) return <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading</p>;

  return (
    <section className="records-import" aria-label="Items read from this original">
      {error && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}
      {notice && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription>{notice}</AlertDescription></Alert>}

      {!record && readable && mayWork && (
        <div className="records-actions">
          <Button className="btn btn-blue-tonal" disabled={!!busy} onClick={() => void begin()}>Read into the record</Button>
        </div>
      )}
      {record?.state === "recognizing" && waiting !== "stopped" && (
        <p className="records-loading" role="status">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {waiting === "hidden" ? " Reading the original. Checking again when you come back to this page." : " Reading the original. This can take a minute."}
        </p>
      )}
      {record?.state === "recognizing" && waiting === "stopped" && (
        <div className="records-import__failed">
          <p className="records-note">The original is still being read, or whether it finished could not be checked.</p>
          <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void checkAgain()}>Check again</Button>
        </div>
      )}
      {record?.state === "failed" && (
        <div className="records-import__failed">
          <p className="records-note">{record.failure ?? "The original could not be read."} Add items by hand from the original.</p>
          {mayWork && <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void begin()}>Read again</Button>}
        </div>
      )}
      {record?.state === "ready" && itemsOf !== readingOf(record) && (
        <div className="records-import__failed">
          {busy ? (
            <p className="records-loading" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading the items read from this original.</p>
          ) : (
            <>
              <p className="records-note">The items read from this original could not be loaded.</p>
              <Button className="btn btn-blue-ghost" onClick={() => void loadAgain()}>Load items</Button>
            </>
          )}
        </div>
      )}
      {record?.state === "ready" && itemsOf === readingOf(record) && (
        <>
          <p className="records-import__summary">
            {!candidates.length ? "Nothing in this original could be offered as an item."
              : record.counts && record.counts.candidates > candidates.length
                ? `${record.counts.candidates} items were read from this original. Review each item against the original before adding it.`
                : "Review each item against the original before adding it."}
          </p>
          {record.sourcePatient && (record.sourcePatient.name || record.sourcePatient.birthDate) && (
            <p className="records-note">
              The original names {[record.sourcePatient.name, record.sourcePatient.birthDate && "born " + record.sourcePatient.birthDate].filter(Boolean).join(", ")}. Check that is the matched patient.
            </p>
          )}
          {leftOut(record.counts).map((line) => <p key={line} className="records-note">{line}</p>)}
          {record.current === false && (
            <div className="records-import__failed">
              <p className="records-note">This original was read before the import last changed. Read it again to see what it offers now.</p>
              {mayWork && <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void begin()}>Read again</Button>}
            </div>
          )}
          {mayWork && bulkComplete !== readingOf(record) + "#" + record.version && (nextPage || candidates.some((item) => item.decision === "pending")) && (
            <div className="records-actions">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button className="btn btn-blue-ghost" disabled={Boolean(busy) || paging}>Decline the rest</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Decline the remaining items?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This declines every item from this original that still needs a decision, including items on later pages.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction variant="destructive" onClick={() => void declineRest()}>Decline remaining items</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              {busy === "decline-rest" && (
                <p className="records-note" role="status">
                  Declining remaining items. {bulkProgress > 0 && `Checked ${bulkProgress} items so far.`}
                </p>
              )}
            </div>
          )}
          <ul className="records-import__list">
            {candidates.map((candidate) => (
              <ImportCandidateRow key={candidate.candidateId} candidate={candidate} blocked={blocked} refused={refusedOn[candidate.candidateId]} birthDate={birthDate} mayDecide={mayWork && busy !== "decline-rest"}
                busy={busy === candidate.candidateId} onDecide={(choice) => void decide(candidate, choice)} />
            ))}
          </ul>
          {nextPage && (
            <div className="records-actions">
              <p className="records-note">Showing {candidates.length} of {record.counts?.candidates ?? candidates.length}.</p>
              <Button className="btn btn-blue-ghost" disabled={paging || busy === "decline-rest"} onClick={() => void loadMore()}>
                {paging && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}More records to review
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  );
};

/** Reads one received original into items and lets a person add or decline each one; nothing reaches the chart unread. */
const RecordsImportReview = (props: Props) => {
  // A different practice, request or original is a different opening: mounted fresh, so nothing of the last one shows.
  const opening = [props.request.organizationId, props.request.requestId, props.intake.intakeId].join("|");
  return <ImportReviewOpening key={opening} {...props} opening={opening} />;
};

export default RecordsImportReview;
