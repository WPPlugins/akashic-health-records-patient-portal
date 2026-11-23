import { useState } from "react";
import type { Organization } from "fhir/r4";
import { environment } from "../../../environments/environment";
import { sandboxOffered } from "../../../components/SandboxMode/useSandboxEntry";
import SandboxEntryDialog from "../../../components/SandboxMode/SandboxEntryDialog";
import { getOnboardingStatus, setOnboardingTaskStatus, type OrgOnboardingTaskState } from "../../../utils/orgOnboardingStatus";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useOrganizationServiceContext } from "../../../services/OrganizationService";
import type { SaveTransport } from "../../../utils/saveOperation";

export const SANDBOX_STEP_ID = "explore-sandbox";

// Settled for the practice once somebody entered or skipped, so no later visitor is offered it again.
export const sandboxStepSettled = (organization?: Organization | null) =>
  getOnboardingStatus(organization)[SANDBOX_STEP_ID] !== undefined;

// Offered only to someone who can record the outcome, on a stack with a sandbox, outside it already.
export const showsSandboxStep = (organization: Organization | null | undefined, canManage: boolean) =>
  Boolean(organization) && canManage && sandboxOffered() && !environment.inSandboxMode && !sandboxStepSettled(organization);

// Once the step is settled its row is gone, and the only way back is the practice menu, so the guide says so.
export const showsSandboxWayBack = (organization: Organization | null | undefined, canManage: boolean) =>
  Boolean(organization) && canManage && sandboxOffered() && !environment.inSandboxMode && sandboxStepSettled(organization);

export const SandboxWayBack = () => (
  <div className="practice-setup__step practice-setup__step--optional">
    <span className="practice-setup__marker" aria-hidden>i</span>
    <span className="practice-setup__step-body">
      <span className="practice-setup__step-title">Practice with sample patients</span>
      <span className="practice-setup__step-detail">
        Choose Sandbox Mode under Workspace mode in the practice menu at the top left.
      </span>
    </span>
  </div>
);

type PracticeSandboxStepProps = { organization: Organization };

// admin-v2 first-run "Explore Sandbox Mode": optional, after the required steps, never counted in them.
const PracticeSandboxStep = ({ organization }: PracticeSandboxStepProps) => {
  const { setWpOrganization } = useAuthServiceContext();
  const { updateOrganization } = useOrganizationServiceContext();
  const [explaining, setExplaining] = useState(false);
  const [skipping, setSkipping] = useState(false);
  const [skipFailed, setSkipFailed] = useState(false);

  // Both gates again at the row itself, so no caller can place it in front of a patient.
  if (!sandboxOffered() || environment.inSandboxMode) return null;

  const save = (state: OrgOnboardingTaskState, transport?: SaveTransport) =>
    updateOrganization(setOnboardingTaskStatus(organization, SANDBOX_STEP_ID, state), transport);

  const record = async (state: OrgOnboardingTaskState) => {
    setWpOrganization(await save(state));
  };

  // Entering reloads into the sandbox. Publishing the settled step first would hide this row,
  // unmount the entry sheet mid-entry and cancel it. Sent only while the entry that asked for it is still owned.
  const recordEntered = async (transport: SaveTransport) => {
    await save("done", transport);
  };

  const skip = async () => {
    setSkipping(true);
    setSkipFailed(false);
    try {
      await record("skipped");
    } catch {
      setSkipFailed(true);
    } finally {
      setSkipping(false);
    }
  };

  return (
    <div className="practice-setup__step practice-setup__step--optional">
      <span className="practice-setup__marker" aria-hidden>i</span>
      <span className="practice-setup__step-body">
        <span className="practice-setup__step-title">
          Practice with sample patients <small className="practice-setup__optional">Optional</small>
        </span>
        <span className="practice-setup__step-detail">Use a copy of your practice with sample data.</span>
        <span className="practice-setup__optional-actions">
          <button type="button" className="btn btn-blue" onClick={() => setExplaining(true)}>
            See how it works
          </button>
          <button type="button" className="btn btn-blue-ghost" onClick={skip} disabled={skipping}>
            Skip
          </button>
        </span>
        {/* Skip settles the step for the whole practice, so no other admin is offered it again. */}
        <span className="practice-setup__step-detail">Skip hides this for everyone here. Sandbox Mode stays in the practice menu.</span>
        {skipFailed && (
          <span role="alert" className="practice-setup__optional-error">
            This step could not be skipped. Nothing has changed; try again.
          </span>
        )}
      </span>
      {explaining && <SandboxEntryDialog onClose={() => setExplaining(false)} beforeEnter={recordEntered} />}
    </div>
  );
};

export default PracticeSandboxStep;
