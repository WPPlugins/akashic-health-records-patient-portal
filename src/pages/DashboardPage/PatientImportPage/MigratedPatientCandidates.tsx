import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { HttpError } from "../../../services/HttpService.tsx";
import { useMigrationCandidatesService, type MigratedCandidate, type MigratedPatient } from "../../../services/MigrationCandidatesService.tsx";
import { newOperationId, type CandidateDecision } from "../../../services/RecordsService.tsx";
import ImportCandidateRow from "../RecordsPage/ImportCandidateRow.tsx";

interface Props {
  opId: string;
  /** The sha256 of the patient's source id, as the migration keys it. */
  patientKey: string;
  /** records manage; adding an item also needs the clinical write the server checks. */
  mayDecide: boolean;
}

const FAILED: Record<number, string> = {
  403: "Your role cannot see records brought in from your EHR.",
  404: "This patient could not be found in the import.",
};
const failureOf = (error: unknown) => FAILED[(error as { status?: number })?.status ?? 0] ?? "These records could not be read. Try again.";

type Choice = Pick<CandidateDecision, "decision" | "edits" | "confirmed" | "acknowledged">;

const MigratedPatientCandidates = ({ opId, patientKey, mayDecide }: Props) => {
  const { listMigrationCandidates, decideMigratedCandidate } = useMigrationCandidatesService();
  const [patient, setPatient] = useState<MigratedPatient>();
  const [candidates, setCandidates] = useState<MigratedCandidate[]>([]);
  const [next, setNext] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  // A decision that failed is said beside the records; only a failed read replaces them.
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string>();
  const opening = useRef<AbortController | undefined>(undefined);
  // A retried decision keeps its operation id, so a lost answer is replayed rather than applied twice.
  const pending = useRef<Record<string, { key: string; operationId: string }>>({});

  const read = useCallback(async (after?: string) => {
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    const admit = () => { if (controller.signal.aborted) throw new DOMException("Aborted", "AbortError"); };
    setLoading(true);
    setError(undefined);
    try {
      const page = await listMigrationCandidates(opId, patientKey, after, { signal: controller.signal, admit });
      if (controller.signal.aborted) return;
      setPatient(page.patient);
      setCandidates((shown) => (after ? [...shown, ...page.candidates] : page.candidates));
      setNext(page.next);
    } catch (failure) {
      if (!controller.signal.aborted) setError(failureOf(failure));
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [listMigrationCandidates, opId, patientKey]);

  useEffect(() => {
    setPatient(undefined);
    setCandidates([]);
    setNext(undefined);
    pending.current = {};
    void read();
    return () => opening.current?.abort();
  }, [read]);

  const slotOf = (candidate: MigratedCandidate) => candidate.part + "-" + candidate.candidateId;
  const replace = (latest: MigratedCandidate) =>
    setCandidates((all) => all.map((shown) => (slotOf(shown) === slotOf(latest) ? latest : shown)));

  const decide = async (candidate: MigratedCandidate, choice: Choice) => {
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
        ? failure.body as { message?: string; current?: MigratedCandidate; candidate?: MigratedCandidate } | undefined : undefined;
      const latest = body?.current ?? body?.candidate;
      if (latest) replace(latest);
      if (failure instanceof HttpError && failure.status < 500 && body?.message) setNotice(body.message);
      else setUnconfirmed(true);
    } finally {
      setBusy(undefined);
    }
  };

  const held = patient?.state === "held-access";
  return (
    <section className="records-import" aria-label="Records brought in for this patient">
      {error && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>{error}</AlertDescription></Alert>}
      {unconfirmed && <Alert variant="destructive"><AlertCircle className="h-4 w-4" /><AlertDescription>That item was not confirmed. Try again; it will not be added twice.</AlertDescription></Alert>}
      {notice && <Alert><AlertCircle className="h-4 w-4" /><AlertDescription>{notice}</AlertDescription></Alert>}
      {held && (
        <p className="records-note">Waiting for this patient to give your practice access. Nothing is added to their chart until they do.</p>
      )}
      {patient && !error && (
        <>
          {candidates.length === 0 && !loading && !next && <p className="records-note">No records have been read for this patient yet.</p>}
          {candidates.length > 0 && (
            <ul className="records-import__list">
              {candidates.map((candidate) => (
                <ImportCandidateRow key={slotOf(candidate)} candidate={candidate}
                  blocked={held ? "This patient has not given your practice access yet." : undefined}
                  mayDecide={mayDecide} busy={busy === slotOf(candidate)} onDecide={(choice) => void decide(candidate, choice)} />
              ))}
            </ul>
          )}
        </>
      )}
      {loading && <p className="records-loading" role="status"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading</p>}
      {next && !loading && !error && (
        <div className="records-actions">
          <Button className="btn btn-blue-ghost-sm" onClick={() => void read(next)}>Show more</Button>
        </div>
      )}
    </section>
  );
};

export default MigratedPatientCandidates;
