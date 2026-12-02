import { useEffect, useMemo, useRef, useState } from "react";
import type { UIEvent } from "react";
import type { Appointment, Encounter, Task } from "fhir/r4";
import { formatPreferredAvailability } from "../../../utils/appointmentAvailabilityPreference";
import { isFileableDate } from "../../../utils/dateUtils";
import { bookingReasonOf } from '../../../utils/pastAppointmentBand';
import { endedBookingWords, hasUnstartedVisitRecord, visitState } from "../../../utils/visitState";
import { staffMayCancel } from '../../../utils/appointmentCancellation';
import { DESK_TASK_STATUS_UNCONFIRMED, isDeskTaskStatusUnconfirmed } from "../../../utils/deskDiagnosticTasks";
import {
  CircleAlert,
  CircleCheck,
  CircleX,
  ClipboardList,
  Clock3,
  Eye,
  FileText,
  LoaderCircle,
  Pencil,
  TriangleAlert,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../../../components/ui/select.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../../components/ui/tabs.tsx";
import { VisitInvitationPanel } from "../../../components/VisitInvitation/VisitInvitationPanel.tsx";
import RecordAuthorizationDialog from "../../../components/RecordAuthorizationDialog/RecordAuthorizationDialog.tsx";
import { QuestionnaireTaskAssignmentModal } from "../../../components/QuestionnaireTaskAssignmentModal/QuestionnaireTaskAssignmentModal";
import { ORG_AGREEMENT_ORDER } from "../../../components/OrgAgreements/orgAgreements";
import {
  AKASHIC_TASK_STATUS_REASON_SYSTEM,
  formatCustomTaskDueDate,
  getAkashicTaskKind,
  getCustomTaskDueDisplay,
  getCustomTaskDueMode,
  getTaskAppointmentId,
  isCustomTask,
  PATIENT_UNABLE_TO_COMPLETE_CODE,
} from "../../../services/TaskService.tsx";
import { getAppointmentLocationName } from "../../../utils/appointmentLocation.ts";
import { appointmentWhere } from "../AppointmentsPage/appointmentWhere";
import { locationTimeZoneOf, resolveBookingTimeZone, viewerZoneLabelFor } from "../../../utils/practiceTimezone.ts";
import { useAuthServiceContext } from "../../../services";
import { useOptionalStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import { hostPractitionerOf } from "../../../utils/booking/busyTimes";
import { useFhirLocations, useFhirPractitioners } from "../../../hooks";
import {
  appointmentPatientId,
  resolveAppointmentPatientLabel,
  resolveAppointmentPractitionerLabel,
  type PatientNameResolution,
} from "../../../utils/appointmentParticipants.ts";
import {
  arrivalDayUnavailableReason,
  careUnavailableReason,
  getAppointmentArrivalTimeliness,
  getReceptionistAppointmentStatus,
  getReceptionistAppointmentStatusLabel,
  isCancelledStatusChange,
  isCheckInStatus,
  noShowUnavailableReason,
  RECEPTIONIST_APPOINTMENT_STATUS_OPTIONS,
} from "./receptionistAppointmentStatus.ts";
import type { CancelledBy, ReceptionistAppointmentStatus } from "./receptionistAppointmentStatus.ts";
import { CancelledAppointmentNotice } from "../../../components/appointments/CancelledAppointmentNotice";
import { appointmentSubjectLine } from "../../../utils/appointmentSubject";
import { useTreatmentAgreements } from "./useTreatmentAgreements.ts";
import { customTaskTitle } from "../../../utils/appointmentTasks.ts";

interface ReceptionistAppointmentDetailsDialogProps {
  open: boolean;
  initialCancel?: boolean;
  appointment?: Appointment;
  visitStatus?: Encounter['status'];
  /**
 * HANDED DOWN FROM THE BOARD, not resolved again here. done-when 4: a row that names its
 * patient must not open a dialog that does not - and the only way to guarantee that is for both to
 * read ONE resolution. A second hook here would also re-read a patient the row already fetched.
 */
  patientNames: PatientNameResolution;
  tasks: Task[];
  /** The patient's other tasks, which the board row also counts. */
  otherTasks?: Task[];
  tasksLoading: boolean;
  taskError?: string;
  onRetryTasks?: () => void;
  patientAppointments: Appointment[];
  patientAppointmentsLoading: boolean;
  patientAppointmentsError?: string;
  statusUpdating: boolean;
  statusError?: string;
  /** The status asked for and not saved; named in the failure and offered again by Retry. */
  requestedStatus?: ReceptionistAppointmentStatus;
  onRetryStatus?: () => void;
  /** A write that may have landed, with the confirming read failed: no status is claimed. */
  statusUnknown?: boolean;
  onCheckStatus?: () => void;
  /** The server's refusal of the last status change, in its own words. Nothing retries it. */
  statusRefusal?: string;
  /** The visit changed since it was read here: nothing is chosen until it is loaded as it is now. */
  statusStale?: boolean;
  onReloadStatus?: () => void;
  /** What the last saved status change left unfinished on the schedule; the change itself was saved. */
  statusNote?: string[];
  editNotice?: string;
  highlightStatus?: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
  onStatusChange: (status: ReceptionistAppointmentStatus, cancelledBy?: CancelledBy) => void;
  onViewProfile?: () => void;
  /** Leaves a definitely failed change and returns to the visit's details. */
  onDismissStatusError?: () => void;
  /** Present only while a finished visit waits for checkout. Payment and a follow-up are optional. */
  checkout?: {
    /** Absent for someone who cannot open invoices; the button would only lead to a refusal. */
    onInvoices?: () => void;
    onScheduleFollowUp: () => void;
    onDone: () => void;
    saving: boolean;
    error?: string;
    /** What the saved checkout left unfinished; the checkout itself was saved. */
    note?: string[];
  };
  /** What a checkout saved from these details left unfinished, once the visit no longer waits for checkout. */
  checkoutSavedNote?: string[];
  /**
 * Present for a cancelled visit: saves it again exactly as it is, which closes its visit records the cancellation left
 * open. Its outcome is said here; a failure also says what it did to the visit's record.
 */
  cancelledResave?: {
    onResave: () => void;
    saving: boolean;
    note?: string[];
    error?: string;
    visitRecordLine?: string;
    /** Unconfirmed or changed since: nothing more is saved from these details until the visit is loaded as it is now. */
    standing?: "unconfirmed" | "changed";
    onReload?: () => void;
  };
}

type TaskDisplayStatus = "complete" | "incomplete" | "unable" | "cancelled" | "unconfirmed";

type AppointmentHistoryTab = "upcoming" | "past";
type AppointmentTimelineStatus =
  | "on-time"
  | "late"
  | "cancelled"
  | "missed"
  | "scheduled"
  | "pending";

type AppointmentTimelineIndicator = {
  status: AppointmentTimelineStatus;
  label: string;
};

const APPOINTMENT_HISTORY_PAGE_SIZE = 5;

const ACTIVE_APPOINTMENT_STATUSES = new Set<Appointment["status"]>([
  "proposed",
  "pending",
  "booked",
  "arrived",
  "checked-in",
  "waitlist",
]);

const getAppointmentStatusDisplay = (status?: Appointment["status"]) => {
  switch (status) {
    case "booked":
      return "Booked";
    case "proposed":
      return "Requested";
    case "pending":
      return "Requested";
    case "arrived":
      return "Arrived";
    case "fulfilled":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    case "noshow":
      return "No-show";
    case "entered-in-error":
      return "Entered in error";
    case "checked-in":
      return "Checked in";
    case "waitlist":
      return "Waitlist";
    default:
      return "Unknown";
  }
};

// "Aug 24 · 10:00–11:00 AM", as the deck writes the visit: the meridiem once when both ends share it.
const formatAppointmentWhen = (appointment: Appointment, zoneLabel?: string | null) => {
  if (!appointment.start) return "Date not available";
  const start = new Date(appointment.start);
  const day = start.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const clock = (at: Date) => at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  const suffix = zoneLabel ? ` ${zoneLabel}` : "";
  if (!appointment.end) return `${day} · ${clock(start)}${suffix}`;
  const [from, fromMeridiem] = clock(start).split(" ");
  const until = clock(new Date(appointment.end));
  const range = until.endsWith(fromMeridiem) ? `${from}–${until}` : `${clock(start)}–${until}`;
  return `${day} · ${range}${suffix}`;
};

const formatAppointmentTime = (value?: string) => {
  if (!value) return undefined;

  return new Date(value).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
};

// A range names the viewer's clock once, after its final time.
const formatAppointmentTimeRange = (appointment: Appointment, zoneLabel?: string | null) => {
  const start = formatAppointmentTime(appointment.start);
  const end = formatAppointmentTime(appointment.end);
  const suffix = zoneLabel ? ` ${zoneLabel}` : "";

  if (start && end) return `${start} – ${end}${suffix}`;
  const single = start || end;
  return single ? `${single}${suffix}` : "Time not available";
};

const formatAppointmentListDate = (value?: string) => {
  if (!value) return "Date not available";

  return new Date(value).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const getAppointmentStartTimestamp = (appointment: Appointment) => {
  if (!appointment.start) return undefined;

  const timestamp = new Date(appointment.start).getTime();
  return Number.isNaN(timestamp) ? undefined : timestamp;
};

const getAppointmentParticipantReference = (
  appointment: Appointment,
  resourceTypes: string[],
) =>
  appointment.participant?.find((participant) =>
    resourceTypes.some((resourceType) =>
      participant.actor?.reference?.startsWith(`${resourceType}/`),
    ),
  )?.actor?.reference;

const isSameAppointment = (candidate: Appointment, selected: Appointment) => {
  if (candidate.id && selected.id) {
    return candidate.id === selected.id;
  }

  return (
    candidate.start === selected.start &&
    candidate.end === selected.end &&
    getAppointmentParticipantReference(candidate, ["Practitioner", "PractitionerRole"]) ===
      getAppointmentParticipantReference(selected, ["Practitioner", "PractitionerRole"])
  );
};

const getAppointmentTimelineIndicator = (
  appointment: Appointment,
  now = Date.now(),
): AppointmentTimelineIndicator => {
  if (appointment.status === "cancelled") {
    return { status: "cancelled", label: "Cancelled" };
  }

  if (appointment.status === "noshow") {
    return { status: "missed", label: "Missed" };
  }

  if (
    appointment.status === "fulfilled" ||
    appointment.status === "arrived" ||
    appointment.status === "checked-in"
  ) {
    return getAppointmentArrivalTimeliness(appointment) === "late"
      ? { status: "late", label: "Late" }
      : { status: "on-time", label: "On time" };
  }

  const startTimestamp = getAppointmentStartTimestamp(appointment);

  if (
    startTimestamp !== undefined &&
    startTimestamp < now &&
    ACTIVE_APPOINTMENT_STATUSES.has(appointment.status)
  ) {
    return { status: "late", label: "Late" };
  }

  if (appointment.status === "pending") {
    return { status: "pending", label: "Requested" };
  }

  if (appointment.status === "proposed") {
    return { status: "pending", label: "Requested" };
  }

  if (appointment.status === "waitlist") {
    return { status: "pending", label: "Waitlisted" };
  }

  if (appointment.status === "booked") {
    return { status: "scheduled", label: "Booked" };
  }

  return { status: "pending", label: getAppointmentStatusDisplay(appointment.status) };
};

const AppointmentTimelineStatusIcon = ({
  status,
}: {
  status: AppointmentTimelineStatus;
}) => {
  if (status === "scheduled") {
    return <Clock3 size={15} />;
  }

  if (status === "late" || status === "pending") {
    return <CircleAlert size={15} />;
  }

  if (status === "cancelled" || status === "missed") {
    return <CircleX size={15} />;
  }

  return <CircleCheck size={15} />;
};

const isUnableToCompleteTask = (task: Task) =>
  isCustomTask(task) &&
  task.status === "failed" &&
  (task.statusReason?.coding?.some(
    (coding) =>
      coding.system === AKASHIC_TASK_STATUS_REASON_SYSTEM &&
      coding.code === PATIENT_UNABLE_TO_COMPLETE_CODE,
  ) || Boolean(task.statusReason?.text?.trim()));

const getTaskDisplayStatus = (task: Task): TaskDisplayStatus => {
  if (isDeskTaskStatusUnconfirmed(task)) return "unconfirmed";
  if (task.status === "completed") return "complete";
  if (task.status === "cancelled") return "cancelled";
  if (isUnableToCompleteTask(task)) return "unable";
  return "incomplete";
};

const getTaskStatusLabel = (status: TaskDisplayStatus) => {
  if (status === "unconfirmed") return DESK_TASK_STATUS_UNCONFIRMED;
  if (status === "complete") return "Complete";
  if (status === "unable") return "Unable to complete";
  if (status === "cancelled") return "Cancelled";
  return "Incomplete";
};

const getTaskTitle = (task: Task) => {
  const kind = getAkashicTaskKind(task);
  // A custom task's title is its name; its description is the instructions, shown under it.
  const title = customTaskTitle(task);
  if (title) return title;

  if (kind === "questionnaire") {
    return (
      task.focus?.display?.trim() ||
      task.description?.replace(/^Complete questionnaire:\s*/i, "").trim() ||
      "Questionnaire"
    );
  }

  return task.description?.trim() || task.code?.text?.trim() || "Assigned task";
};

const getTaskTypeLabel = (task: Task) => {
  const kind = getAkashicTaskKind(task);

  if (kind === "questionnaire") return "Questionnaire";
  if (kind === "custom") return "Custom task";
  return "Task";
};

const getVisitTaskDueDisplay = (task: Task) => {
  if (!isCustomTask(task)) {
    return "Due for this appointment";
  }

  const dueMode = getCustomTaskDueMode(task);

  if (dueMode === "this-appointment") {
    return "Due for this appointment";
  }

  if (dueMode === "next-appointment") {
    return "Due for this appointment";
  }

  if (dueMode === "specific-appointment") {
    return "Assigned to this specific appointment";
  }

  const deadline = task.restriction?.period?.end;
  return deadline && !isFileableDate(deadline) ? undefined : getCustomTaskDueDisplay(task);
};

const getOtherTaskDueDisplay = (task: Task, appointments: Appointment[], currentVisitId?: string) => {
  const linkedId = getTaskAppointmentId(task);
  const linkedVisit = linkedId && linkedId !== currentVisitId
    ? appointments.find((visit) => visit.id === linkedId)
    : undefined;
  if (linkedVisit?.status === "cancelled" || linkedVisit?.status === "entered-in-error") return undefined;

  const due = [linkedVisit?.start, task.restriction?.period?.end].find(isFileableDate);
  return due ? `Due by: ${formatCustomTaskDueDate(due)}` : undefined;
};

const TaskStatusIcon = ({ status }: { status: TaskDisplayStatus }) => {
  if (status === "complete") return <CircleCheck size={16} />;
  if (status === "unable" || status === "cancelled") return <CircleX size={16} />;
  return <CircleAlert size={16} />;
};

export default function ReceptionistAppointmentDetailsDialog({
  open,
  initialCancel = false,
  appointment,
  visitStatus,
  patientNames,
  tasks,
  otherTasks = [],
  tasksLoading,
  taskError,
  onRetryTasks,
  patientAppointments,
  patientAppointmentsLoading,
  patientAppointmentsError,
  statusUpdating,
  statusError,
  requestedStatus,
  onRetryStatus,
  statusUnknown = false,
  onCheckStatus,
  statusRefusal,
  statusStale = false,
  onReloadStatus,
  statusNote,
  editNotice,
  highlightStatus = false,
  onOpenChange,
  onEdit,
  onStatusChange,
  onViewProfile,
  onDismissStatusError,
  checkout,
  checkoutSavedNote,
  cancelledResave,
}: ReceptionistAppointmentDetailsDialogProps) {
  // For deciding whether these times need a timezone label - see zoneLabelFor below.
  const { wpOrganization, currentUser, userRole, USER_ROLES } = useAuthServiceContext();
  const [formAssignmentVisit, setFormAssignmentVisit] = useState<string>();
  const [assignedFormVisit, setAssignedFormVisit] = useState<string>();
  useEffect(() => {
    setFormAssignmentVisit(undefined);
    setAssignedFormVisit(undefined);
  }, [open, appointment?.id, wpOrganization.current?.id, currentUser?.fhir?.id, userRole]);
  const permissions = useOptionalStaffPermissionServiceContext();
  const { locationsList } = useFhirLocations();
  // The practitioner half needs no fetch - the reference resolves against records this page already
  // loads. The PATIENT half is a PROP, not a hook here; see the note on it.
  const { practitionersList } = useFhirPractitioners();
  // The visit's collaboration invitation is the host's, or staff who manage every schedule act for them, as the server
  // allows; anyone else is not asked for it.
  const practitionerOfRole = useMemo(() => {
    const byRole = new Map<string, string>();
    for (const { roles } of practitionersList) {
      for (const role of roles) {
        const practitionerId = role.practitioner?.reference?.match(/^Practitioner\/(.+)$/)?.[1];
        if (role.id && practitionerId) byRole.set(role.id, practitionerId);
      }
    }
    return (roleId: string) => byRole.get(roleId);
  }, [practitionersList]);
  // A visit without one clear host is refused for everyone, managers included.
  const host = hostPractitionerOf(appointment, practitionerOfRole);
  const mayActOnInvitation = Boolean(host) && (
    (Boolean(permissions?.canManage("schedules")) && permissions?.schedulesScope === "all")
    || host === currentUser?.fhir?.id);

  // Match the server's appointment clock. A video room can precede the site on the same visit.
  const visitZoneFor = (appt: Appointment | undefined): string | null => {
    const site = appt?.participant
      ?.map((p) => p.actor?.reference)
      .filter((ref): ref is string => ref?.startsWith("Location/") === true)
      .map((ref) => locationsList.find((loc) => loc.id === ref.slice("Location/".length)))
      .find((location) => locationTimeZoneOf(location));
    return resolveBookingTimeZone({ site, organization: wpOrganization.current });
  };

  // Each visit names the viewer's clock at its own instant, including historical visits.
  const zoneLabelFor = (appt: Appointment | undefined): string | null => {
    if (!appt?.start || Number.isNaN(Date.parse(appt.start))) return null;
    return viewerZoneLabelFor(new Date(appt.start), visitZoneFor(appt))
      ?? new Intl.DateTimeFormat('en-US', { timeZoneName: 'short' })
      .formatToParts(new Date(appt.start)).find(part => part.type === 'timeZoneName')?.value ?? null;
  };
  const [activeAppointmentTab, setActiveAppointmentTab] =
    useState<AppointmentHistoryTab>("upcoming");
  const [statusToConfirm, setStatusToConfirm] = useState<"cancelled" | "fulfilled" | null>(null);
  const appointmentIdentity = appointment?.id ||
    `${appointment?.start || "no-start"}:${appointment?.end || "no-end"}`;
  useEffect(() => {
    setStatusToConfirm(open && initialCancel && staffMayCancel(appointment) && !statusUnknown && !statusStale && !statusUpdating
      ? "cancelled"
      : null);
  }, [appointmentIdentity, open, initialCancel]);
  useEffect(() => {
    if (statusUnknown || statusStale || statusUpdating) {
      setStatusToConfirm(null);
    } else {
      setStatusToConfirm((current) => current === "cancelled" && staffMayCancel(appointment) ? current : null);
    }
  }, [appointment?.status, appointment?.start, statusUnknown, statusStale, statusUpdating]);
  const [visibleUpcomingCount, setVisibleUpcomingCount] = useState(
    APPOINTMENT_HISTORY_PAGE_SIZE,
  );
  const [visiblePastCount, setVisiblePastCount] = useState(
    APPOINTMENT_HISTORY_PAGE_SIZE,
  );
  const paginationLockRef = useRef(false);
  const statusFieldRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    setActiveAppointmentTab("upcoming");
    setVisibleUpcomingCount(APPOINTMENT_HISTORY_PAGE_SIZE);
    setVisiblePastCount(APPOINTMENT_HISTORY_PAGE_SIZE);
    paginationLockRef.current = false;
  }, [appointmentIdentity, open]);

  useEffect(() => {
    if (!open || !highlightStatus) return;

    const animationFrame = window.requestAnimationFrame(() => {
      statusFieldRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      statusFieldRef.current
        ?.querySelector<HTMLButtonElement>('[data-slot="select-trigger"]')
        ?.focus();
    });

    return () => window.cancelAnimationFrame(animationFrame);
  }, [appointmentIdentity, highlightStatus, open]);

  const { upcomingAppointments, pastAppointments } = useMemo(() => {
    if (!appointment) {
      return {
        upcomingAppointments: [] as Appointment[],
        pastAppointments: [] as Appointment[],
      };
    }

    const now = Date.now();
    const otherAppointments = patientAppointments.filter((patientAppointment) => {
      const startTimestamp = getAppointmentStartTimestamp(patientAppointment);

      return (
        startTimestamp !== undefined &&
        patientAppointment.status !== "entered-in-error" &&
        !isSameAppointment(patientAppointment, appointment)
      );
    });

    return {
      upcomingAppointments: otherAppointments
        .filter((patientAppointment) =>
          (getAppointmentStartTimestamp(patientAppointment) as number) >= now,
        )
        .sort(
          (left, right) =>
            (getAppointmentStartTimestamp(left) as number) -
            (getAppointmentStartTimestamp(right) as number),
        ),
      pastAppointments: otherAppointments
        .filter((patientAppointment) =>
          (getAppointmentStartTimestamp(patientAppointment) as number) < now,
        )
        .sort(
          (left, right) =>
            (getAppointmentStartTimestamp(right) as number) -
            (getAppointmentStartTimestamp(left) as number),
        ),
    };
  }, [appointment, patientAppointments]);

  const activeAppointments = activeAppointmentTab === "upcoming"
    ? upcomingAppointments
    : pastAppointments;
  const activeVisibleCount = activeAppointmentTab === "upcoming"
    ? visibleUpcomingCount
    : visiblePastCount;
  const hasMoreActiveAppointments = activeVisibleCount < activeAppointments.length;

  useEffect(() => {
    paginationLockRef.current = false;
  }, [activeAppointmentTab, visiblePastCount, visibleUpcomingCount]);

  const handleDialogBodyScroll = (event: UIEvent<HTMLDivElement>) => {
    if (!hasMoreActiveAppointments || paginationLockRef.current) {
      return;
    }

    const scrollElement = event.currentTarget;
    const distanceFromBottom =
      scrollElement.scrollHeight - scrollElement.scrollTop - scrollElement.clientHeight;

    if (distanceFromBottom > 64) {
      return;
    }

    paginationLockRef.current = true;

    if (activeAppointmentTab === "upcoming") {
      setVisibleUpcomingCount((currentCount) =>
        Math.min(
          currentCount + APPOINTMENT_HISTORY_PAGE_SIZE,
          upcomingAppointments.length,
        ),
      );
      return;
    }

    setVisiblePastCount((currentCount) =>
      Math.min(
        currentCount + APPOINTMENT_HISTORY_PAGE_SIZE,
        pastAppointments.length,
      ),
    );
  };

  const { agreements, recheck: recheckAgreements } = useTreatmentAgreements(
    appointment ? appointmentPatientId(appointment) : undefined,
    wpOrganization.current?.id,
    open,
  );

  // A refusal means the agreements this screen last read are out of date.
  useEffect(() => {
    if (statusRefusal) void recheckAgreements();
  }, [statusRefusal, recheckAgreements]);

  if (!appointment) return null;

  const patient = resolveAppointmentPatientLabel(appointment, patientNames);
  const patientId = appointmentPatientId(appointment);
  const canAssignForm = patientId && appointment.id && appointment.start &&
    Date.parse(appointment.start) > Date.now() &&
    (appointment.status === "booked" || appointment.status === "pending" || appointment.status === "proposed") &&
    visitState(appointment.status, visitStatus) === "booking" &&
    [USER_ROLES.PRACTITIONER, USER_ROLES.RECEPTIONIST].includes(userRole as string);
  const assignmentOpen = open && canAssignForm && formAssignmentVisit === appointment.id;
  const formAssigned = open && assignedFormVisit !== undefined && assignedFormVisit === appointment.id;
  const preferredAvailability = formatPreferredAvailability(appointment);
  // A time-window request is not placed yet: no practitioner or time has been chosen, by design.
  const awaitingPlacement = !appointment.start && Boolean(preferredAvailability);
  const NOT_CHOSEN = "Not chosen yet";
  const practitioner = resolveAppointmentPractitionerLabel(
    appointment,
    practitionersList,
    awaitingPlacement ? NOT_CHOSEN : "Unknown practitioner",
  );
  // Deliberately given no organization fallback.
  const appointmentLocation = getAppointmentLocationName(appointment, undefined, locationsList);
  const isVideoVisit = (visit: Appointment) => appointmentWhere(visit, locationsList, true)?.virtual === true;
  const videoVisit = isVideoVisit(appointment);
  const appointmentType = appointmentSubjectLine(appointment, { deskVideo: videoVisit });
  const viewerZoneLabel = zoneLabelFor(appointment);
  const visitTimeZone = visitZoneFor(appointment);
  const reasonText = bookingReasonOf(appointment);
  // A time-window request has no slot - it can't be confirmed in place; route it to the edit form so
  // the receptionist can place a practitioner + time before it becomes booked.
  const hasSlot = Boolean(
    appointment.slot?.some((s) => s.reference?.startsWith("Slot/")),
  );
  const cancelled = appointment.status === "cancelled";
  const needsChecking = cancelled && visitState(appointment.status, visitStatus) === "needs-checking";
  const canCloseVisitRecords = cancelled && hasUnstartedVisitRecord(visitStatus);
  const receptionistStatus = getReceptionistAppointmentStatus(appointment);
  const lastSavedLabel = getReceptionistAppointmentStatusLabel(appointment);
  // The card lists every task the board row counts, so the two counts are one number.
  const listedTasks = [...tasks, ...otherTasks];
  const completedTaskCount = listedTasks.filter((task) => task.status === "completed").length;
  const confirmedTaskCount = listedTasks.filter(task => !isDeskTaskStatusUnconfirmed(task)).length;
  // One row per task. Only a task of THIS visit is "not due here" because the visit was cancelled.
  const renderTask = (task: Task, index: number, thisVisit: boolean) => {
    const displayStatus = getTaskDisplayStatus(task);
    const taskType = getTaskTypeLabel(task);
    // A voided task is no longer due; the server says why.
    const due = displayStatus === "unconfirmed" ? undefined
      : displayStatus === "cancelled" ? task.statusReason?.text?.trim() || "No longer needed"
      : thisVisit && cancelled && displayStatus !== "complete" ? "Not due here: this visit was cancelled"
      : thisVisit ? getVisitTaskDueDisplay(task)
      : getOtherTaskDueDisplay(task, patientAppointments, appointment.id);

    return (
      <article key={task.id || `${taskType}-${index}`} className="ahr-receptionist-appointment-task">
        <div className="ahr-receptionist-appointment-task__icon" aria-hidden="true">
          {taskType === "Questionnaire" ? <FileText size={17} /> : <ClipboardList size={17} />}
        </div>

        <div className="ahr-receptionist-appointment-task__content">
          <div className="ahr-receptionist-appointment-task__top-row">
            <div>
              <span className="ahr-receptionist-appointment-task__type">{taskType}</span>
              <h5>{getTaskTitle(task)}</h5>
              {customTaskTitle(task) && task.description?.trim() && (
                <p className="ahr-receptionist-appointment-task__instructions text-sm">
                  {task.description.trim()}
                </p>
              )}
            </div>

            <span className={`ahr-receptionist-modal-status ahr-receptionist-modal-status--${displayStatus}`}>
              <TaskStatusIcon status={displayStatus} />
              {getTaskStatusLabel(displayStatus)}
            </span>
          </div>

          {due && <div className="ahr-receptionist-appointment-task__due">{due}</div>}

          {displayStatus === "unable" && (
            <div className="ahr-receptionist-appointment-task__unable-reason">
              <strong>Patient explanation</strong>
              <p>{task.statusReason?.text?.trim() || "No explanation was provided."}</p>
            </div>
          )}
        </div>
      </article>
    );
  };
  const otherAppointmentCount = upcomingAppointments.length + pastAppointments.length;
  const firstName = patient.split(/\s+/)[0] || patient;
  const requestedLabel = requestedStatus
    ? RECEPTIONIST_APPOINTMENT_STATUS_OPTIONS.find((option) => option.value === requestedStatus)?.label ?? requestedStatus
    : undefined;
  const requestedIsCheckIn = isCheckInStatus(requestedStatus);
  // The overlay focuses on the one change in flight, or on the one that definitely failed, as drawn.
  const view: "saving" | "failed" | "details" =
    statusUpdating && requestedStatus && !statusUnknown
      ? "saving"
      : statusError && requestedStatus && !statusUnknown && !statusRefusal && !statusStale
        ? "failed"
        : "details";

  const statusSelect = (value: string, disabled: boolean, label: string) => cancelled ? (
    <p className="ahr-rx__note" role="status">{needsChecking ? "Seen, but " + endedBookingWords(appointment.status) : "Cancelled"}</p>
  ) : (
    <Select
      value={value}
      onValueChange={(next) => {
        if (isCancelledStatusChange(appointment, next as ReceptionistAppointmentStatus)) return;
        if (next === "cancelled" || (next === "fulfilled" && receptionistStatus !== "fulfilled")) {
          setStatusToConfirm(next);
          return;
        }
        setStatusToConfirm(null);
        if (next !== "fulfilled") onStatusChange(next as ReceptionistAppointmentStatus);
      }}
      disabled={disabled}
    >
      <SelectTrigger className="ahr-rx__select" aria-label={label}>
        <SelectValue placeholder={statusUnknown ? "Not confirmed yet" : "Select appointment status"} />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Appointment Status</SelectLabel>
          {receptionistStatus === "pending" && (
            <SelectItem value="pending">{lastSavedLabel}</SelectItem>
          )}
          {RECEPTIONIST_APPOINTMENT_STATUS_OPTIONS.map((option) => {
            // The refusal is shown ON the option rather than by removing it: No Show waits on the clock,
            // the statuses that begin care wait on the agreements.
            // The status it already has is a fact, not a choice, so it never carries a timing hint.
            const unavailable = option.value === value ? undefined
              : option.value === "noshow"
                ? noShowUnavailableReason(appointment)
                : arrivalDayUnavailableReason(appointment, option.value, visitTimeZone)
                  ?? careUnavailableReason(appointment, option.value, agreements);

            return (
              <SelectItem key={option.value} value={option.value} disabled={Boolean(unavailable)}>
                {unavailable ? `${option.label} (${unavailable})` : option.label}
              </SelectItem>
            );
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  );

  const alert = (title: string, message: string, action?: { label: string; onClick: () => void }) => (
    <div className="ak-notice ak-notice--error ahr-rx__alert" role="alert">
      <TriangleAlert className="ahr-rx__alert-icon" size={18} aria-hidden="true" />
      <div>
        <p className="ahr-rx__alert-title">{title}</p>
        <p className="ahr-rx__alert-text">{message}</p>
        {action && (
          <button type="button" className="btn btn-blue-ghost-sm ahr-rx__alert-action" onClick={action.onClick}>
            {action.label}
          </button>
        )}
      </div>
    </div>
  );

  const confirmAction = (appointment.status === "proposed" || appointment.status === "pending")
    ? hasSlot
      ? (
        <button
          type="button"
          className="btn btn-green-sm"
          onClick={() => onStatusChange("booked")}
          disabled={statusUpdating}
        >
          {appointment.status === "pending" ? "Confirm appointment" : "Confirm request"}
        </button>
      )
      : (
        <button type="button" className="btn btn-blue-sm" onClick={onEdit} disabled={statusUpdating}>
          Place appointment
        </button>
      )
    : null;

  const resaveAction = canCloseVisitRecords && cancelledResave ? (
    <button
      type="button"
      className="btn btn-blue-ghost-sm"
      onClick={cancelledResave.onResave}
      disabled={cancelledResave.saving || Boolean(cancelledResave.standing) || statusUpdating || statusUnknown || statusStale}
    >
      {cancelledResave.saving ? "Saving…" : "Close leftover visit records"}
    </button>
  ) : null;

  const renderAppointmentList = (
    appointmentList: Appointment[],
    visibleCount: number,
    emptyMessage: string,
  ) => {
    if (patientAppointmentsLoading && patientAppointments.length === 0) {
      return (
        <div className="ahr-receptionist-appointment-loading">
          <LoaderCircle className="ahr-receptionist-spin" size={17} />
          Loading patient appointments…
        </div>
      );
    }

    if (patientAppointmentsError) {
      return (
        <div className="ahr-receptionist-appointment-inline-error">
          {patientAppointmentsError}
        </div>
      );
    }

    if (appointmentList.length === 0) {
      return <p className="ahr-rx__plain">{emptyMessage}</p>;
    }

    const visibleAppointments = appointmentList.slice(0, visibleCount);
    const hasMoreAppointments = visibleAppointments.length < appointmentList.length;
    const nextPageSize = Math.min(
      APPOINTMENT_HISTORY_PAGE_SIZE,
      appointmentList.length - visibleAppointments.length,
    );

    return (
      <>
        <div className="ahr-receptionist-appointment-history-list">
          {visibleAppointments.map((patientAppointment, index) => {
            const timelineIndicator = getAppointmentTimelineIndicator(patientAppointment);
            const appointmentPractitioner = resolveAppointmentPractitionerLabel(
              patientAppointment,
              practitionersList,
              "Unknown practitioner",
            );

            return (
              <article
                key={patientAppointment.id || `${patientAppointment.start || "no-start"}-${index}`}
                className="ahr-receptionist-appointment-history-row"
              >
                <div className="ahr-receptionist-appointment-history-row__date">
                  <strong>{formatAppointmentListDate(patientAppointment.start)}</strong>
                  <span>{formatAppointmentTimeRange(patientAppointment, zoneLabelFor(patientAppointment))}</span>
                </div>

                <div className="ahr-receptionist-appointment-history-row__details">
                  <strong>{appointmentSubjectLine(patientAppointment, { deskVideo: isVideoVisit(patientAppointment) })}</strong>
                  <span>{appointmentPractitioner}</span>
                </div>

                <span
                  className={`ahr-receptionist-appointment-history-status ahr-receptionist-appointment-history-status--${timelineIndicator.status}`}
                  aria-label={`Appointment status: ${timelineIndicator.label}`}
                >
                  <AppointmentTimelineStatusIcon status={timelineIndicator.status} />
                  {timelineIndicator.label}
                </span>
              </article>
            );
          })}
        </div>

        <div className="ahr-receptionist-appointment-history-pagination" aria-live="polite">
          <span>
            Showing {visibleAppointments.length} of {appointmentList.length}
          </span>
          {hasMoreAppointments && (
            <span>Scroll down to load {nextPageSize} more.</span>
          )}
        </div>
      </>
    );
  };

  const statusConfirmation = statusToConfirm === "cancelled" ? (
    <div className="ak-notice ahr-rx__alert" role="alertdialog" aria-label="Cancel this visit?">
      <div>
        <p className="ahr-rx__alert-title">Cancel this visit?</p>
        <p className="ahr-rx__alert-text">The patient may receive a cancellation email. This visit cannot be restored after cancellation. Who asked to cancel?</p>
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" className="btn btn-red-sm" onClick={() => { setStatusToConfirm(null); onStatusChange("cancelled", "patient"); }}>
            The patient
          </button>
          <button type="button" className="btn btn-red-sm" onClick={() => { setStatusToConfirm(null); onStatusChange("cancelled", "practice"); }}>
            The practice
          </button>
          <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setStatusToConfirm(null)}>
            Keep it
          </button>
        </div>
      </div>
    </div>
  ) : statusToConfirm === "fulfilled" && (
    <div className="ak-notice ahr-rx__alert" role="alertdialog" aria-label="Mark this visit completed?">
      <div>
        <p className="ahr-rx__alert-title">Mark this visit completed?</p>
        <p className="ahr-rx__alert-text">Confirm that this visit took place.</p>
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" className="btn btn-blue-sm" onClick={() => { setStatusToConfirm(null); onStatusChange("fulfilled"); }}>
            Mark completed
          </button>
          <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setStatusToConfirm(null)}>
            Keep current status
          </button>
        </div>
      </div>
    </div>
  );

  const statusDetails = (
    <div
      ref={statusFieldRef}
      className={`ahr-receptionist-appointment-status-field ahr-rx__field${
        highlightStatus ? " ahr-receptionist-appointment-status-field--attention" : ""
      }`}
    >
      <span className="ak-label ahr-rx__label">Appointment status</span>
      {statusSelect(statusUnknown ? "" : receptionistStatus, statusUpdating || statusUnknown || statusStale, "Appointment status")}
      {statusConfirmation}
      {statusUnknown ? (
        alert(
          "Could not check the change",
          "We could not check if your change was saved. Press Check again to find out.",
          onCheckStatus ? { label: "Check again", onClick: onCheckStatus } : undefined,
        )
      ) : statusStale ? (
        alert(
          `Could not change ${firstName}'s appointment`,
          statusRefusal ?? statusError ?? "Someone else changed this appointment, so nothing was saved.",
          onReloadStatus ? { label: "Load it as it is now", onClick: onReloadStatus } : undefined,
        )
      ) : statusRefusal ? (
        alert(`Could not change ${firstName}'s appointment`, `${statusRefusal} It is still ${lastSavedLabel}.`)
      ) : statusError ? (
        alert(`Could not change ${firstName}'s appointment`, `${statusError} It is still ${lastSavedLabel}.`)
      ) : statusNote && statusNote.length > 0 ? (
        <div role="status" className="ahr-rx__note" data-testid="appointment-status-note">
          {statusNote.map((line) => <p key={line}>{line}</p>)}
        </div>
      ) : cancelled ? (!needsChecking && <CancelledAppointmentNotice />) : (
        <p className="ahr-rx__note ahr-receptionist-appointment-status-field__hint">
          Completed and Cancelled ask for confirmation. Other changes save right away.
        </p>
      )}
      {needsChecking && (
        <p className="ahr-rx__note">
          {visitStatus === "finished"
            ? "The appointment was cancelled, and care was recorded. Check with the clinician if you need to follow up."
            : "The appointment was cancelled, and care is still in progress. The clinician can finish the visit."}
        </p>
      )}
    </div>
  );

  const detailRows = [
    { label: "Appointment type", value: appointmentType },
    { label: "Prefers", value: awaitingPlacement ? undefined : preferredAvailability },
    { label: "Description", value: appointment.description },
    { label: "Patient instructions", value: appointment.patientInstruction },
    { label: "Comment", value: appointment.comment },
  ].filter((row): row is { label: string; value: string } => Boolean(row.value));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ahr-receptionist-appointment-dialog">
        <DialogHeader className="ahr-rx__head">
          <DialogTitle>{videoVisit ? "Video visit details" : "Appointment details"}</DialogTitle>
          <DialogDescription className="sr-only">
            {patient} · {appointmentType}
          </DialogDescription>
        </DialogHeader>

        <div className="ahr-rx__body" onScroll={handleDialogBodyScroll}>
          {editNotice && <p className="ak-notice ak-notice--success" role="status">{editNotice}</p>}
          <dl className="ahr-rx__facts">
            {reasonText && <div>
              <dt>Reason for booking</dt>
              <dd>{reasonText}</dd>
            </div>}
            <div>
              <dt>Patient</dt>
              <dd>{patient}</dd>
            </div>
            {awaitingPlacement && (
              <div>
                <dt>Requested</dt>
                <dd>{preferredAvailability}</dd>
              </div>
            )}
            <div>
              <dt>Practitioner</dt>
              <dd className={practitioner === NOT_CHOSEN ? "text-muted-foreground" : undefined}>{practitioner}</dd>
            </div>
            <div>
              <dt>Appointment</dt>
              {awaitingPlacement ? (
                <dd className="text-muted-foreground">{NOT_CHOSEN}</dd>
              ) : (
                <dd>{formatAppointmentWhen(appointment, viewerZoneLabel)}</dd>
              )}
            </div>
            {/* No organization fallback: on a staff surface a missing Location is left absent rather than
                named as the practice, which would call a video visit an in-person one. */}
            {appointmentLocation && (
              <div>
                <dt>Location</dt>
                <dd>{appointmentLocation}</dd>
              </div>
            )}
          </dl>

          {view === "saving" && (
            <div className="ahr-rx__field">
              <span className="ak-label ahr-rx__label">Appointment status</span>
              {statusSelect(requestedStatus ?? receptionistStatus, true, "Appointment status")}
              <p className="ahr-rx__updating" role="status">{requestedIsCheckIn ? "Checking in…" : "Saving…"}</p>
              {requestedIsCheckIn && <p className="ahr-rx__note">Last saved status: {lastSavedLabel}.</p>}
            </div>
          )}

          {view === "failed" && (
            <>
              {alert(
                requestedIsCheckIn ? `Could not check in ${firstName}` : `Could not change ${firstName}'s appointment to ${requestedLabel}`,
                `Nothing was saved. The appointment is still ${lastSavedLabel}.`,
                onRetryStatus && appointment.status !== "cancelled" ? {
                  label: requestedIsCheckIn ? "Retry check-in" : "Retry",
                  onClick: () => { setStatusToConfirm(null); onRetryStatus(); },
                } : undefined,
              )}
              <div className="ahr-rx__field">
                <span className="ak-label ahr-rx__label">Requested status</span>
                {statusSelect(requestedStatus as string, false, "Requested status")}
                {statusConfirmation}
                <p className="ahr-rx__note">Last saved status: {lastSavedLabel}</p>
              </div>
            </>
          )}

          {view === "details" && (
            <>
              {checkout && (
                <section className="ahr-rx__section" aria-labelledby="appointment-checkout-heading">
                  <h4 id="appointment-checkout-heading" className="ahr-rx__heading">Checkout</h4>
                  <p className="ahr-rx__note">
                    The visit is finished.{" "}
                    {checkout.onInvoices
                      ? "Take a payment or book a follow-up if needed, then mark checkout done."
                      : "Book a follow-up if needed, then mark checkout done."}
                  </p>
                  {checkout.note && checkout.note.length > 0 && (
                    <div role="status" className="ahr-rx__note" data-testid="checkout-note">
                      {checkout.note.map((line) => <p key={line}>{line}</p>)}
                    </div>
                  )}
                  {checkout.error && (
                    <p role="alert" className="ahr-rx__note text-destructive">{checkout.error}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    {checkout.onInvoices && (
                      <button type="button" className="btn btn-blue-ghost-sm" onClick={checkout.onInvoices}>
                        Invoices
                      </button>
                    )}
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={checkout.onScheduleFollowUp}>
                      Schedule follow-up
                    </button>
                    <button
                      type="button"
                      className="btn btn-blue-sm"
                      onClick={checkout.onDone}
                      disabled={checkout.saving}
                    >
                      {checkout.saving ? "Saving…" : "Checkout done"}
                    </button>
                  </div>
                </section>
              )}
              {statusDetails}

              {cancelled && cancelledResave && Boolean(canCloseVisitRecords || cancelledResave.saving || cancelledResave.error
                || cancelledResave.note?.length || cancelledResave.visitRecordLine) && (
                <section className="ahr-rx__section" aria-labelledby="appointment-resave-heading">
                  <h4 id="appointment-resave-heading" className="ahr-rx__heading">Visit records</h4>
                  {cancelledResave.saving && !canCloseVisitRecords && <p role="status" className="ahr-rx__note">Saving…</p>}
                  {cancelledResave.error
                    ? alert(
                      "Could not save the visit again",
                      cancelledResave.error,
                      cancelledResave.standing && cancelledResave.onReload && !cancelledResave.saving
                        ? { label: "Load it as it is now", onClick: cancelledResave.onReload }
                        : undefined,
                    )
                    : cancelledResave.note && cancelledResave.note.length > 0 ? (
                      <div role="status" className="ahr-rx__note" data-testid="cancelled-resave-note">
                        {cancelledResave.note.map((line) => <p key={line}>{line}</p>)}
                      </div>
                    ) : canCloseVisitRecords && !cancelledResave.visitRecordLine && (
                      <p className="ahr-rx__note">A visit record is still open, and care has not started. Close the unused record here.</p>
                    )}
                  {cancelledResave.visitRecordLine && (
                    <p role="alert" className="ahr-rx__note" data-testid="cancelled-resave-visit-record">{cancelledResave.visitRecordLine}</p>
                  )}
                </section>
              )}
              {!checkout && checkoutSavedNote && checkoutSavedNote.length > 0 && (
                <section className="ahr-rx__section" aria-labelledby="appointment-checkout-heading">
                  <h4 id="appointment-checkout-heading" className="ahr-rx__heading">Checkout</h4>
                  <div role="status" className="ahr-rx__note" data-testid="checkout-note">
                    {checkoutSavedNote.map((line) => <p key={line}>{line}</p>)}
                  </div>
                </section>
              )}

              {appointmentPatientId(appointment) && (
                <section className="ahr-rx__section" aria-labelledby="appointment-authorization-heading">
                  <h4 id="appointment-authorization-heading" className="ahr-rx__heading">Agreements</h4>
                  {/* Three documents, one row each, the same bundle the patient meets. An outstanding one
                      draws the capture panel; an answered one draws its settled row. */}
                  {ORG_AGREEMENT_ORDER.map((instrument) => (
                    <RecordAuthorizationDialog
                      key={instrument}
                      instrument={instrument}
                      patientId={appointmentPatientId(appointment) as string}
                      patientName={patient}
                      patientHasLogin={patientNames.logins?.[appointmentPatientId(appointment) as string]}
                      presentation="fallback"
                      onRecorded={() => void recheckAgreements()}
                    />
                  ))}
                </section>
              )}

              <section className="ahr-rx__section" aria-labelledby="appointment-tasks-heading">
                <h4 id="appointment-tasks-heading" className="ahr-rx__heading">
                  Patient tasks
                  {confirmedTaskCount > 0 && (
                    // The count covers every task listed below, this visit's and the patient's others, as the board does.
                    <span className="ahr-rx__count">{completedTaskCount} of {confirmedTaskCount}{confirmedTaskCount < listedTasks.length ? " checked tasks" : ""} complete for this patient</span>
                  )}
                </h4>

                {canAssignForm && patientId && (assignmentOpen ? (
                  agreements.state === "known" && !agreements.mayTreat ? (
                    <p className="ahr-rx__plain" role="status">
                      Record the patient&apos;s practice agreements above before assigning a form.
                    </p>
                  ) : (
                    <QuestionnaireTaskAssignmentModal
                      isOpen
                      presentation="inline"
                      patient={{ resourceType: "Patient", id: patientId, name: [{ text: patient }] }}
                      appointment={appointment}
                      formTitle="Assign form"
                      formDescription={patientNames.logins?.[patientId] === false
                        ? "The patient needs to sign in to the patient portal to fill out this form."
                        : "The form will be due before this visit."}
                      submitLabel="Assign form"
                      onClose={() => setFormAssignmentVisit(undefined)}
                      onAssigned={() => {
                        setAssignedFormVisit(appointment.id);
                        onRetryTasks?.();
                      }}
                    />
                  )
                ) : (
                  <button type="button" className="btn btn-blue-ghost-sm" onClick={() => {
                    setAssignedFormVisit(undefined);
                    setFormAssignmentVisit(appointment.id);
                  }}>
                    Assign form
                  </button>
                ))}
                <p role="status" className={formAssigned ? "ahr-rx__note" : "sr-only"}>
                  {formAssigned ? "Form assigned to this visit." : ""}
                </p>

                {tasksLoading && tasks.length === 0 ? (
                  <p className="ahr-rx__plain ahr-receptionist-appointment-loading">
                    <LoaderCircle className="ahr-receptionist-spin" size={15} />
                    Loading appointment tasks…
                  </p>
                ) : taskError ? (
                  alert("Could not load tasks", taskError,
                    onRetryTasks ? { label: "Retry", onClick: onRetryTasks } : undefined)
                ) : (
                  <>
                    {confirmedTaskCount < listedTasks.length && (
                      <p className="ahr-rx__plain">We could not check some tasks.</p>
                    )}
                    {otherTasks.length > 0 && <p className="ak-label ahr-rx__label">For this visit</p>}
                    {tasks.length === 0 ? (
                      <p className="ahr-rx__plain">
                        {otherTasks.length > 0 ? "No tasks are assigned to this visit." : "No outstanding tasks for this visit."}
                      </p>
                    ) : (
                      <div className="ahr-receptionist-appointment-task-list">
                        {tasks.map((task, index) => renderTask(task, index, true))}
                      </div>
                    )}
                    {otherTasks.length > 0 && (
                      <>
                        <p className="ak-label ahr-rx__label">Other tasks for this patient</p>
                        <div className="ahr-receptionist-appointment-task-list">
                          {otherTasks.map((task, index) => renderTask(task, index, false))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </section>

              <details className="ahr-rx__more">
                <summary>More appointment details</summary>

                {detailRows.map((row) => (
                  <div key={row.label} className="ahr-rx__answer">
                    <span>{row.label}</span>
                    {row.value}
                  </div>
                ))}

                {/* The collaboration team hangs off a saved appointment id. */}
                {appointment.id && mayActOnInvitation && (
                  <section className="ahr-rx__section" aria-labelledby="visit-invitation-heading">
                    <VisitInvitationPanel appointmentId={appointment.id} />
                  </section>
                )}

                <section className="ahr-rx__section" aria-labelledby="patient-appointments-heading">
                  <h4 id="patient-appointments-heading" className="ahr-rx__heading">
                    Other appointments
                    {!patientAppointmentsLoading && !patientAppointmentsError && (
                      <span className="ahr-rx__count">{otherAppointmentCount} total</span>
                    )}
                  </h4>

                  <Tabs
                    value={activeAppointmentTab}
                    onValueChange={(value) => {
                      if (value === "upcoming" || value === "past") {
                        setActiveAppointmentTab(value);
                        paginationLockRef.current = false;
                      }
                    }}
                    className="ahr-receptionist-appointment-history-tabs"
                  >
                    <TabsList
                      variant="line"
                      className="ahr-receptionist-appointment-history-tabs__list"
                      aria-label="Patient appointment history"
                    >
                      <TabsTrigger value="upcoming" className="ahr-receptionist-appointment-history-tabs__trigger">
                        Upcoming
                        <span>{upcomingAppointments.length}</span>
                      </TabsTrigger>
                      <TabsTrigger value="past" className="ahr-receptionist-appointment-history-tabs__trigger">
                        Past
                        <span>{pastAppointments.length}</span>
                      </TabsTrigger>
                    </TabsList>

                    <TabsContent value="upcoming" className="ahr-receptionist-appointment-history-tabs__content">
                      {renderAppointmentList(upcomingAppointments, visibleUpcomingCount, "No other upcoming appointments are scheduled.")}
                    </TabsContent>

                    <TabsContent value="past" className="ahr-receptionist-appointment-history-tabs__content">
                      {renderAppointmentList(pastAppointments, visiblePastCount, "No past appointments were found.")}
                    </TabsContent>
                  </Tabs>
                </section>
              </details>
            </>
          )}
        </div>

        <div className="ahr-rx__footer">
          {view === "saving" ? null : view === "failed" && onDismissStatusError ? (
            <button type="button" className="btn btn-blue-ghost-sm" onClick={onDismissStatusError}>
              ← Back
            </button>
          ) : view === "failed" ? null : (
            <>
              {onViewProfile && (
                <button type="button" className="btn btn-blue-ghost-sm" onClick={onViewProfile}>
                  <Eye size={14} aria-hidden="true" />
                  View patient
                </button>
              )}
              <span className="ahr-rx__spacer" />
              {confirmAction}
              {resaveAction}
              {appointment.status !== "cancelled" && <button type="button" className="btn btn-blue-ghost-sm" onClick={onEdit}>
                <Pencil size={14} aria-hidden="true" />
                Edit appointment
              </button>}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
