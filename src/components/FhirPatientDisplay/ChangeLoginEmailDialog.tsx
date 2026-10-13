import { useCallback, useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useLoginEmailChangeService } from "../../services";
import { HttpError } from "../../services/HttpService.tsx";

// The three server steps map to three dialog steps; 'done' is the terminal confirmation.
// email -> POST request (code emailed to the CURRENT address)
// verify-current -> POST verify-current (proves control of the current address - the gate)
// verify-new -> POST verify-new (confirms the new address, server commits)
type Step = "email" | "verify-current" | "verify-new" | "done";

// The login-email endpoints, like DuplicateMatch, return curated user-safe messages (no account
// enumeration, no internal detail), so showing the server's text is intentional and scoped here.
const serverMessage = (err: unknown): string | undefined => {
  if (err instanceof HttpError && err.message.trim().length > 0) {
    return err.message.trim();
  }
  return undefined;
};

// Mirror of the server's deliberately-permissive shape check: reject only what obviously is not an
// address, and let Cognito be the authority on deliverability.
const looksLikeEmail = (value: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // The address the account currently signs in with, for display only.
  currentLoginEmail: string | undefined;
  // Called after a successful commit so the parent can refresh the displayed Login Email.
  onChanged?: () => void;
};

const ChangeLoginEmailDialog = ({ open, onOpenChange, currentLoginEmail, onChanged }: Props) => {
  const { requestChange, verifyCurrent, verifyNew, cancelChange, resendCode } = useLoginEmailChangeService();

  const [step, setStep] = useState<Step>("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState("");
  const [code, setCode] = useState("");
  const [pendingChangeId, setPendingChangeId] = useState("");
  const [maskedCurrentEmail, setMaskedCurrentEmail] = useState("");
  const [maskedNewEmail, setMaskedNewEmail] = useState("");

  const resetState = useCallback(() => {
    setStep("email");
    setBusy(false);
    setError(null);
    setNewEmail("");
    setCode("");
    setPendingChangeId("");
    setMaskedCurrentEmail("");
    setMaskedNewEmail("");
  }, []);

  // Best-effort abandon of any in-flight change on the server, then reset the dialog. Fire-and-forget:
  // the record is TTL-reaped anyway, so a failed cancel must not trap the user in the dialog.
  const abandonAndReset = useCallback(async () => {
    try {
      await cancelChange();
    } catch {
      /* ignore — the pending change expires on its own */
    }
    resetState();
  }, [cancelChange, resetState]);

  // Radix fires this for backdrop/Esc/explicit close. Abandon in-flight state so a reopened dialog
  // starts clean and a mistyped new address isn't left blocking the next attempt.
  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (!next && step !== "done" && (pendingChangeId || step !== "email")) {
        void abandonAndReset();
      } else if (!next) {
        resetState();
      }
      onOpenChange(next);
    },
    [step, pendingChangeId, abandonAndReset, resetState, onOpenChange],
  );

  const submitEmail = useCallback(async () => {
    setError(null);
    const trimmed = newEmail.trim();
    if (!looksLikeEmail(trimmed)) {
      setError("Enter a valid email address.");
      return;
    }
    if (currentLoginEmail && trimmed.toLowerCase() === currentLoginEmail.toLowerCase()) {
      setError("That is already your login email.");
      return;
    }

    setBusy(true);
    try {
      let res;
      try {
        res = await requestChange(trimmed);
      } catch (err) {
        // 409 => a change is already in flight (e.g. an earlier abandoned attempt). Clear it and retry
        // once so "start over" always works despite the one-change-per-patient guard.
        if (err instanceof HttpError && err.status === 409) {
          await cancelChange();
          res = await requestChange(trimmed);
        } else {
          throw err;
        }
      }
      setPendingChangeId(res.pendingChangeId);
      setMaskedCurrentEmail(res.maskedCurrentEmail);
      setCode("");
      setStep("verify-current");
    } catch (err) {
      setError(serverMessage(err) ?? "Could not start the change. Please try again.");
    } finally {
      setBusy(false);
    }
  }, [newEmail, currentLoginEmail, requestChange, cancelChange]);

  const submitCurrentCode = useCallback(async () => {
    setError(null);
    if (code.trim().length === 0) return;

    setBusy(true);
    try {
      const res = await verifyCurrent(pendingChangeId, code.trim());
      setMaskedNewEmail(res.maskedNewEmail);
      setCode("");
      setStep("verify-new");
    } catch (err) {
      setError(serverMessage(err) ?? "That code could not be verified. Please try again.");
    } finally {
      setBusy(false);
    }
  }, [code, pendingChangeId, verifyCurrent]);

  const submitNewCode = useCallback(async () => {
    setError(null);
    if (code.trim().length === 0) return;

    setBusy(true);
    try {
      const res = await verifyNew(pendingChangeId, code.trim());
      setStep("done");
      if (res.tagSynced) {
        toast.success("Your login email was changed.");
      } else {
        // Committed in Cognito; only the display tag lagged. Not an error for the patient.
        toast.success("Your login email was changed. It may take a moment to appear here.");
      }
      onChanged?.();
    } catch (err) {
      setError(serverMessage(err) ?? "That code could not be verified. Please try again.");
    } finally {
      setBusy(false);
    }
  }, [code, pendingChangeId, verifyNew, onChanged]);

  /**
 * Another copy of the code, on whichever step is asking. Both verify steps sit on a 10-minute OTP
 * and the server's own refusals say "Request a new one." - before this existed the only way to obey
 * that instruction was Cancel, which abandons the change and spends a fresh 30-minute window.
 *
 * The request carries the pendingChangeId and NOTHING else. Which address receives the code is
 * decided server-side from the record's status, so this can never be talked into mailing the
 * current-address code to the new address - the gate verify-current exists to be.
 */
  const resend = useCallback(async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await resendCode(pendingChangeId);
      // Clear the superseded code: leaving it in the box invites resubmitting the one that just
      // stopped working, which is the loop this control exists to break.
      setCode("");
      if (step === "verify-current") {
        setMaskedCurrentEmail(res.maskedEmail);
      } else {
        setMaskedNewEmail(res.maskedEmail);
      }
    } catch (err) {
      setError(serverMessage(err) ?? "Could not send another code. Please try again.");
    } finally {
      setBusy(false);
    }
  }, [pendingChangeId, step, resendCode]);

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader className="text-start">
          <DialogTitle className="ak-overlay__title flex items-center gap-2">
            <KeyRound size={16} /> Change Login Email
          </DialogTitle>
          <DialogDescription>
            {step === "email" && "Enter the new email address you want to sign in with."}
            {step === "verify-current" &&
              `We sent a code to your current login email (${maskedCurrentEmail}). Enter it to confirm it's you.`}
            {step === "verify-new" &&
              `We sent a code to ${maskedNewEmail}. Enter it to finish the change.`}
            {step === "done" && "Your login email has been updated."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p className="ak-field-error" role="alert">
            {error}
          </p>
        )}

        {step === "email" && (
          <Input
            type="email"
            autoFocus
            placeholder="new@email.com"
            value={newEmail}
            disabled={busy}
            onChange={(e) => setNewEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !busy && void submitEmail()}
            aria-label="New login email"
          />
        )}

        {(step === "verify-current" || step === "verify-new") && (
          <Input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            placeholder="6-digit code"
            value={code}
            disabled={busy}
            onChange={(e) => setCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || busy) return;
              void (step === "verify-current" ? submitCurrentCode() : submitNewCode());
            }}
            aria-label="Verification code"
          />
        )}

        {step === "done" && (
          <p className="ak-body">
            You'll use <strong>{maskedNewEmail}</strong> to sign in from now on. Your previous
            address has been notified and can no longer be used to sign in.
          </p>
        )}

        <DialogFooter>
          {step === "done" ? (
            <Button className="btn btn-blue w-full" onClick={() => handleOpenChange(false)}>
              Done
            </Button>
          ) : (
            <>
              <Button
                className="btn btn-red-ghost"
                disabled={busy}
                onClick={() => handleOpenChange(false)}
              >
                Cancel
              </Button>
              {step === "email" && (
                <Button className="btn btn-blue" disabled={busy} onClick={() => void submitEmail()}>
                  {busy ? "Sending…" : "Send code"}
                </Button>
              )}
              {/* 🔴 THE RESEND MUST BE ON SCREEN WHILE A CODE IS OUTSTANDING — the same rule
                  PatientSettingsPage, StaffSmsVerificationDialog and DuplicateMatchPrompt already
                  follow. Both verify steps get it, because both can be the one the patient is
                  stranded on. */}
              {(step === "verify-current" || step === "verify-new") && (
                <Button className="btn btn-amber-ghost" disabled={busy} onClick={() => void resend()}>
                  {busy ? "Sending…" : "Send a new code"}
                </Button>
              )}
              {step === "verify-current" && (
                <Button
                  className="btn btn-blue"
                  disabled={busy || code.trim().length === 0}
                  onClick={() => void submitCurrentCode()}
                >
                  {busy ? "Verifying…" : "Verify"}
                </Button>
              )}
              {step === "verify-new" && (
                <Button
                  className="btn btn-blue"
                  disabled={busy || code.trim().length === 0}
                  onClick={() => void submitNewCode()}
                >
                  {busy ? "Verifying…" : "Confirm change"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default ChangeLoginEmailDialog;
