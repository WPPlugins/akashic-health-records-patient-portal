import { useCallback, useEffect, useState } from "react";
import {
  useClinicianInvitationService,
  type ClinicianInvitation,
} from "../../../services/ClinicianInvitationService";
import { RowStatus, type RowStatusTone } from "../../../components/ui/row-meta";
import { PersonBadge } from "../../../components/ui/person-badge";
import { Button } from "../../../components/ui/button.tsx";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { usePracticeUnlocked } from "../../../utils/practiceUnlocked";
import { invitesAClinician } from "../../../utils/clinicianInvitationState";

const INVITATION_REREAD_MS = 60_000;

const isOpen = (invitation: ClinicianInvitation): boolean =>
  invitation.status === "pending" || invitation.status === "expired";

/** Still waited on: not yet accepted, or accepted without the membership having been recorded. */
export const isAwaited = (invitation: ClinicianInvitation): boolean =>
  isOpen(invitation) || (invitation.status === "accepted" && !invitation.practitionerRoleId);

/** Each state an HR reader has to act on differently, kept distinct rather than folded into "pending". */
export const invitationState = (invitation: ClinicianInvitation): { text: string; tone: RowStatusTone } => {
  if (invitation.status === "revoked") return { text: "Invitation withdrawn", tone: "plain" };
  if (invitation.status === "accepted" && invitation.practitionerRoleId) return { text: "Joined", tone: "done" };
  if (invitation.status === "accepted") return { text: "Accepted - joining not finished", tone: "attention" };
  if (invitation.attention === "identity-conflict") return { text: "Identity needs attention", tone: "attention" };
  if (invitation.status === "expired") return { text: "Invitation expired", tone: "attention" };
  if (invitation.delivery === "failed") return { text: "Invitation not delivered", tone: "attention" };
  if (invitation.delivery === "not-sent" || invitation.delivery === "draft") return { text: "Invitation not sent", tone: "attention" };
  return { text: "Invitation pending", tone: "plain" };
};

/** Sent and not yet answered; a saved draft is not waiting on anyone yet. */
const isSentPending = (invitation: ClinicianInvitation): boolean =>
  invitation.status === "pending" && invitation.delivery !== "draft" && invitation.delivery !== "not-sent";

/**
 * Accepted, with a role, but that role is not on the staff list yet. The staff list is cached for the
 * session, so without this row the person is on neither list until a reload (ed-1 J1, 2026-10-03).
 */
export const joinedNotYetListed = (invitations: ClinicianInvitation[], listedRoleIds: ReadonlySet<string>): ClinicianInvitation[] =>
  invitations.filter((invitation) => invitation.status === "accepted"
    && Boolean(invitation.practitionerRoleId)
    && !listedRoleIds.has(invitation.practitionerRoleId as string));

/** The most recently sent clinician invitation still waiting, for the first-clinician step to name. */
export const latestPendingInvitee = (invitations: ClinicianInvitation[]): { name: string; email: string } | undefined => {
  const latest = invitations.filter((invitation) => isSentPending(invitation) && invitesAClinician(invitation)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest && { name: invitationName(latest) || latest.email, email: latest.email };
};

/** The most recent clinician who accepted and joined, for the first-clinician step to name until they can be booked. */
export const latestJoinedInvitee = (invitations: ClinicianInvitation[]): { name: string } | undefined => {
  const latest = invitations
    .filter((invitation) => invitation.status === "accepted" && Boolean(invitation.practitionerRoleId) && invitesAClinician(invitation))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return latest && { name: invitationName(latest) || latest.email };
};

/** The dashboard's count of sent, unanswered invitations. */
export const pendingInvitationsLine = (invitations: ClinicianInvitation[], unreadable: boolean): string | undefined => {
  if (unreadable) return "Couldn't load invitations";
  const pending = invitations.filter(isSentPending).length;
  if (pending === 0) return undefined;
  return `${pending} pending ${pending === 1 ? "invitation" : "invitations"}`;
};

export const invitationName = (invitation: ClinicianInvitation): string =>
  `${invitation.firstname} ${invitation.lastname}`.trim();

/** An unreadable list is reported as unreadable, never as nobody waiting. */
export const useStaffInvitations = (enabled: boolean) => {
  const { listInvitations } = useClinicianInvitationService();
  const [invitations, setInvitations] = useState<ClinicianInvitation[]>([]);
  const [unreadable, setUnreadable] = useState(false);
  const [reads, setReads] = useState(0);
  usePracticeUnlocked(() => {
    if (unreadable) setReads((n) => n + 1);
  });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    listInvitations()
      .then((list) => {
        if (cancelled) return;
        setInvitations(list);
        setUnreadable(false);
      })
      .catch(() => {
        if (!cancelled) setUnreadable(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, listInvitations, reads]);

  // An acceptance happens elsewhere, so the list is re-read while someone may still accept, and on return to the tab.
  const answerable = invitations.some((invitation) =>
    invitation.status === "pending" || (invitation.status === "accepted" && !invitation.practitionerRoleId));
  useEffect(() => {
    if (!enabled) return;
    const reread = () => {
      if (document.visibilityState === "visible") setReads((n) => n + 1);
    };
    document.addEventListener("visibilitychange", reread);
    const timer = answerable ? window.setInterval(reread, INVITATION_REREAD_MS) : undefined;
    return () => {
      document.removeEventListener("visibilitychange", reread);
      if (timer !== undefined) window.clearInterval(timer);
    };
  }, [enabled, answerable]);

  const replace = useCallback((next: ClinicianInvitation) => {
    setInvitations((list) => list.map((invitation) => (invitation.id === next.id ? next : invitation)));
  }, []);

  return { invitations, unreadable, replace };
};

export const StaffInvitationRow = ({
  invitation,
  roleSummary,
  onOpen,
}: {
  invitation: ClinicianInvitation;
  roleSummary: string;
  onOpen: () => void;
}) => {
  const state = invitationState(invitation);
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        onOpen();
      }}
      className="ahr-list-card staff-directory-row group cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <div className="flex min-w-0 gap-3 items-center">
        <PersonBadge name={invitationName(invitation) || "?"} size="md" />
        <div className="min-w-0 text-start text-sm">
          <p className="ahr-list-card-title">{invitationName(invitation)}</p>
          <div className="ak-card__meta">
            <span>{roleSummary}</span>
          </div>
        </div>
      </div>
      <span className={state.text.length <= 24 ? "staff-directory-status staff-directory-status--short" : "staff-directory-status"}>
        <RowStatus tone={state.tone}>{state.text}</RowStatus>
      </span>
    </div>
  );
};

export const StaffInvitationSheet = ({
  invitation,
  roleSummary,
  onClose,
  onChanged,
}: {
  invitation: ClinicianInvitation;
  roleSummary: string;
  onClose: () => void;
  onChanged: (next: ClinicianInvitation) => void;
}) => {
  const { resendInvitation, revokeInvitation } = useClinicianInvitationService();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const state = invitationState(invitation);
  const open = isOpen(invitation);

  const act = async (action: (id: string) => Promise<ClinicianInvitation>, context: string) => {
    setBusy(true);
    setError(undefined);
    try {
      onChanged(await action(invitation.id));
    } catch (failure) {
      setError(describeWriteFailure(failure, context));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="ak-panel gap-0 sm:max-w-none">
        <SheetHeader className="ak-overlay__header">
          <SheetTitle>{invitationName(invitation)}</SheetTitle>
          <SheetDescription className="ak-overlay__description">
            {open ? `${state.text} - they join your staff when they accept` : state.text}
          </SheetDescription>
        </SheetHeader>
        <div className="ak-overlay__body flex-1 space-y-3 text-start text-sm">
          {error && (
            <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
              <div className="whitespace-pre-line">{error}</div>
            </DismissibleAlert>
          )}
          <p>{roleSummary}</p>
          <p>Invited at {invitation.email}</p>
          <p>
            {invitation.status === "expired"
              ? "The link has expired. Send it again to give them a new one."
              : `The link works until ${new Date(invitation.expiresAt).toLocaleDateString()}.`}
          </p>
          <p>Nothing is added to your practice until they accept, and they get no access before then.</p>
          {!open && invitation.status === "accepted" && (
            <p>They accepted, but joining did not finish. It completes when they open the invitation link again.</p>
          )}
          {open && (
            <div className="flex gap-2">
              <Button className="btn btn-blue" disabled={busy} onClick={() => act(resendInvitation, "Could not send the invitation again")}>
                Send again
              </Button>
              <Button className="btn btn-red-ghost" disabled={busy} onClick={() => act(revokeInvitation, "Could not withdraw the invitation")}>
                Withdraw invitation
              </Button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};
