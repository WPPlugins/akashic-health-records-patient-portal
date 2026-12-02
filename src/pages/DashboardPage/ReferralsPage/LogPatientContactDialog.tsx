import { useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Textarea } from "../../../components/ui/textarea";
import { useReferralWorkbenchService, type ReferralContactAttempt } from "../../../services/ReferralWorkbenchService";
import { ReferralContactHistory } from "./ReferralContactHistory";
import { stillOpen, type ReferralRequestScope } from "../../../utils/referralRequestScope";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { useReferralContactRecovery } from "../../../hooks/useReferralContactRecovery";
import { useKeyedRead } from "../../../hooks/useKeyedRead";
import { formatDate } from "../../../utils/dateUtils";
import { formatPhoneNumber, phoneCallHref } from "../../../utils/phoneNumber";
import { ReferralContactRecovery } from "./ReferralContactRecovery";
import { outcomeUnknown } from "../../../utils/saveOperation";
import "./referralDialog.css";
import type { ReferralQueueRow } from "../../../hooks/useReferralQueue";
import {
  REFERRAL_CLOSURE_REASON_CHOICES,
  REFERRAL_CLOSURE_REASON_LABELS,
  type ReferralClosureReason,
} from "../../../utils/referralClosureReason";

/**
 * - THE ONE THING AN INBOUND REFERRAL NEEDS A COORDINATOR TO DO: reach the patient.
 *
 * WHY THE INBOUND ROW HAD NO ACTION AT ALL, and why the answer is NOT the send workbench.
 * ruled that workbench must never open on a referral somebody else sent - *"offering 'record a phone call'
 * on it would invite a coordinator to log the other practice's work as our own."* That reasoning is
 * right and is not reversed here. **What it withheld was the only action inbound had, and nothing
 * replaced it.**
 *
 * THE WORK IS DIFFERENT, SO THE CONTROL IS DIFFERENT. Outbound, a coordinator contacts a PRACTICE to
 * send a referral. Inbound, the referral is already here and the job is getting the patient through the
 * door - ringing them, leaving a message, ringing again. This records OUR practice contacting OUR
 * patient. No cross-organization write exists in it: the attempt lives on this practice's own Task, which
 * is the org boundary the contact record was designed around.
 *
 * LOGGING A CALL DOES NOT CLOSE THE REFERRAL, AND THE COPY SAYS SO OUT LOUD. Spencer ruled 2026-08-24
 * that **booking the patient is what closes it** - the appointment is the evidence the coordinator did
 * their job, and a "mark it done" button beside it would be a hand-kept record of the same fact that
 * drifts from it. A coordinator who logs three calls and books nobody still has an open referral.
 *
 * ADDED THE OTHER EXIT, and it is NOT that button. Spencer ruled (b): a referral this practice
 * will never book is **closed with a reason the SENDING practice can read**, because *"they declined"* and
 * *"we sent it to the wrong place"* lead them to do different things for a patient who still needs care.
 * It lives in this dialog rather than behind a control of its own because a coordinator opens this row
 * asking one question - *what happened with this referral?* - and "I chased them" and "this is never going
 * to happen" are two answers to it, not two features.
 * Still a FIXED LIST, never free text: the reason crosses into another organization.
 */

export type LogPatientContactDialogProps = {
  /** The inbound queue row being worked, or `null` when the dialog is closed. */
  row: ReferralQueueRow | null;
  onOpenChange: (open: boolean) => void;
  onRecorded: () => void;
  /** The opening this dialog belongs to: its requests are admitted by it, and nothing is shown once it retires. */
  scope?: ReferralRequestScope;
};

export const LogPatientContactDialog = ({
  row,
  onOpenChange,
  onRecorded,
  scope,
}: LogPatientContactDialogProps) => {
  const { readContactHistory, recordContact, closeReferral, readInboundPatientDetails } = useReferralWorkbenchService();
  const detailsTaskId = scope && row?.state !== "expired" && row?.state !== "withdrawn" ? row?.taskId : undefined;
  const patientDetails = useKeyedRead(detailsTaskId, async (taskId) =>
    scope ? readInboundPatientDetails(taskId, scope) : undefined,
  );
  const details = patientDetails.status === "ready" ? patientDetails.value : undefined;
  const phone = formatPhoneNumber(details?.patientPhone ?? "");
  const callHref = phoneCallHref(details?.patientPhone);

  const [editedRecipient, setEditedRecipient] = useState<string>();
  const recipient = editedRecipient ?? phone;
  const [spokeWith, setSpokeWith] = useState("");
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** - the closure reason, chosen from a fixed list. `null` until the coordinator picks one. */
  const [reason, setReason] = useState<ReferralClosureReason | null>(null);
  /** Which outcome the confirmation is about, so it does not tell a coordinator the wrong thing. */
  const [closed, setClosed] = useState(false);
  const recovery = useReferralContactRecovery(row, scope);
  const contactUnconfirmed = recovery.held;
  const [recordedContacts, setRecordedContacts] = useState<{ taskId: string; contacts?: ReferralContactAttempt[] }>();
  const contacts = recovery.contacts ?? (recordedContacts && recordedContacts.taskId === row?.taskId ? recordedContacts.contacts : row?.contacts);
  const linkedSender = Boolean(row?.requesterOrganizationId?.trim()
    || /^Organization\/[^/?#\s]+$/.test(row?.requesterReference ?? ""));
  const detailsHeading = useRef<HTMLHeadingElement>(null);
  // Scheduled and expired are terminal: the server refuses to close them, so the exit is not offered.
  const finished = row?.state === "scheduled" || row?.state === "expired";

  const reset = () => {
    setEditedRecipient(undefined);
    setSpokeWith("");
    setOutcome("");
    setBusy(false);
    setSaved(false);
    setError(null);
    setReason(null);
    setClosed(false);
    setRecordedContacts(undefined);
  };

  const close = (open: boolean) => {
    if (!open) reset();
    onOpenChange(open);
  };

  const logCall = async () => {
    if (!row?.taskId || busy || contactUnconfirmed) return;

    setBusy(true);
    setError(null);
    try {
      const contacts = await recovery.record({
        method: "phone",
        recipient: recipient.trim() || undefined,
        spokeWith: spokeWith.trim() || undefined,
        outcome: outcome.trim() || undefined,
        // A FULL ISO INSTANT WITH AN OFFSET. FHIR's dateTime grammar allows a naked local time and the
        // resource INVARIANT does not, so HealthLake 400s it - `toISOString` is always UTC-qualified
        //.
        occurredAt: new Date().toISOString(),
      }, scope, recordContact);
      if (!stillOpen(scope)) return;
      setRecordedContacts({ taskId: row.taskId, contacts });
      setSaved(true);
      onRecorded();
    } catch (failure: unknown) {
      // Never closes on failure: a coordinator who saw it vanish would believe the attempt was on the
      // record, and the next one would ring a patient who has already been rung three times today.
      if (!stillOpen(scope)) return;
      setError(outcomeUnknown(failure)
        ? null
        : relayServerFailure(failure, "That call could not be recorded. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  /**
 * - close it, with the reason the sender will read.
 *
 * IT SENDS THE ORDER ID, NOT THE TASK ID, unlike the contact log above - and the difference is the
 * org boundary. A contact attempt is our own account of our own work; the state and its reason live on
 * the SHARED order because the sending practice reads the same fact we wrote.
 */
  const closeIt = async () => {
    if (!row?.orderId || !reason) return;

    setBusy(true);
    setError(null);
    try {
      await closeReferral(row.orderId, reason, scope);
      if (!stillOpen(scope)) return;
      setClosed(true);
      setSaved(true);
      onRecorded();
    } catch (failure: unknown) {
      // Never closes the dialog on failure, same as the contact path: a coordinator who saw it vanish
      // would believe the sending practice had been told, and nobody would chase it again.
      if (!stillOpen(scope)) return;
      setError(relayServerFailure(failure, "That referral could not be closed. Nothing was changed."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={Boolean(row)} onOpenChange={close}>
      <DialogContent className="ak-dialog referral-rfdlg max-w-none gap-0 p-0" onOpenAutoFocus={(event) => {
        if (detailsHeading.current) {
          event.preventDefault();
          detailsHeading.current.focus();
        }
      }}>
        <DialogHeader className="ak-overlay__header">
          <DialogTitle>Record contact with the patient</DialogTitle>
          <DialogDescription className="ak-overlay__description">
            {row?.requesterDisplay
              ? `Referral from ${row.requesterDisplay}. Log what happened when you tried to reach the patient, so the next person knows.`
              : "Log what happened when you tried to reach the patient, so the next person knows."}
          </DialogDescription>
        </DialogHeader>

        <div className="ak-overlay__body space-y-3">
          {row && (
            <section aria-label="Referral details" className="space-y-2 border-b border-border pb-3">
              <h3 ref={detailsHeading} tabIndex={-1} className="ak-label">Referral details</h3>
              <dl className="space-y-2 break-words">
                <div>
                  <dt className="ak-label">Patient</dt>
                  <dd>{row.patientDisplay?.trim() || "Not recorded"}</dd>
                </div>
                <div>
                  <dt className="ak-label">Reason for referral</dt>
                  <dd className="whitespace-pre-wrap">{row.reasonText || "Not recorded"}</dd>
                </div>
                <div>
                  <dt className="ak-label">Requested service</dt>
                  <dd>{row.requestedService || "Not specified"}</dd>
                </div>
                {details && (
                  <>
                    <div>
                      <dt className="ak-label">Patient phone</dt>
                      <dd>{callHref ? <a className="text-primary underline" href={callHref}>{phone}</a> : phone || "Not recorded"}</dd>
                    </div>
                    <div>
                      <dt className="ak-label">Date of birth</dt>
                      <dd>{formatDate(details.patientBirthDate) || "Not recorded"}</dd>
                    </div>
                  </>
                )}
              </dl>
              {patientDetails.status === "pending" && <p role="status">Loading patient details…</p>}
              {patientDetails.status === "failed" && <p>Patient phone and date of birth could not be loaded.</p>}
            </section>
          )}
          <ReferralContactHistory contacts={contacts} />
          <ReferralContactRecovery recovery={recovery} read={readContactHistory} onReconciled={(contacts) => {
            if (!row?.taskId) return;
            setRecordedContacts({ taskId: row.taskId, contacts });
            setEditedRecipient(undefined); setSpokeWith(""); setOutcome(""); setError(null); setSaved(false);
            onRecorded();
          }} />
          {saved ? (
            <Alert>
              <AlertDescription>
                {/* ⛔ SAYS WHAT IS STILL OUTSTANDING. A coordinator who reads "recorded" as "handled" stops
                    chasing, and a referral nobody chases is a patient who never reaches the specialist —
                    the exact failure this queue exists to prevent. */}
                {closed
                  ? linkedSender
                    ? 'Closed. The practice that sent this referral can see the reason. No notice was sent from here.'
                    : 'Closed. We are not sure the practice that sent this referral can see the reason. No notice was sent from here, so contact them yourself if needed.'
                  : 'Recorded against this referral. It stays in the queue until the patient has an appointment.'}
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="ak-label block" htmlFor="patient-call-number">
                  Number called
                </label>
                <Input
                  id="patient-call-number"
                  type="tel"
                  value={recipient}
                  onChange={(event) => setEditedRecipient(event.target.value)}
                  placeholder="(555) 555-0123"
                />
              </div>
              <div>
                <label className="ak-label block" htmlFor="patient-call-person">
                  Who you spoke with
                </label>
                {/* ⭐ Not always the patient — a spouse, a parent, a care home. Naming who answered is what
                    lets the next coordinator pick the call back up. */}
                <Input
                  id="patient-call-person"
                  value={spokeWith}
                  onChange={(event) => setSpokeWith(event.target.value)}
                  placeholder="The patient, or whoever answered"
                />
              </div>
              <div>
                <label className="ak-label block" htmlFor="patient-call-outcome">
                  What happened
                </label>
                <Textarea
                  id="patient-call-outcome"
                  value={outcome}
                  onChange={(event) => setOutcome(event.target.value)}
                  placeholder="Left a voicemail, wrong number, wants a Tuesday morning, asked us to call back…"
                  rows={3}
                />
              </div>

              {/* 🚪 CARD 700 — THE QUEUE'S SECOND EXIT, in the same dialog rather than behind another button.
                  ⭐ Deliberately one workflow: a coordinator opens this row asking *"what happened with this
                  referral?"*, and the honest answers are "I chased them" and "this is never going to
                  happen". Two separate controls would make the second one feel like an admin action rather
                  than an outcome, and the outcome is what the sending practice is waiting on.
                  ⛔ Booking is the OTHER exit and is not offered here — it happens in Appointments and
                  closes the referral by itself (card 675). */}
              {!finished && (
              <div className="border-t border-border pt-3">
                <p className="ak-label">Not going to happen?</p>
                <p className="ak-field-help">
                  {linkedSender
                    ? 'Close it and the practice that sent it will see why, so they can decide what this patient needs next.'
                    : 'Close it with a reason. No notice will be sent from here; contact the sender separately if needed.'}
                </p>

                {/* THE HOUSE `.btn` SYSTEM, NOT THE SHADCN PRIMITIVE, AND THE REASON IS MEASURED.
                    With `variant="outline"` / `variant="default"` all four of these computed to
                    background `rgba(0,0,0,0)`, `border-top-width: 0px` and `box-shadow: none` in
                    body ink - four runs of plain text, indistinguishable from the sentence above
                    them. The id-scoped normalization in section 3A strips fill, border and shadow
                    from the whole primitive to keep the host WordPress theme out, and it is
                    load-bearing, so it is NOT touched.
                    Worse than flat: picking one changed nothing visible. The only computed
                    difference between chosen and unchosen was `border-top-color`, on a border whose
                    width is 0, so a coordinator choosing the reason another practice will read got
                    no confirmation that they had chosen anything.
                    `.btn[aria-pressed="true"]` already exists for exactly this - it is the rule the
                    record-stream filters and permission matrices use - and this dialog was already
                    writing `aria-pressed`. So the selected state costs no new colour and no new
                    pixel value: unchosen is `.btn-blue-ghost` (transparent, primary border, primary
                    text), chosen fills with `--primary` under `--primary-foreground`. */}
                <div className="mt-2 flex flex-wrap gap-2">
                  {REFERRAL_CLOSURE_REASON_CHOICES.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      className="btn btn-blue-ghost"
                      aria-pressed={reason === choice}
                      onClick={() => setReason(choice)}
                    >
                      {REFERRAL_CLOSURE_REASON_LABELS[choice]}
                    </button>
                  ))}
                </div>

                {/* ⛔ DISABLED UNTIL A REASON IS PICKED. Closing with no reason is precisely the "too quiet"
                    outcome the ruling rejected — the sender could not tell it from a referral gone stale —
                    and the server refuses it anyway, so offering it here would only produce an error. */}
                <button
                  type="button"
                  className="btn btn-green mt-3"
                  disabled={busy || !reason}
                  onClick={() => void closeIt()}
                >
                  {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Close this referral
                </button>
              </div>
              )}
            </div>
          )}

          {error && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter className="ak-overlay__footer">
          <Button variant="ghost" onClick={() => close(false)} disabled={busy}>
            {saved ? "Close" : "Cancel"}
          </Button>
          {!saved && (
            /* `.btn-blue` for the same measured reason the reason chips
               above already carry, and this footer is where those two fixes stopped. The bare
               primitive computes to a transparent fill in body ink with no border, so the one
               control that records the call drew character-for-character like the `Cancel` beside
               it - same fill, same ink, same radius, same height. `Cancel` stays a ghost on
               purpose: it draws no box either way, so only the primary needed to come back. */
            <button
              type="button"
              className="btn btn-blue"
              onClick={() => void logCall()}
              disabled={busy || contactUnconfirmed}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Record this call
            </button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default LogPatientContactDialog;
