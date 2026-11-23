import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { HttpError } from "../../../services/HttpService.tsx";
import { useMigrationCandidatesService, type MigratedCandidate, type MigratedPatient, type MigratedPatientAccess } from "../../../services/MigrationCandidatesService.tsx";
import { newOperationId, type CandidateDecision } from "../../../services/RecordsService.tsx";
import { viewerEpoch } from "../../../utils/writeThroughHold";
import ImportCandidateRow from "../RecordsPage/ImportCandidateRow.tsx";

interface Props {
  opId: string;
  /** The sha256 of the patient's source id, as the migration keys it. */
  patientKey: string;
  /** records manage; adding an item also needs the clinical write the server checks. */
  mayDecide: boolean;
  accessRefresh?: number;
  onAccessChecked?: (patientKey: string, allowed: boolean) => void;
}

const FAILED: Record<number, string> = {
  403: "Your role cannot see records brought in from your EHR.",
  404: "This patient could not be found in the import.",
};
const failureOf = (error: unknown) => FAILED[(error as { status?: number })?.status ?? 0] ?? "These records could not be read. Try again.";

type Choice = Pick<CandidateDecision, "decision" | "edits" | "confirmed" | "acknowledged">;

const MigratedPatientCandidates = ({ opId, patientKey, mayDecide, accessRefresh, onAccessChecked }: Props) => {
  const { listMigrationCandidates, checkMigrationPatientAccess, decideMigratedCandidate } = useMigrationCandidatesService();
  const [review, setReview] = useState<{ opId: string; patient: MigratedPatient }>();
  const patient = review?.opId === opId && review.patient.key === patientKey ? review.patient : undefined;
  const [candidates, setCandidates] = useState<MigratedCandidate[]>([]);
  const [next, setNext] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // A decision that failed is said beside the records; only a failed read replaces them.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string>();
  const [access, setAccess] = useState<MigratedPatientAccess | "pending" | "checking">("pending");
  const accessRead = useRef<AbortController | undefined>(undefined);
  const opening = useRef<AbortController | undefined>(undefined);
  const pagesLoaded = useRef(0);
  const lastRefresh = useRef(accessRefresh);
  // A retried decision keeps its operation id, so a lost answer is replayed rather than applied twice.
  const pending = useRef<Record<string, { key: string; operationId: string }>>({});

  const read = useCallback(async (after?: string, pages = 1) => {
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    const admit = () => { if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError"); };
    setLoading(true);
    setError(undefined);
    try {
      const transport = { signal: controller.signal, admit };
      let page = await listMigrationCandidates(opId, patientKey, after, transport);
      const entries = [...page.candidates];
      let count = 1;
      while (count < pages && page.next && !controller.signal.aborted) {
        page = await listMigrationCandidates(opId, patientKey, page.next, transport);
        entries.push(...page.candidates);
        count += 1;
      }
      if (controller.signal.aborted) return;
      pagesLoaded.current = (after ? pagesLoaded.current : 0) + count;
      setReview({ opId, patient: page.patient });
      setCandidates((shown) => (after ? [...shown, ...entries] : entries));
      setNext(page.next);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failureOf(failure));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [listMigrationCandidates, opId, patientKey]);

  useEffect(() => {
    setReview(undefined);
    setAccess("pending");
    setCandidates([]);
    setNext(undefined);
    pending.current = {};
    pagesLoaded.current = 0;
    void read();
    return () => opening.current?.abort();
  }, [read]);

  useEffect(() => {
    if (lastRefresh.current === accessRefresh || busy) return;
    lastRefresh.current = accessRefresh;
    // Restart from the first page because new records can change where the old cursor falls.
    void read(undefined, Math.max(1, pagesLoaded.current));
  }, [accessRefresh, busy, read]);

  const canCheck = mayDecide && (patient?.state === "held-access" || patient?.state === "retained" || patient?.state === "reviewing");
  const checkAccess = useCallback(async () => {
    if (!canCheck) return;
    accessRead.current?.abort();
    const controller = new AbortController();
    accessRead.current = controller;
    const viewer = viewerEpoch();
    const current = () => !controller.signal.aborted && viewerEpoch() === viewer;
    const admit = () => { if (!current()) throw new DOMException("Aborted", "AbortError"); };
    setAccess("checking");
    try {
      const standing = await checkMigrationPatientAccess(opId, patientKey, { signal: controller.signal, admit });
      if (!current()) return;
      setAccess(standing);
      if (standing !== "unknown") onAccessChecked?.(patientKey, standing === "allowed");
    } catch {
      if (current()) setAccess("unknown");
    }
  }, [canCheck, checkMigrationPatientAccess, onAccessChecked, opId, patientKey]);

  useEffect(() => {
    void checkAccess();
    return () => accessRead.current?.abort();
  }, [checkAccess, accessRefresh, opId]);

  const slotOf = (candidate: MigratedCandidate) => candidate.part + "-" + candidate.candidateId;
  const replace = (latest: MigratedCandidate) =>
    setCandidates((all) => all.map((shown) => (slotOf(shown) === slotOf(latest) ? latest : shown)));

  const decide = async (candidate: MigratedCandidate, choice: Choice) => {
    if (busy || loading) return;
    const slot = slotOf(candidate);
    const key = JSON.stringify(choice) + candidate.version + candidate.digest;
    if (pending.current[slot]?.key !== key) pending.current[slot] = { key, operationId: newOperationId() };
    setBusy(slot);
    setUnconfirmed(false);
    setNotice(undefined);
    try {
      replace(await decideMigratedCandidate(opId, patientKey, candidate,
        { operationId: pending.current[slot].operationId, expectedVersion: candidate.version, digest: candidate.digest, ...choice }));
      delete pending.current[slot];
    } catch (failure) {
      const body = failure instanceof HttpError
        ? failure.body as { reason?: string; message?: string; current?: MigratedCandidate; candidate?: MigratedCandidate } | undefined : undefined;
      const latest = body?.current ?? body?.candidate;
      if (latest) replace(latest);
      if (failure instanceof HttpError && failure.status === 409 && body?.reason === "held-access") {
        accessRead.current?.abort();
        setAccess("held");
        setReview(current => current?.opId === opId && current.patient.key === patientKey
          ? { ...current, patient: { ...current.patient, state: "held-access" } } : current);
        onAccessChecked?.(patientKey, false);
      } else if (failure instanceof HttpError && failure.status < 500 && body?.message) setNotice(body.message);
      else setUnconfirmed(true);
    } finally {
      setBusy(undefined);
    }
  };

  const held = access === "held" || (patient?.state === "held-access" && access !== "allowed");
  const checkingAccess = canCheck && (access === "pending" || access === "checking");
  const accessFailed = canCheck && access === "unknown";
  const blocked = checkingAccess ? "Checking this patient's access."
    : accessFailed ? "Check this patient's access before adding records."
    : held ? "This patient has not given your practice access yet." : undefined;
  return (
    <section className="records-import" aria-label="Records brought in for this patient">
      {error && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}
      {unconfirmed && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>That item was not confirmed. Try again; it will not be added twice.</AlertDescription></Alert>}
      {notice && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription>{notice}</AlertDescription></Alert>}
      {(checkingAccess || accessFailed || held) && (
        <div className="records-actions">
          {checkingAccess && <p role="status">Checking this patient's access…</p>}
          {accessFailed && <p role="alert">We could not check the patient's access. Try again.</p>}
          {held && !checkingAccess && !accessFailed && (
            <p className="records-note">Waiting for this patient to give your practice access. Nothing is added to their chart until they do.</p>
          )}
          {canCheck && (
            <Button className="btn btn-blue-ghost-sm" disabled={checkingAccess}
              onClick={() => void checkAccess()}>Check patient access</Button>
          )}
        </div>
      )}
      {patient && !error && (
        <>
          {candidates.length === 0 && !loading && !next && <p className="records-note">No records have been read for this patient yet.</p>}
          {candidates.length > 0 && (
            <ul className="records-import__list">
              {candidates.map((candidate) => (
                <ImportCandidateRow key={slotOf(candidate)} candidate={candidate}
                  blocked={blocked}
                  mayDecide={mayDecide} busy={Boolean(busy) || loading} onDecide={(choice) => void decide(candidate, choice)} />
              ))}
            </ul>
          )}
        </>
      )}
      {loading && <p className="records-loading" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading</p>}
      {next && !loading && !error && (
        <div className="records-actions">
          <Button className="btn btn-blue-ghost-sm" disabled={Boolean(busy)} onClick={() => void read(next)}>Show more</Button>
        </div>
      )}
    </section>
  );
};

export default MigratedPatientCandidates;
