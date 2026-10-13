import { useCallback, useEffect, useRef, useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import type { Patient } from "fhir/r4";
import { AlertCircle, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Button } from "../../../components/ui/button.tsx";
import PatientSearch from "../../../components/PatientSearch/PatientSearch";
import { newOperationId, recordsConflict, useRecordsService, type RecordsRequest } from "../../../services/RecordsService.tsx";
import { useRecordsIntakeService, type RecordsFaxItem, type RecordsIntake, type RecordsWrite } from "../../../services/RecordsIntakeService.tsx";
import { formatDateTime } from "../../../utils/dateUtils";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { actionAttempt, stillOpen, type ActionAttempt, type ReferralRequestScope } from "../../../utils/referralRequestScope";
import { isSaveRetired, useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import RecordsImportReview from "./RecordsImportReview.tsx";

interface Props {
  request: RecordsRequest;
  /** Whether this caller may take steps on the request now. */
  canStep: boolean;
  /** Whether this caller holds the authority to work the request at all; losing it retires every step under way. */
  mayAct?: boolean;
  onRequest: (request: RecordsRequest) => void;
}

const STATE_WORDS: Record<RecordsIntake["state"], string> = {
  "awaiting-upload": "Not received yet: uploading, or still being checked for safety",
  received: "Received, not filed yet",
  filed: "Filed to the chart",
};

// An upload and its check run as one action, so it gets longer than a single save.
const ACTION_LIFETIME_MS = 10 * 60 * 1000;

// One panel per request and the practice that holds it: a different one is a new panel, so nothing from the
// last one shows here, and every call it makes is sent under that practice.
const RecordsOriginals = (props: Props) =>
  <OriginalsOf key={props.request.organizationId + ":" + props.request.requestId} {...props} />;

const OriginalsOf = ({ request, canStep, mayAct = canStep, onRequest }: Props) => {
  const organizationId = request.organizationId;
  const { listIntakes, originalLink } = useRecordsService();
  const { uploadOriginal, receiveOriginal, takeFax, matchPatient, fileOriginal, listFaxItems } = useRecordsIntakeService();
  const form = useForm();
  const [intakes, setIntakes] = useState<RecordsIntake[]>();
  const [faxes, setFaxes] = useState<RecordsFaxItem[]>();
  const [patient, setPatient] = useState<Patient | null>(null);
  const [matching, setMatching] = useState(!request.patient);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const fileInput = useRef<HTMLInputElement>(null);
  // A retried step keeps its operation id, so a lost answer is replayed rather than applied twice.
  const pending = useRef<{ key: string; operationId: string }>();
  const accepting = request.state === "awaiting-records" || request.state === "records-received";

  // Every call belongs to this panel's request, practice and viewer: admitted by it, sent under its practice,
  // and retired when any of them changes or the panel goes. Nothing a retired call started is sent, shown or opened.
  const lives = useSaveScope(organizationId + ":" + request.requestId);
  const scopeOf = useCallback((life: SaveOperation): ReferralRequestScope =>
    ({ admit: life.admit, signal: life.transport.signal, organizationId }), [organizationId]);
  // A step is also bound to the authority to work the request: losing it retires every step under way for good,
  // so getting it back does not revive one.
  const mayActNow = useRef(mayAct);
  mayActNow.current = mayAct;
  const attempts = useRef(new Set<ActionAttempt>());
  // The step that set busy, so only it clears busy; a retired step's late finally never clears a newer one.
  const busyBy = useRef<ActionAttempt>();
  const lostAuthority = useRef(false);
  useEffect(() => {
    if (mayAct) {
      // Back from a loss: read where the request stands, since a retired step may have landed before it went.
      if (lostAuthority.current) {
        lostAuthority.current = false;
        void reload();
      }
      return;
    }
    lostAuthority.current = true;
    attempts.current.forEach((attempt) => attempt.retire());
    attempts.current.clear();
    busyBy.current = undefined;
    setBusy(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on a change of authority, not on every new reload
  }, [mayAct]);
  const actionScope = (): ActionAttempt => {
    const attempt = actionAttempt(scopeOf(lives.start(ACTION_LIFETIME_MS)), () => mayActNow.current);
    attempts.current.add(attempt);
    attempt.signal.addEventListener("abort", () => attempts.current.delete(attempt), { once: true });
    return attempt;
  };

  // Only the latest list answer is shown: an earlier read that lands late never replaces a newer one.
  const reads = useRef(0);
  const reload = useCallback(async () => {
    const life = lives.start();
    const scope = scopeOf(life);
    const run = ++reads.current;
    try {
      const list = await listIntakes(request.requestId, scope) as RecordsIntake[];
      if (run === reads.current && stillOpen(scope)) setIntakes(list);
    } catch (failure) {
      if (run !== reads.current || isSaveRetired(failure) || !stillOpen(scope)) return;
      console.error("Error reading the originals of a records request:", failure);
      setError(relayServerFailure(failure, "The originals could not be read."));
    } finally {
      life.retire();
    }
  }, [listIntakes, lives, scopeOf, request.requestId]);

  // Read again whenever the request moves, so a step taken in another window shows here too.
  useEffect(() => { void reload(); }, [reload, request.version]);

  // A step written from the request version it starts on; a step that follows another in the same action
  // passes that answer, so it does not send the version the first one already moved past.
  const step = async <T extends { request: RecordsRequest }>(
    key: string,
    run: (write: RecordsWrite, scope: ReferralRequestScope) => Promise<T>,
    from: RecordsRequest = request,
    // A step chained to another in one action shares its attempt; the action owns and retires it.
    shared?: ActionAttempt,
  ): Promise<T | undefined> => {
    const scope = shared ?? actionScope();
    const full = key + "@" + from.version;
    if (pending.current?.key !== full) pending.current = { key: full, operationId: newOperationId() };
    busyBy.current = scope;
    setBusy(key);
    setError(undefined);
    setNotice(undefined);
    try {
      const answer = await run({ operationId: pending.current.operationId, expectedVersion: from.version }, scope);
      if (!stillOpen(scope)) return undefined;
      pending.current = undefined;
      onRequest(answer.request);
      return answer;
    } catch (failure) {
      if (isSaveRetired(failure) || !stillOpen(scope)) return undefined;
      const conflict = recordsConflict(failure);
      if (conflict?.current) {
        pending.current = undefined;
        onRequest(conflict.current);
      }
      if (conflict) setNotice(conflict.code === "scan" ? "The file is still being checked for safety. Check again in a minute." : conflict.message);
      else {
        console.error("Error on a records original:", failure);
        setError(relayServerFailure(failure, "That step was not confirmed. Try again; it will not be applied twice."));
      }
      return undefined;
    } finally {
      if (busyBy.current === scope) {
        busyBy.current = undefined;
        setBusy(undefined);
      }
      if (stillOpen(scope)) void reload();
      if (!shared) scope.retire();
    }
  };

  const upload = async (file: File | undefined) => {
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    if (file.type !== "application/pdf") { setNotice("Originals are filed as PDF."); return; }
    const attempt = actionScope();
    try {
      const opened = await step("upload", (write, scope) => uploadOriginal(request.requestId, write, file, scope), request, attempt);
      if (opened && stillOpen(attempt)) await check(opened.intake.intakeId, opened.request, attempt);
    } finally {
      attempt.retire();
    }
  };

  const check = (intakeId: string, from?: RecordsRequest, shared?: ActionAttempt) =>
    step("receive-" + intakeId, (write, scope) => receiveOriginal(request.requestId, intakeId, write, scope), from, shared);

  const showFaxes = async () => {
    const life = lives.start();
    const scope = scopeOf(life);
    setError(undefined);
    try {
      const items = await listFaxItems(scope);
      if (stillOpen(scope)) setFaxes(items);
    } catch (failure) {
      if (isSaveRetired(failure) || !stillOpen(scope)) return;
      console.error("Error reading the Records fax queue:", failure);
      setError(relayServerFailure(failure, "The received faxes could not be read."));
    } finally {
      life.retire();
    }
  };

  const open = async (intakeId: string) => {
    const life = lives.start();
    const scope = scopeOf(life);
    setError(undefined);
    try {
      const { url } = await originalLink(request.requestId, intakeId, scope);
      if (!stillOpen(scope)) return;
      window.open(url, "_blank", "noopener");
    } catch (failure) {
      if (isSaveRetired(failure) || !stillOpen(scope)) return;
      const conflict = recordsConflict(failure);
      if (conflict) setNotice(conflict.code === "scan" ? "The file is still being checked for safety." : conflict.message);
      else setError(relayServerFailure(failure, "The original could not be opened."));
    } finally {
      life.retire();
    }
  };

  const filedAny = intakes?.some((intake) => intake.state === "filed") ?? false;

  return (
    <section className="records-originals" aria-label="Originals received">
      <h2 className="records-history-title">Originals received</h2>
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {notice && (
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>{notice}</AlertDescription>
        </Alert>
      )}

      <div className="records-originals__patient">
        <p className="records-note">
          {request.patient ? "Patient matched. Originals are filed to that chart." : "Match the patient before filing. Nothing is filed until then."}
        </p>
        {canStep && request.patient && !filedAny && !matching && (
          <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => setMatching(true)}>Change patient</Button>
        )}
        {canStep && matching && !filedAny && (
          <div className="records-form">
            <FormProvider {...form}>
              <PatientSearch context="records-intake" label="Search patients" placeholder="Name or full phone number"
                disabled={!!busy} onPatientSelected={setPatient} />
            </FormProvider>
            <div className="records-actions">
              <Button className="btn btn-blue" disabled={!patient?.id || !!busy}
                onClick={async () => {
                  if (!patient?.id) return;
                  if (await step("match", (write, scope) => matchPatient(request.requestId, patient.id as string, write, scope))) setMatching(false);
                }}>
                Match this patient
              </Button>
            </div>
          </div>
        )}
      </div>

      {!intakes && !error && <p className="records-loading"><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Loading originals</p>}
      {intakes && intakes.length === 0 && <p className="records-note">Nothing received yet.</p>}
      {intakes && intakes.length > 0 && (
        <ul className="records-list ak-card-list">
          {intakes.map((intake) => (
            <li key={intake.intakeId} className="records-original ak-card">
              <span className="records-row__who">{intake.channel === "fax" ? "Received fax" : "Uploaded original"}</span>
              <span className="records-row__state">{STATE_WORDS[intake.state]}</span>
              <span className="records-row__meta">Added {formatDateTime(intake.createdAt)}</span>
              <div className="records-actions records-original__actions">
                {intake.state === "awaiting-upload" && canStep && (
                  <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void check(intake.intakeId)}>Check again</Button>
                )}
                {intake.state !== "awaiting-upload" && (
                  <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void open(intake.intakeId)}>Open</Button>
                )}
                {intake.state === "received" && canStep && (
                  <Button className="btn btn-blue" disabled={!request.patient || !!busy}
                    onClick={() => void step("file-" + intake.intakeId, (write, scope) => fileOriginal(request.requestId, intake.intakeId, write, scope))}>
                    File to chart
                  </Button>
                )}
              </div>
              {intake.state !== "awaiting-upload" && (
                <div className="records-original__review">
                  <RecordsImportReview request={request} intake={intake} mayWork={canStep} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {canStep && accepting && (
        <div className="records-actions">
          <input ref={fileInput} type="file" accept="application/pdf" className="sr-only" aria-label="Choose an original to upload"
            onChange={(event) => void upload(event.target.files?.[0])} />
          <Button className="btn btn-blue-ghost" disabled={!!busy} onClick={() => void showFaxes()}>Take a received fax</Button>
          <Button className="btn btn-blue-tonal" disabled={!!busy} onClick={() => fileInput.current?.click()}>
            {busy === "upload" ? "Uploading" : "Upload an original"}
          </Button>
        </div>
      )}

      {faxes && canStep && accepting && (
        <div className="records-originals__faxes">
          {faxes.length === 0 && <p className="records-note">No received faxes are waiting for Records.</p>}
          {faxes.length > 0 && (
            <ul className="records-list ak-card-list">
              {faxes.map((fax) => (
                <li key={fax.faxItemId} className="records-original ak-card">
                  <span className="records-row__who">{fax.label ?? "Received fax"}</span>
                  <span className="records-row__state">{fax.kind === "records" ? "In Records" : "Not sorted yet"}</span>
                  <span className="records-row__meta">
                    {[fax.receivedAt ? "Received " + formatDateTime(fax.receivedAt) : undefined, fax.pages ? fax.pages + " pages" : undefined].filter(Boolean).join(", ")}
                  </span>
                  <div className="records-actions records-original__actions">
                    <Button className="btn btn-blue" disabled={!!busy || fax.kind !== "records" || fax.document !== "held"}
                      onClick={async () => {
                        if (await step("fax-" + fax.faxItemId, (write, scope) => takeFax(request.requestId, fax.faxItemId, write, scope))) setFaxes(undefined);
                      }}>
                      Take for this request
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};

export default RecordsOriginals;
