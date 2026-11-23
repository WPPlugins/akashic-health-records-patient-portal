import type { Appointment, Organization, Task } from "fhir/r4";
import { ChevronRight } from "lucide-react";
import { OrgBadge } from "../ui/org-badge.tsx";
import { DueLine, RowStatus, type RowStatusTone } from "../ui/row-meta.tsx";
import { isResumableTaskStatus } from "../../services/TaskService.tsx";
import { organizationNameOf } from "../../utils/patientOrganizations.ts";
import { formatGroupDay, formatGroupVisit } from "../../utils/patientTaskGroups.ts";
import type { PacketSummary, PacketSummaryMember } from "../../services/QuestionnairePacketService.ts";

export { packetOfTask } from "../../utils/packetMembers.ts";

/**
 * The loaded Task a member opens. A staff reader whose summary carries no task ids (the desk) still reaches the form
 * it has already loaded, by the member Task name; an unconfirmed form, or any form for a patient, is never matched.
 */
export const memberTask = (packet: PacketSummary, member: PacketSummaryMember, tasks: Task[], forPatient: boolean): Task | undefined => {
  if (member.taskId) return tasks.find((t) => t.id === member.taskId);
  if (forPatient || member.state === "unavailable") return undefined;
  return tasks.find((t) => t.id === `${packet.id}-m${member.position}`);
};

/** The loaded Task a member row actually opens, if any: the one rule for both the package and the rows it replaces. */
export const memberDoor = (packet: PacketSummary, member: PacketSummaryMember, tasks: Task[], forPatient: boolean): Task | undefined => {
  const task = memberTask(packet, member, tasks, forPatient);
  return task && memberWord(member, task, forPatient).opens ? task : undefined;
};

type MemberWord = { word: string; tone: RowStatusTone; edge: "open" | "done" | "ended" | "plain"; opens: boolean };

// Only a submitted form is done. An unconfirmed one keeps its place and its count, and opens nothing.
const memberWord = (member: PacketSummaryMember, task: Task | undefined, forPatient: boolean): MemberWord => {
  if (member.state === "submitted") return { word: "Done", tone: "done", edge: "done", opens: Boolean(task) };
  if (member.state === "withdrawn") return { word: "Withdrawn", tone: "ended", edge: "ended", opens: Boolean(task) };
  if (member.state === "unavailable") return { word: "Unavailable", tone: "plain", edge: "plain", opens: false };
  if (task && isResumableTaskStatus(task)) {
    return { word: forPatient ? "Continue" : "In progress", tone: "attention", edge: "open", opens: true };
  }
  return { word: "Not started", tone: "plain", edge: "plain", opens: Boolean(task) };
};

const dueText = (packet: PacketSummary, appointments: Appointment[]): string | undefined => {
  const visit = packet.due?.appointmentId ? appointments.find((a) => a.id === packet.due?.appointmentId) : undefined;
  if (visit?.start) return `Due by: your visit on ${formatGroupVisit(visit.start)}`;
  if (packet.due?.appointmentId) return "Due by: your visit";
  if (packet.due?.date) return `Due by: ${formatGroupDay(packet.due.date.slice(0, 10))}`;
  return undefined;
};

const unavailableNote = (count: number) => (count === 1
  ? "One form in this packet can't be shown right now and is not counted as submitted."
  : `${count} forms in this packet can't be shown right now and are not counted as submitted.`);

/**
 * The patient's assigned packets, each named once with its forms in their assigned order and how many are submitted.
 * A form opens through the same task screen as any other; nothing here decides whether it may be answered.
 * While a newer read is out, the packet and its forms stay, but no count or status from the older read is shown.
 */
const PatientPacketPackages = ({ packets, tasks, appointments, practices, forPatient, onOpenTask, updating = false }: {
  packets: PacketSummary[];
  tasks: Task[];
  appointments: Appointment[];
  practices: Organization[];
  forPatient: boolean;
  onOpenTask: (task: Task) => void;
  updating?: boolean;
}) => (
  <>
    {packets.map((packet) => {
      const practice = packet.organizationId
        ? organizationNameOf({ reference: `Organization/${packet.organizationId}` }, practices)
        : undefined;
      const due = packet.lifecycle === "open" ? dueText(packet, appointments) : undefined;
      const members = [...packet.members].sort((a, b) => a.position - b.position);
      return (
        <div className="patient-task-group ak-card-list" key={packet.id} data-testid="patient-packet">
          <div className="patient-task-group-head">
            <p className="patient-task-group-title ak-card__title">{packet.title || "Forms from your practice"}</p>
            <span className="patient-task-group-count">
              {updating ? "Updating…" : `${packet.progress.submitted} of ${packet.progress.total} submitted`}
            </span>
            {(practice || due || packet.lifecycle === "cancelled") && (
              <p className="patient-task-org-line ak-org-line">
                {practice && <><OrgBadge name={practice} /><span>{practice}</span></>}
                {packet.lifecycle === "cancelled" ? <span>Cancelled by the practice</span> : due && <DueLine text={due} />}
              </p>
            )}
          </div>
          {!updating && packet.progress.unavailable > 0 && (
            <p className="ak-notice ak-notice--sm" role="note">{unavailableNote(packet.progress.unavailable)}</p>
          )}
          {members.map((member) => {
            const task = memberDoor(packet, member, tasks, forPatient);
            const shown = memberWord(member, memberTask(packet, member, tasks, forPatient), forPatient);
            const title = member.title || `Form ${member.position}`;
            const edge = updating || shown.edge === "plain" ? "" : ` ak-card--${shown.edge}`;
            return shown.opens && task ? (
              <button
                type="button"
                key={member.position}
                className={`ak-card ak-card--edge${edge} flex w-full items-center justify-between gap-2 text-left`}
                onClick={() => onOpenTask(task)}
                data-testid="patient-packet-member"
              >
                <div className="ahr-list-card-head min-w-0 flex-1">
                  <p className="ak-card__title">{title}</p>
                  {!updating && <RowStatus tone={shown.tone}>{shown.word}</RowStatus>}
                </div>
                <ChevronRight size={16} strokeWidth={1.5} className="patient-task-chevron ak-chev" />
              </button>
            ) : (
              <div key={member.position} className={`ak-card ak-card--edge${edge}`} data-testid="patient-packet-member">
                <div className="ahr-list-card-head">
                  <p className="ak-card__title">{title}</p>
                  {!updating && <RowStatus tone={shown.tone}>{shown.word}</RowStatus>}
                </div>
              </div>
            );
          })}
        </div>
      );
    })}
  </>
);

export default PatientPacketPackages;
