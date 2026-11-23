import { useEffect, useState } from "react";
import { describeBlockedAction } from "../../utils/fetchFailureMessage";
import { SelectControl } from "../ui/select-control";
import type { StaffPass } from "../../utils/messaging/threadPasses";

export interface PassableStaff {
  id: string;
  name: string;
}

const PASSING = "Passing" + String.fromCharCode(0x2026);

/**
 * The desk side of passing a patient conversation on. The desk keeps the conversation; the person it is passed to
 * can read it and answers the patient in a conversation of their own. Only staff ever see this strip.
 */
export const DeskPassStrip = ({ threadId, patientName, intendedFor, passes, staff, nameFor, onPass }: {
  threadId: string;
  patientName?: string;
  /** Who the patient wrote their latest message for, when they chose someone. */
  intendedFor?: PassableStaff;
  passes: StaffPass[];
  staff: PassableStaff[];
  nameFor: (accountId: string) => string | undefined;
  onPass: (practitionerId: string) => Promise<void>;
}) => {
  const alreadyPassed = (id: string) => passes.some((pass) => pass.practitionerId === id);
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();

  useEffect(() => {
    setChoice(intendedFor && !alreadyPassed(intendedFor.id) ? intendedFor.id : "");
    setFailure(undefined);
    // Reset only when another conversation or another intended person is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId, intendedFor?.id]);

  const options = staff.filter((person) => !alreadyPassed(person.id));
  const pass = async () => {
    if (!choice) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await onPass(choice);
      setChoice("");
    } catch (error) {
      setFailure(describeBlockedAction(error, "We could not pass this message on"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ahr-claim-strip flex shrink-0 flex-col gap-2 border-b border-border bg-card px-3 py-2 text-sm" data-testid="desk-pass-strip">
      {intendedFor && (
        <p>{(patientName || "The patient") + " wrote this for " + intendedFor.name + "."}</p>
      )}
      {passes.map((held) => (
        <p key={held.practitionerId} className="ak-field-help">
          {"Passed to " + (nameFor(held.practitionerId) ?? "a colleague") + " to read. The patient cannot see this, and the front desk still replies."}
        </p>
      ))}
      {options.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <SelectControl
            label="Pass to"
            value={choice}
            options={[{ label: "Choose a colleague", value: "" }, ...options.map((person) => ({ label: person.name, value: person.id }))]}
            onChange={setChoice}
          />
          <button type="button" className="btn btn-blue-ghost-sm" disabled={!choice || busy} onClick={() => void pass()}>
            {busy ? PASSING : "Pass"}
          </button>
        </div>
      )}
      {failure && <p role="alert" className="ak-field-error">{failure}</p>}
    </div>
  );
};

/** The recipient side: a desk conversation passed to them, read here and answered in a conversation of their own. */
export const PassedToYouStrip = ({ patientName, passedBy, onMessagePatient }: {
  patientName?: string;
  passedBy?: string;
  onMessagePatient: () => void;
}) => (
  <div className="ahr-claim-strip flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2 text-sm" data-testid="passed-to-you-strip">
    <span>{(passedBy ? passedBy + " at the front desk" : "The front desk") + " passed this message to you."}</span>
    <button type="button" className="btn btn-blue-ghost-sm" onClick={onMessagePatient}>
      {"Message " + (patientName || "the patient")}
    </button>
  </div>
);
