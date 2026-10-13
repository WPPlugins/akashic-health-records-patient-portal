import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Card } from "../../../components/ui/card";
import { Button } from "../../../components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "../../../components/ui/alert-dialog";
import type { CollaborationTeam, TeamMembership, TeamActionRequest } from "../../../services";

type TeamWithMembers = CollaborationTeam & { members: TeamMembership[] };

interface TeamLifecycleSectionProps {
  team: TeamWithMembers;
  teamAction: (teamId: string, request: TeamActionRequest) => Promise<CollaborationTeam>;
  onChanged: () => Promise<void>;
}

// Team-status-driven lifecycle controls (Task 9 brief): an active team can withdraw or dissolve, a
// dormant team can rejoin or dissolve, and a dissolved team gets neither. Withdraw and Dissolve both
// leave the patient's active view of this team, so both navigate back to the list afterward; Rejoin
// keeps the patient on this page and just refreshes state back to "active". Dissolve is the one
// irreversible action, so - unlike Withdraw/Rejoin - it's gated behind a ui/alert-dialog confirm
// instead of firing on a single click (mirrors LocationsPage's delete-room confirm: the destructive
// action is a plain Button inside the dialog, not AlertDialogAction, so it stays open on failure).
export const TeamLifecycleSection = ({ team, teamAction, onChanged }: TeamLifecycleSectionProps) => {
  const navigate = useNavigate();
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDissolve, setConfirmDissolve] = useState<boolean>(false);
  const [confirmReactivate, setConfirmReactivate] = useState<boolean>(false);

  const handleWithdraw = async () => {
    setBusy(true);
    setError(null);
    try {
      await teamAction(team.teamId, { action: "withdraw" });
      await onChanged();
      navigate("/dashboard/collaboration-teams");
    } catch {
      setError("Failed to withdraw from this team. Please try again.");
      setBusy(false);
    }
  };

  const handleRejoin = async () => {
    setBusy(true);
    setError(null);
    try {
      await teamAction(team.teamId, { action: "rejoin" });
      await onChanged();
    } catch {
      setError("Failed to rejoin this team. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const handleDissolve = async () => {
    setBusy(true);
    setError(null);
    try {
      await teamAction(team.teamId, { action: "dissolve" });
      await onChanged();
      navigate("/dashboard/collaboration-teams");
    } catch {
      setError("Failed to dissolve this team. Please try again.");
      setBusy(false);
      setConfirmDissolve(false);
    }
  };

  const handleReactivate = async () => {
    setBusy(true);
    setError(null);
    try {
      await teamAction(team.teamId, { action: "reactivate" });
      await onChanged();
    } catch {
      setError("Failed to reactivate this team. Please try again.");
      setConfirmReactivate(false);
    } finally {
      setBusy(false);
    }
  };

  if (team.status === "dissolved") {
    return (
      <Card className="team-section-card ak-card--flat p-4 space-y-3">
        <p className="text-sm text-secondary">This team has been dissolved.</p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => setConfirmReactivate(true)}>
          Reactivate
        </Button>
        <AlertDialog
          open={confirmReactivate}
          onOpenChange={(open) => {
            if (!busy) setConfirmReactivate(open);
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Reactivate &ldquo;{team.name}&rdquo;?</AlertDialogTitle>
              <AlertDialogDescription>
                This reopens the team. Practitioners who were on it will be re-invited and need to
                accept again before they can take part.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="btn btn-amber" disabled={busy}>Leave it dormant</AlertDialogCancel>
              <Button className="btn btn-blue" disabled={busy} onClick={() => void handleReactivate()}>
                {busy ? "Reactivating..." : "Reactivate"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </Card>
    );
  }

  return (
    <Card className="team-section-card ak-card--flat p-4 space-y-3">
      {/* THE DECK'S WORDS, AND IT CHOSE THEM FOR A REASON IT WRITES DOWN: "a patient reaching for
          the exit may want the reversible door". "Step back" sounds reversible and "Withdraw" does
          not, which matters most to somebody who is about to press one of these by mistake. */}
      {/* The section heading as the deck writes one: a label rather than a title, so the exits do
          not compete with the people above them. Muted rather than the deck's --faint, which our
          own token file reserves for large text and borders. */}
      <p className="team-section-label ak-caption">Ending it</p>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {/* BOTH EXITS WERE BARE TEXT, WHICH IS THE WORST POSSIBLE ARRANGEMENT FOR THIS PAIR.
          A variant does not survive the portal's button reset - it zeroes background, border,
          shadow and colour at id specificity, and that outranks every utility class - so an
          outline Step back and a destructive Dissolve rendered as two identical words. The one
          that ends the team for everybody looked exactly like the one that does not.

          The classes are the deck's own, taken off the frame: a ghost blue for the reversible
          door and a ghost red for the irreversible one, which is the button standard's rule that
          the colour is the purpose. And the deck's wording with them, Dissolve the team rather
          than Dissolve, because the object of the verb is the thing worth being sure about. */}
      <div className="team-section-actions flex gap-2 flex-wrap">
        {team.status === "active" && (
          <Button className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => void handleWithdraw()}>
            Step back
          </Button>
        )}
        {team.status === "dormant" && (
          <Button className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => void handleRejoin()}>
            Rejoin
          </Button>
        )}
        <Button className="btn btn-red-ghost-sm" disabled={busy} onClick={() => setConfirmDissolve(true)}>
          Dissolve the team
        </Button>
      </div>

      <AlertDialog
        open={confirmDissolve}
        onOpenChange={(open) => {
          if (!busy) setConfirmDissolve(open);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Dissolve &ldquo;{team.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This closes the team for every member and ends the access it gave them. Its messages
              stay on record, and you can reactivate it later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="btn btn-amber" disabled={busy}>Keep the team</AlertDialogCancel>
            <Button className="btn btn-red" disabled={busy} onClick={() => void handleDissolve()}>
              {busy ? "Dissolving..." : "Dissolve"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default TeamLifecycleSection;
