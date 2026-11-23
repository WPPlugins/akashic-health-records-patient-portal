import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAuthServiceContext, useStaffPermissionServiceContext } from "../../services";
import { STAFF_WORKSPACES, getWorkspaceLabel, type StaffWorkspace } from "../../utils/staffRoleCatalog.ts";
import { getDefaultDashboardPath } from "../../utils/staffLanding.ts";
import AppSpinner from "../AppSpinner/AppSpinner";
import { useHasStalled } from "../StalledSession/StalledSession";
import AccessNotSettled from "./AccessNotSettled";

/**
 * Said in place of a patient or practice page that the person's workspace does not include, such as a typed chart
 * address from HR or Referrals. Nothing of the page mounts. A person who also holds a workspace that includes it is
 * told to switch; anyone else is told whom to ask.
 */
const NotInThisWorkspace = ({ workspace, includedIn, unavailableMessage }: { workspace: string; includedIn?: string; unavailableMessage?: string }) => {
  const label = getWorkspaceLabel(workspace as StaffWorkspace);

  return (
    <div className="ak-page-body p-6" role="alert">
      <h1 className="ak-page-title">This page isn’t part of your {label} workspace</h1>
      <p className="text-sm text-secondary">
        {includedIn
          ? `Switch to your ${getWorkspaceLabel(includedIn as StaffWorkspace)} workspace to open it.`
          : unavailableMessage ?? "Patient records and the practice’s clinical and front-desk pages aren’t part of your role at this practice. If you need them, ask a practice administrator."}
      </p>
      <Link className="btn btn-blue-ghost" to={getDefaultDashboardPath(workspace)}>
        Go to my {label} workspace
      </Link>
    </div>
  );
};

// The workspaces the patient list and the chart already admit themselves; these only refuse before they mount.
export const PATIENT_LIST_WORKSPACES: readonly string[] = [STAFF_WORKSPACES.PRACTITIONER, STAFF_WORKSPACES.RECEPTIONIST];
export const CHART_WORKSPACES: readonly string[] = [...PATIENT_LIST_WORKSPACES, "Patient", "RelatedPerson"];

/**
 * Renders the page only in these workspaces, and says so in place otherwise. Nothing of it mounts until a workspace
 * resolves: the wait is visible, and one that never ends offers a retry.
 */
export const OnlyInWorkspaces = ({ workspaces, children, unavailableMessage }: { workspaces: readonly string[]; children: ReactNode; unavailableMessage?: string }) => {
  const { availableWorkspaces } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const stalled = useHasStalled(!activeWorkspace);

  if (!activeWorkspace) {
    return stalled ? (
      <AccessNotSettled
        title="This page couldn’t finish loading"
        body="We couldn’t confirm which workspace you’re in at this practice. Try again, or go to your profile."
      />
    ) : <AppSpinner />;
  }
  if (workspaces.includes(activeWorkspace)) return <>{children}</>;
  return (
    <NotInThisWorkspace
      workspace={activeWorkspace}
      includedIn={(availableWorkspaces ?? []).find((workspace: string) => workspaces.includes(workspace))}
      unavailableMessage={unavailableMessage}
    />
  );
};

export const SubscriptionWorkspace = ({ children }: { children: ReactNode }) => (
  <OnlyInWorkspaces workspaces={[STAFF_WORKSPACES.ADMIN]} unavailableMessage="Ask a practice administrator about the subscription.">
    {children}
  </OnlyInWorkspaces>
);

export default NotInThisWorkspace;
