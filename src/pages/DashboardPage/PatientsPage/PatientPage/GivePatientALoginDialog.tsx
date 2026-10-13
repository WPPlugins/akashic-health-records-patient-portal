import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../../components/ui/dialog.tsx";
import { Input } from "../../../../components/ui/input.tsx";
import { useDependentService } from "../../../../services/DependentService";
import { EMAIL_PATTERN } from "../../../../utils/registerPatientRequirements";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";

/**
 * - GIVING A LOGIN TO A PATIENT WHO WAS REGISTERED WITHOUT ONE.
 *
 * **Spencer, 2026-08-22:** *"make sure if/when the patient does create an account the record can be
 * picked up by that new account."*
 *
 * **THIS WRITES NO NEW ENDPOINT, AND THAT IS THE CARD'S INSTRUCTION.** `Patient/{id}/activate` already
 * attaches a Cognito login to an EXISTING record - the server has accepted a STAFF caller for it since
 *, described there as *"the PRACTICE-MEDIATED CLAIM, Spencer's guaranteed floor: a
 * practice always has a channel to its patient, so staff verify identity in person and activate the
 * login."* **The whole gap was that nothing in the product could reach it.**
 *
 * **WHY IT ATTACHES RATHER THAN CREATES, which is the entire point of the card:** the Cognito user is
 * minted with the existing patient id pre-set, so **the record and its full history carry over**. A second
 * registration would fork a duplicate, and duplicates are far more expensive to reconcile than to prevent.
 *
 * **IT IS GUARDED BY A MUTEX AND THAT MATTERS HERE MORE THAN USUAL.** `activationClaim` is a
 * conditional write whose own comment names this hazard - *"two logins, one child"*. A record that never
 * had an email is a path it was not written against, so the card asks for that to be proven in a browser
 * rather than assumed.
 */

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  /** Optional for the same reason the sibling dialogs make it optional: a record may have no name yet. */
  patientName?: string;
  /** Refetch the record so the new login email appears without a reload. */
  onActivated: () => void;
}

export default function GivePatientALoginDialog({
  open,
  onOpenChange,
  patientId,
  patientName,
  onActivated,
}: Props) {
  const { activateChildLogin } = useDependentService();

  // A record may carry no name yet; "this patient" is the honest fallback rather than an empty gap.
  const subject = patientName?.trim() || "this patient";

  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (open) {
      setEmail("");
      setError(undefined);
      setSubmitting(false);
    }
  }, [open]);

  const emailValid = EMAIL_PATTERN.test(email.trim());

  const submit = async () => {
    if (!emailValid || submitting) return;
    setSubmitting(true);
    setError(undefined);

    try {
      await activateChildLogin(patientId, email.trim());
      toast.success(`${subject} can now sign in with ${email.trim()}.`);
      onActivated();
      onOpenChange(false);
    } catch (activateError) {
      // Relayed rather than replaced. The server distinguishes "this record already has a login" from
      // a genuine failure, and a receptionist needs to know WHICH - the first means somebody already did
      // this and the account exists, which is not an error they should retry.
      setError(relayServerFailure(activateError, "Could not create the login. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Give {subject} a login</DialogTitle>
          <DialogDescription>
            {/* 🚨 SAY WHAT THIS DOES TO THE RECORD, because the alternative a receptionist would otherwise
                reach for is registering the patient again — which forks a duplicate. */}
            This account can access their existing record and history. No duplicate record is created.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1">
          <label className="text-sm font-medium" htmlFor="give-login-email">
            Email address <span className="text-destructive">*</span>
          </label>
          <Input
            id="give-login-email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={submitting}
            placeholder="patient@example.com"
          />
          {email.trim() && !emailValid && (
            <p className="text-xs text-destructive">Enter a valid email address.</p>
          )}
          <p className="text-xs text-muted-foreground">
            {/* ⚠️ The honest limit, stated where it is acted on: staff are the ones who verified this
                person in the room. The system cannot check that, and pretending otherwise would make the
                confirmation feel like a check rather than an attestation. */}
            Only do this once you are sure this is the right person — you are vouching that they are.
          </p>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}

        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn btn-blue"
            onClick={() => void submit()}
            disabled={!emailValid || submitting}
          >
            {submitting ? "Creating login…" : "Create login"}
          </button>
          <button
            type="button"
            className="btn btn-red-ghost"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            Cancel
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
