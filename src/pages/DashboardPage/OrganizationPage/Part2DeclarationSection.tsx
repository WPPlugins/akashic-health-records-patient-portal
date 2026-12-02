import { useCallback, useEffect, useRef, useState } from "react";
import { useDirtyReport } from "../../../hooks/useDirtyReport";
import type { Organization } from "fhir/r4";
import { Button } from "../../../components/ui/button";
import { RadioControl } from "../../../components/ui/radio-control";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useOrganizationServiceContext } from "../../../services/OrganizationService";
import { environment } from "../../../environments/environment";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { formatDayMonthYear } from "../../../utils/dateUtils";
import { isSaveRetired, outcomeUnknown, TIMED_OUT_MAY_HAVE_SAVED, useSaveScope, type SaveOperation } from "../../../utils/saveOperation";
import {
  expectedVersionOf,
  isDeclarationChanged,
  PART2_STATUS_LABELS,
  readPart2OnFile,
  type Part2OnFile,
  type Part2Status,
} from "../../../utils/part2Declaration";


const STATUS_OPTIONS = [
  { value: "part2", label: "A Part 2 program" },
  { value: "not-part2", label: "Not a Part 2 program" },
  { value: "mixed", label: "Mixed: some of this practice's programs are Part 2 programs and some are not" },
];
const COVERAGE_OPTIONS = [
  { value: "yes", label: "Yes, every program this practice runs" },
  { value: "no", label: "No, only some of them" },
];

// What is on file for one practice, read by one viewer. A read for another practice or viewer is never shown here.
type Read =
  | { owner: string; state: "reading" }
  | { owner: string; state: "read"; onFile: Part2OnFile }
  | { owner: string; state: "unavailable" };

type Outcome =
  | { kind: "saved"; version: string }
  | { kind: "saved-unread"; version: string }
  | { kind: "saved-unconfirmed"; version: string }
  | { kind: "superseded"; version: string; currentVersion: string }
  | { kind: "moved" }
  | { kind: "refused"; message: string }
  | { kind: "unconfirmed" };

interface Answer {
  status?: Part2Status;
  covers?: "yes" | "no";
}

const NO_ANSWER: Answer = {};

type WriteReceipt = { owner: string; version: string; answer: Answer };
const reconcileRead = (onFile: Part2OnFile, receipt: WriteReceipt): "current" | "superseded" | "unconfirmed" => {
  if (onFile.kind !== "declared") return "unconfirmed";
  const current = onFile.declaration;
  if (current.version === receipt.version) {
    return current.status === receipt.answer.status && current.coversAllPrograms === (receipt.answer.covers === "yes")
      ? "current" : "unconfirmed";
  }
  const currentNumber = Number(current.version);
  const savedNumber = Number(receipt.version);
  return Number.isSafeInteger(currentNumber) && Number.isSafeInteger(savedNumber) && currentNumber > savedNumber
    ? "superseded" : "unconfirmed";
};

const describe = (onFile: Part2OnFile): string => {
  if (onFile.kind === "none") {
    return "No declaration is on file. Records made before you declare your status are left out when a patient shares with a code. Save your status for new records.";
  }
  if (onFile.kind === "unusable") return "A declaration is on file but cannot be read, so it is not used. Save a new one.";
  const { declaration } = onFile;
  return [
    `${PART2_STATUS_LABELS[declaration.status]}.`,
    declaration.coversAllPrograms ? "Covers every program." : "Does not cover every program.",
    `Version ${declaration.version}${declaration.attestedAt ? `, declared ${formatDayMonthYear(declaration.attestedAt)}` : ""}.`,
  ].filter(Boolean).join(" ");
};

/**
 * The form shows the declaration on file. The practice administrator chooses any changes.
 * The server checks the version the administrator saw. The form then reads back the stored answer.
 */
const Part2DeclarationSection = ({ organizationId, onSaved, onDirtyChange }: {
  organizationId: string;
  onSaved?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) => {
  const { setWpOrganization } = useAuthServiceContext();
  const { fetchOrganizationAsCaller, declarePart2Program } = useOrganizationServiceContext();
  const [stored, setStored] = useState<Read>({ owner: "", state: "reading" });
  const [answer, setAnswer] = useState<Answer>(NO_ANSWER);
  const [savePhase, setSavePhase] = useState<"saving" | "checking">();
  const saving = savePhase !== undefined;
  const [outcome, setOutcome] = useState<Outcome>();
  const [generation, setGeneration] = useState(0);
  const confirmedWrite = useRef<WriteReceipt>();
  const scope = useSaveScope(organizationId, () => {
    confirmedWrite.current = undefined;
    setStored({ owner: "", state: "reading" });
    setAnswer(NO_ANSWER);
    setSavePhase(undefined);
    setOutcome(undefined);
    setGeneration((g) => g + 1);
  });
  const read: Read = stored.owner === organizationId ? stored : { owner: organizationId, state: "reading" };

  const publishRead = useCallback((owner: string, organization: Organization, preserveOutcome = false) => {
    const onFile = readPart2OnFile(organization);
    const receipt = confirmedWrite.current?.owner === owner ? confirmedWrite.current : undefined;
    const settled = receipt ? reconcileRead(onFile, receipt) : undefined;
    if (receipt && settled === "unconfirmed") {
      setStored({ owner, state: "unavailable" });
      setOutcome({ kind: "saved-unconfirmed", version: receipt.version });
      return false;
    }
    setStored({ owner, state: "read", onFile });
    setAnswer(NO_ANSWER);
    if (organization.id === owner) setWpOrganization(organization);
    if (receipt && !preserveOutcome) {
      setOutcome(settled === "superseded" && onFile.kind === "declared"
        ? { kind: "superseded", version: receipt.version, currentVersion: onFile.declaration.version }
        : { kind: "saved", version: receipt.version });
    }
    return settled === "current";
  }, [setWpOrganization]);

  const readOrganization = useCallback(
    (operation: SaveOperation) =>
      operation.step(() => fetchOrganizationAsCaller(organizationId, environment.wpData?.installationId, organizationId, operation.transport)),
    [fetchOrganizationAsCaller, organizationId],
  );

  // Every opening reads what is on file now, never a copy held from earlier. A change of practice or viewer retires
  // the scope, which bumps the generation: that is the one trigger, so each change reads once.
  const readNow = useRef(readOrganization);
  readNow.current = readOrganization;
  const ownerNow = useRef(organizationId);
  ownerNow.current = organizationId;
  useEffect(() => {
    const operation = scope.start();
    const owner = ownerNow.current;
    readNow.current(operation).then(
      (organization: Organization) => { if (operation.belongs()) publishRead(owner, organization); },
      (error: unknown) => { if (!isSaveRetired(error) && operation.belongs()) setStored({ owner, state: "unavailable" }); },
    );
    return () => operation.retire();
  }, [scope, generation, publishRead]);

  const reread = () => {
    setOutcome(undefined);
    setAnswer(NO_ANSWER);
    setStored({ owner: organizationId, state: "reading" });
    setGeneration((g) => g + 1);
  };

  const ended = outcome?.kind === "unconfirmed";
  const onFile = read.state === "read" && read.onFile.kind === "declared" ? read.onFile.declaration : undefined;
  const storedAnswer: Answer = onFile
    ? { status: onFile.status, covers: onFile.coversAllPrograms ? "yes" : "no" }
    : NO_ANSWER;
  const draft = { ...storedAnswer, ...answer };
  const changed = draft.status !== storedAnswer.status || draft.covers !== storedAnswer.covers;
  const canSave = read.state === "read" && !!draft.status && !!draft.covers && changed && !saving && !ended;
  useDirtyReport(changed, onDirtyChange);

  const save = async () => {
    const { status, covers } = draft;
    if (!canSave || read.state !== "read" || !status || !covers) return;
    const expectedVersion = expectedVersionOf(read.onFile);
    const operation = scope.start();
    setSavePhase("saving");
    setOutcome(undefined);
    try {
      // The audited writer rejects an answer based on an older declaration version.
      const result = await operation.step(() => declarePart2Program({
        status,
        coversAllPrograms: covers === "yes",
        expectedVersion,
      }, operation.transport), true);
      if (!result || typeof result.version !== "string" || !result.version) {
        setStored({ owner: organizationId, state: "unavailable" });
        setOutcome({ kind: "unconfirmed" });
        return;
      }
      // A later reload cannot present a version older than this confirmed write as current.
      confirmedWrite.current = { owner: organizationId, version: result.version, answer: { status, covers } };
      setSavePhase("checking");
      // What is stored now, read back rather than assumed from the answer.
      try {
        const committed = await readOrganization(operation);
        if (operation.belongs() && publishRead(organizationId, committed)) onSaved?.();
      } catch (error) {
        if (isSaveRetired(error) || !operation.belongs()) return;
        setStored({ owner: organizationId, state: "unavailable" });
        setOutcome({ kind: "saved-unread", version: result.version });
      }
    } catch (error) {
      if (isSaveRetired(error) || !operation.belongs()) return;
      // Another declaration was stored after the one these answers were given against: nothing was written.
      if (isDeclarationChanged(error)) {
        setAnswer(NO_ANSWER);
        setOutcome({ kind: "moved" });
        setStored({ owner: organizationId, state: "reading" });
        try {
          publishRead(organizationId, await readOrganization(operation), true);
        } catch (readError) {
          if (!isSaveRetired(readError) && operation.belongs()) setStored({ owner: organizationId, state: "unavailable" });
        }
        return;
      }
      if (outcomeUnknown(error)) setOutcome({ kind: "unconfirmed" });
      else setOutcome({ kind: "refused", message: relayServerFailure(error, "The declaration could not be saved. Nothing was changed.") });
    } finally {
      if (operation.belongs()) setSavePhase(undefined);
      operation.retire();
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="ak-card__description flex flex-col gap-1">
        <p>Part 2 is a federal privacy rule for certain drug or alcohol treatment programs. Choose the answer that applies to your practice.</p>
        <p>Akashic uses this answer for new records. Older records keep their existing sharing limits.</p>
      </div>

      <section aria-label="On file" className="ak-card ak-card--panel ak-card--muted ak-card--flat flex flex-col gap-1">
        <p className="ak-card__title">On file</p>
        {read.state === "reading" && <p className="ak-card__description">Reading…</p>}
        {read.state === "read" && <p className="ak-card__description">{describe(read.onFile)}</p>}
        {read.state === "unavailable" && (
          <>
            <p className="ak-card__description">
              We could not load the declaration on file, so you cannot save a new one yet.
            </p>
            <Button type="button" variant="outline" className="self-start" onClick={reread}>Try again</Button>
          </>
        )}
      </section>

      <RadioControl
        label="Is this practice a Part 2 program?"
        options={STATUS_OPTIONS}
        selected={draft.status ?? ""}
        disabled={saving || ended || read.state !== "read"}
        onChange={(value) => setAnswer((a) => ({ ...a, status: value as Part2Status }))}
      />
      <RadioControl
        label="Does this answer cover every program this practice runs?"
        options={COVERAGE_OPTIONS}
        selected={draft.covers ?? ""}
        disabled={saving || ended || read.state !== "read"}
        onChange={(value) => setAnswer((a) => ({ ...a, covers: value as "yes" | "no" }))}
      />
      {savePhase && <p role="status">{savePhase === "saving" ? "Saving your answer…" : "Checking the answer on file…"}</p>}
      {outcome?.kind === "saved" && (
        <div className="ak-notice ak-notice--success" role="status">
          <span className="ak-notice__description">Saved. Version {outcome.version} is on file, as shown above.</span>
        </div>
      )}
      {outcome?.kind === "saved-unread" && (
        <div className="ak-notice ak-notice--error" role="alert">
          <span className="ak-notice__description">Saved as version {outcome.version}, but it could not be read back. Try again to check what is on file.</span>
        </div>
      )}
      {outcome?.kind === "saved-unconfirmed" && (
        <div className="ak-notice ak-notice--error" role="alert">
          <span className="ak-notice__description">Saved as version {outcome.version}, but the current declaration could not be confirmed. Try again to check what is on file.</span>
        </div>
      )}
      {outcome?.kind === "superseded" && (
        <div className="ak-notice" role="status">
          <span className="ak-notice__description">Version {outcome.version} was saved. A newer declaration, version {outcome.currentVersion}, is now on file.</span>
        </div>
      )}
      {outcome?.kind === "moved" && (
        <div className="ak-notice ak-notice--error" role="alert">
          <span className="ak-notice__description">The declaration changed since this was opened, so nothing was saved. It now reads as shown above. Answer again.</span>
        </div>
      )}
      {outcome?.kind === "refused" && (
        <div className="ak-notice ak-notice--error" role="alert">
          <span className="ak-notice__description">{outcome.message}</span>
        </div>
      )}
      {outcome?.kind === "unconfirmed" && (
        <div className="ak-notice ak-notice--error" role="alert">
          <span className="ak-notice__description">{TIMED_OUT_MAY_HAVE_SAVED}</span>
          <Button type="button" variant="outline" onClick={reread}>Reload</Button>
        </div>
      )}

      <Button type="button" className="self-start" disabled={!canSave} onClick={() => void save()}>
        {saving ? "Saving…" : "Save declaration"}
      </Button>
    </div>
  );
};

export default Part2DeclarationSection;
