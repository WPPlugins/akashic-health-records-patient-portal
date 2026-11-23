import { useState } from "react";
import { Task } from "fhir/r4";
import {
  formatCustomTaskDueDate,
  getAkashicTaskKind,
  getAppointmentDueLabel,
  getCustomTaskDueDisplay,
  getCustomTaskDueMode,
  isCustomTask,
  resolveTaskAppointment,
  taskLinksAppointment,
  useTaskServiceContext,
} from "../../../services";
import { useFhirAppointments } from "../../../hooks";
import { useFhirTaskTargetedBroadcast } from "../../../hooks/useFhirTaskTargetedBroadcast";
import { useOptionalAuthServiceContext } from "../../../services/AuthService";
import { isDiagnosticOrderTask, isFrontDeskWorkspace, unconfirmDeskTaskStatus } from "../../../utils/deskDiagnosticTasks";
import { formatDateForDisplay } from "../../../lib/utils.ts";
import { getAppointmentPractitionerName } from "./WorkspaceAppointmentDetail.tsx";

// Read-only task detail for the receptionist workspace modal. Renders IN PLACE (no Sheet / WP Modal) so it never
// nests an overlay inside the workspace Dialog - that nesting is what broke the old viewTask -> Sheet path. Mirrors
// CustomTaskDetails' readout layout but handles every task kind and stays purely presentational. Assign/edit/
// complete stay on the full Tasks page (routed) for now; this is the PHI-limited glance-and-go view.
export default function WorkspaceTaskDetail({ task: selected }: { task: Task }) {
  const { getTaskStatusDisplay } = useTaskServiceContext();
  const { appointmentsList } = useFhirAppointments();
  const deskDiagnostic = isFrontDeskWorkspace(useOptionalAuthServiceContext()) && isDiagnosticOrderTask(selected);
  const [fresh, setFresh] = useState<Task>();
  const task = fresh?.id === selected.id && fresh ? fresh
    : deskDiagnostic ? unconfirmDeskTaskStatus(selected) : selected;
  useFhirTaskTargetedBroadcast({
    task: selected, isOpen: deskDiagnostic, onUpdate: setFresh,
    onDelete: () => setFresh(unconfirmDeskTaskStatus(selected)),
  });

  const custom = isCustomTask(task);
  const kind = getAkashicTaskKind(task);
  const kindLabel =
    kind === "custom"
      ? "Custom Task"
      : kind === "questionnaire"
        ? "Questionnaire"
        : "Task";

  const isUnable = task.status === "failed";
  const isCompleted = task.status === "completed";
  const statusClass = isUnable
    ? "bg-red-600 text-white"
    : isCompleted
      ? "bg-green-600 text-white"
      : "bg-gray-200 text-gray-800";

  // When a custom task is anchored to an appointment, show it as three intuitive lines
  // (label / "On <date at time>" / "With <practitioner>") instead of the single dotted string; drop the
  // appointment type. Everything else (fixed date, recurring, not-scheduled) falls back to the flat helper.
  const resolvedAppointment = custom
    ? resolveTaskAppointment(task, appointmentsList)
    : undefined;
  const dueMode = custom ? getCustomTaskDueMode(task) : undefined;
  // ONE definition of this label, shared with the patient's own task row. It used to be spelled out
  // again here, and the two agreed only by having been typed the same way - so the staff view kept saying
  // "Soonest upcoming appointment" about a visit the patient had already arrived for, which is the rule
  // that picked it rather than what it is now.
  const appointmentModeLabel = getAppointmentDueLabel(dueMode, resolvedAppointment);
  // Named only for a visit the task links; a due-time match can be a cancelled visit or one of two.
  const appointmentPractitioner = resolvedAppointment && taskLinksAppointment(task, resolvedAppointment)
    ? getAppointmentPractitionerName(resolvedAppointment.participant)
    : undefined;
  const structuredAppointmentDue =
    appointmentModeLabel && resolvedAppointment?.start
      ? {
          label: appointmentModeLabel,
          when: formatCustomTaskDueDate(resolvedAppointment.start),
          who:
            appointmentPractitioner &&
            appointmentPractitioner !== "Unknown Practitioner"
              ? appointmentPractitioner
              : undefined,
        }
      : null;
  const dueFallback = custom
    ? getCustomTaskDueDisplay(task, resolvedAppointment)
    : task.restriction?.period?.end
      ? formatDateForDisplay(task.restriction.period.end)
      : "—";

  const assignedBy =
    task.requester?.display || task.owner?.display || "Care team";
  const assigned = task.authoredOn ? formatDateForDisplay(task.authoredOn) : "—";
  const notes = (task.note ?? [])
    .map((note) => note.text?.trim())
    .filter((text): text is string => Boolean(text));

  return (
    <div className="space-y-5 py-2">
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="rounded bg-[var(--cat-task-soft)] px-2 py-1 text-xs font-medium text-[var(--cat-task)]">
            {kindLabel}
          </span>
          <span
            className={`rounded px-2 py-1 text-xs font-medium capitalize ${statusClass}`}
          >
            {getTaskStatusDisplay(task)}
          </span>
        </div>

        <h2 className="ak-section-title">
          {task.description || kindLabel}
        </h2>

        {task.for?.display && (
          <p className="mt-1 text-sm text-secondary">
            Assigned to {task.for.display}.
          </p>
        )}

        {/* The desk cannot otherwise tell a task voided by a cancelled appointment from one somebody
            cancelled by hand - both wear the same grey chip, and the reason the server wrote was read
            by no screen at all. */}
        {task.status === "cancelled" && task.statusReason?.text && (
          <p className="mt-1 text-sm text-secondary">
            Cancelled: {task.statusReason.text}
          </p>
        )}
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <div className="font-medium">Assigned by</div>
          <div className="text-secondary">{assignedBy}</div>
        </div>
        <div>
          <div className="font-medium">Assigned</div>
          <div className="text-secondary">{assigned}</div>
        </div>
        <div>
          <div className="font-medium">Due</div>
          {structuredAppointmentDue ? (
            <div className="text-secondary">
              <div>{structuredAppointmentDue.label}</div>
              <div>On {structuredAppointmentDue.when}</div>
              {structuredAppointmentDue.who && (
                <div>With {structuredAppointmentDue.who}</div>
              )}
            </div>
          ) : (
            <div className="text-secondary">{dueFallback}</div>
          )}
        </div>
      </div>

      {notes.length > 0 && (
        <div className="space-y-1 border-t pt-4 text-sm">
          <div className="font-medium">Notes</div>
          {notes.map((text, index) => (
            <p key={index} className="text-secondary">
              {text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
