import { useState } from "react";
import { Mail, Send } from "lucide-react";
import { Card } from "../../../components/ui/card";
import { Button } from "../../../components/ui/button";
import type { TeamMembership } from "../../../services";

interface PendingExternalInvitesProps {
  teamId: string;
  members: TeamMembership[];
  resendExternalInvite: (teamId: string, email: string) => Promise<{ status: string }>;
}

// States in which an emailed invitation is still outstanding. Anything else is finished, and the
// server refuses a resend for it - resend must not resurrect a closed invitation.
const OUTSTANDING = new Set(["invited", "pending-patient-approval"]);

const formatExpiry = (iso?: string) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
};

// S1b (client half) - re-send a lost or expired invitation.
//
// WHY IT EXISTS: the invite write is a CONDITIONAL put, so re-inviting an outstanding invite 409s.
// Without a resend there is genuinely no route back from a lost email - the documented dead end in
// the org setup-token pattern, which S1b deliberately did not inherit.
//
// TWO TRUTHS THE UI OWES THE USER, both consequences of how the server re-mints:
// 1. Re-sending INVALIDATES the previous link (the stored digest is overwritten). If the invitee
// still has the first email, resending silently kills it - so this confirms first.
// 2. The old token dies BEFORE the new email is queued, so a send failure leaves the invitee with
// no working link at all. A bare "try again" would understate that; the failure copy says it.
export const PendingExternalInvites = ({
  teamId,
  members,
  resendExternalInvite,
}: PendingExternalInvitesProps) => {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const outstanding = members.filter(
    (member) =>
      member.memberClass === "external-practitioner" &&
      OUTSTANDING.has(member.state) &&
      Boolean(member.inviteEmail),
  );

  if (outstanding.length === 0) return null;

  const resend = async (email: string) => {
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      await resendExternalInvite(teamId, email);
      setConfirming(null);
      setSent(email);
    } catch {
      setError(
        "Could not send the new invitation. The previous link was replaced and may no longer work. Try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="team-section-card ak-card--flat p-4 space-y-3">
      <p className="font-bold flex items-center gap-2">
        <Mail size={16} /> Invitations sent by email
      </p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {sent && <p className="text-sm">A new invitation has been sent to {sent}.</p>}

      <div className="space-y-2">
        {outstanding.map((member) => {
          const email = member.inviteEmail as string;
          const expiry = formatExpiry(member.inviteExpiresAt);
          return (
            <div key={member.memberRef} className="p-2 rounded bg-muted/40 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold truncate">{email}</p>
                  {expiry && <p className="text-xs">Expires {expiry}</p>}
                </div>
                {confirming !== email && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => { setConfirming(email); setError(null); setSent(null); }}
                  >
                    <Send size={14} /> Resend
                  </Button>
                )}
              </div>

              {confirming === email && (
                <div className="space-y-2 rounded border bg-white p-3 text-sm">
                  <p>
                    Sending a new invitation replaces the old one — if they still have the first
                    email, that <span className="font-bold">previous link will stop working</span>.
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => void resend(email)}>
                      {busy ? "Sending…" : "Send a new invitation"}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
};

export default PendingExternalInvites;
