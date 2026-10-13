import { useState } from "react";
import { Task } from "fhir/r4";
import { toast } from "sonner";
import {
  isOutstandingTask,
  useAuthServiceContext,
  usePatientServiceContext,
  useTaskServiceContext,
} from "../../services";
import { Textarea } from "../ui/textarea.tsx";
import { relayServerFailure } from '../../utils/fetchFailureMessage';
import { patientHasLogin } from '../../utils/cognitoIdentity';

interface TaskWithdrawActionProps {
  task: Task;
  onWithdrawn?: (task: Task) => void;
}

// Staff-only "Withdraw" (cancel) action for a task - e.g. a questionnaire assigned by mistake.
// Self-gating: renders nothing unless the viewer can assign tasks (practitioner / receptionist)
// AND the task is still open. Kind-agnostic (custom or questionnaire). Uses an INLINE reason form
// rather than a modal, because it sits inside a task-detail Sheet/Modal and a nested overlay would
// misbehave. The required reason doubles as the confirmation.
const TaskWithdrawAction = ({ task, onWithdrawn }: TaskWithdrawActionProps) => {
  const { userRole, USER_ROLES } = useAuthServiceContext();
  const { withdrawTask } = useTaskServiceContext();
  const { patientState } = usePatientServiceContext();
  // Only the open record can say whether this task's patient signs in; any other answer is unknown.
  const taskPatient =
    patientState?.id && task.for?.reference === `Patient/${patientState.id}` ? patientState : undefined;
  const notice = !taskPatient
    ? "The task will show as \"Withdrawn.\" Tell the patient why it's being withdrawn."
    : patientHasLogin(taskPatient)
      ? "The patient will see this task as \"Withdrawn.\" Tell them why it's being withdrawn."
      : "This patient has no portal sign-in, so tell them directly that the task is withdrawn, and why.";

  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const canAssignTasks = Boolean(
    userRole &&
      [USER_ROLES.PRACTITIONER, USER_ROLES.RECEPTIONIST].includes(
        userRole as string,
      ),
  );

  if (!canAssignTasks || !isOutstandingTask(task)) {
    return null;
  }

  const cancel = () => {
    setOpen(false);
    setReason("");
  };

  const handleConfirm = async () => {
    const trimmed = reason.trim();
    if (!trimmed || submitting) {
      return;
    }

    setSubmitting(true);
    try {
      const updated = await withdrawTask(task, trimmed);
      onWithdrawn?.(updated);
      cancel();
    } catch (error) {
      console.error("Failed to withdraw task:", error);
      toast.error(
        relayServerFailure(error, "Could not withdraw the task."),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="border-t pt-4 space-y-3">
      {!open ? (
        <button
          type="button"
          className="btn btn-red-ghost"
          onClick={() => setOpen(true)}
        >
          Withdraw task
        </button>
      ) : (
        <div className="space-y-3">
          <div>
            <p className="text-sm font-medium mb-1">
              Withdraw this task
            </p>
            <p className="text-xs text-secondary mb-2">
              {notice}
            </p>
            <Textarea
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Reason for withdrawing this task…"
              rows={3}
              disabled={submitting}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              className="btn btn-red-ghost"
              onClick={cancel}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-red"
              onClick={handleConfirm}
              disabled={submitting || !reason.trim()}
            >
              {submitting ? "Withdrawing…" : "Confirm withdrawal"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TaskWithdrawAction;
