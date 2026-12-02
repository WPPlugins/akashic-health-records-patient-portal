import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Appointment, Patient, Task } from "fhir/r4";
import {
  resolveTaskAppointment,
  useAppointmentServiceContext,
  useAuthServiceContext,
  useFhirServiceContext,
  useTaskServiceContext,
  useWebSocketServiceContext,
} from "../../../services";
import { HttpError } from "../../../services/HttpService.tsx";
import { useRereadOnReturn } from "../../../hooks/useRereadOnReturn";
import { DISPLAY_APPOINTMENT_TASK_STATUSES } from "../../../utils/appointmentTasks";
import { isDeskTaskStatusUnconfirmed, isDiagnosticOrderTask, isFrontDeskWorkspace, matchesDeskDiagnosticRelease,
  unconfirmDeskTaskStatus } from "../../../utils/deskDiagnosticTasks";
import { LAB_RELEASED_EVENT, LAB_RETURNED_EVENT } from "../../../utils/diagnosticOrderQueue";
import { runWithConcurrencyLimit } from "../../../utils/runWithConcurrencyLimit";
import { reconcileAppointmentRows } from "../../../utils/writeThroughHold";
import { appointmentInQuery } from "../../../utils/appointmentHoldScope";
import { isCutoffBound } from "../../../utils/searchTruncation";
import { isReferralTask } from "../../../utils/referralQueue";
import { holdBroadcastTask } from "./receptionistAppointmentBroadcast";

type ReceptionistAppointmentSupport = {
  appointmentTasksById: Record<string, Task[]>;
  patientTaskTotalsById: Record<string, { completed: number; total: number; unconfirmed?: true }>;
  /** Every task the board counts for each patient, so a card can list what the count stands for. */
  patientTasksById: Record<string, Task[]>;
  taskErrorsByAppointmentId: Record<string, string>;
  loading: boolean;
  refresh: () => Promise<void>;
};

const TASKS_CONSENT_MESSAGE = "You cannot see this patient's tasks. They may still need to answer this practice's agreements.";
const TASKS_REFUSED_MESSAGE = "You cannot see this patient's tasks.";
const TASKS_UNAVAILABLE_MESSAGE = "We could not load tasks for this appointment. Try again.";
// Each task read re-checks the patient's standing with many record reads, so a full board read at once is throttled.
const TASK_READS_AT_ONCE = 3;
// The server could not check, or saw the check move, which says nothing about the agreements.
const STANDING_NOT_DECIDED = new Set(["CLINICAL_STANDING_UNAVAILABLE", "CLINICAL_STANDING_CHANGED"]);
const showDeskTask = (task: Task) =>
  !isReferralTask(task) && (DISPLAY_APPOINTMENT_TASK_STATUSES.has(task.status) || isDeskTaskStatusUnconfirmed(task));

const codeOf = (error: HttpError): unknown => (error.body as { code?: unknown } | undefined)?.code;

// A refusal from the gateway itself (it names its error type) came before any patient check, so it says nothing either.
export const isTaskReadRefused = (error: unknown): boolean => error instanceof HttpError && error.status === 403
  && !error.awsErrorType && !STANDING_NOT_DECIDED.has(codeOf(error) as string);

/** Only a refusal that names the agreements is told as one; any other refusal says no more than that it was refused. */
const taskReadFailure = (error: unknown): string => {
  if (!isTaskReadRefused(error)) return TASKS_UNAVAILABLE_MESSAGE;
  return codeOf(error as HttpError) === "CONSENT_REQUIRED" ? TASKS_CONSENT_MESSAGE : TASKS_REFUSED_MESSAGE;
};

/**
 * The patient's tasks that are not tied to this visit, unfinished first. The board counts every task the patient
 * has, so a card that lists only this visit's would contradict the row it was opened from.
 */
export const otherPatientTasks = (
  appointment: Appointment | undefined,
  patientTasksById: Record<string, Task[]>,
  appointmentTasks: Task[],
): Task[] => {
  const patientId = appointment ? getAppointmentPatientId(appointment) : undefined;
  if (!patientId) return [];
  const here = new Set(appointmentTasks.map((task) => task.id));
  return (patientTasksById[patientId] ?? [])
    .filter((task) => !here.has(task.id))
    .sort((a, b) => Number(a.status === "completed") - Number(b.status === "completed"));
};

export type ReceptionistPatientAppointments = {
  appointments: Appointment[];
  loading: boolean;
  error?: string;
  refresh: () => Promise<void>;
};

export const getAppointmentPatientId = (appointment: Appointment): string | undefined => {
  const reference = appointment.participant?.find((participant) =>
    participant.actor?.reference?.startsWith("Patient/"),
  )?.actor?.reference;
  return reference?.split("/")[1];
};

export const useReceptionistAppointmentSupport = (
  appointments: Appointment[],
): ReceptionistAppointmentSupport => {
  const { fetchTasks, fetchTask } = useTaskServiceContext();
  const detailRead = useRef(fetchTask);
  detailRead.current = fetchTask;
  const { unpackBundle } = useFhirServiceContext();
  const auth = useAuthServiceContext();
  const { currentUser, wpOrganization } = auth;
  const frontDesk = isFrontDeskWorkspace(auth);
  const owner = `${currentUser?.cognito?.sub ?? ""}|${wpOrganization.current?.id ?? ""}|${frontDesk}`;
  const liveOwner = useRef(owner);
  liveOwner.current = owner;
  const [resultOwner, setResultOwner] = useState(owner);
  const [appointmentTasksById, setAppointmentTasksById] = useState<Record<string, Task[]>>({});
  const [patientTasksById, setPatientTasksById] = useState<Record<string, Task[]>>({});
  const taskSnapshot = useRef(patientTasksById);
  taskSnapshot.current = resultOwner === owner ? patientTasksById : {};
  const patientTaskTotalsById = useMemo(() => Object.fromEntries(Object.entries(patientTasksById).map(([id, tasks]) => [
    id, { total: tasks.length, completed: tasks.filter(task => task.status === "completed").length,
      ...(tasks.some(isDeskTaskStatusUnconfirmed) ? { unconfirmed: true as const } : {}) },
  ])), [patientTasksById]);
  const [taskErrorsByAppointmentId, setTaskErrorsByAppointmentId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const appointmentsRef = useRef(appointments);
  appointmentsRef.current = appointments;
  const requestSequenceRef = useRef(0);
  const releaseUpdates = useRef(new Map<string, Task>());
  const pendingReleaseReads = useRef(new Map<string, symbol>());
  const appointmentsKey = useMemo(() => appointments
    .map(appointment => `${appointment.id || ""}:${getAppointmentPatientId(appointment) || ""}:${appointment.status || ""}`)
    .sort().join("|"), [appointments]);

  const refresh = useCallback(async () => {
    if (owner !== liveOwner.current) return;
    const requestSequence = ++requestSequenceRef.current;
    releaseUpdates.current.clear();
    pendingReleaseReads.current.clear();
    const currentAppointments = appointmentsRef.current.filter(
      (appointment): appointment is Appointment & { id: string } => Boolean(appointment.id),
    );
    if (currentAppointments.length === 0) {
      setAppointmentTasksById({});
      setPatientTasksById({});
      setTaskErrorsByAppointmentId({});
      setResultOwner(owner);
      setLoading(false);
      return;
    }
    setLoading(true);
    const appointmentsByPatient = new Map<string, Array<Appointment & { id: string }>>();
    const taskErrors: Record<string, string> = {};
    currentAppointments.forEach(appointment => {
      const patientId = getAppointmentPatientId(appointment);
      if (!patientId) {
        taskErrors[appointment.id] = "This appointment has no patient.";
        return;
      }
      const patientAppointments = appointmentsByPatient.get(patientId) || [];
      patientAppointments.push(appointment);
      appointmentsByPatient.set(patientId, patientAppointments);
    });

    type PatientResult = { patientId: string; tasks: Task[] };
    const readPatient = async ([patientId, patientAppointments]: [string, Array<Appointment & { id: string }>]): Promise<PatientResult> => {
        try {
          // Task search needs only the patient id; its server enforces access without a clinical or demographics pre-read.
          const tasks = unpackBundle(await fetchTasks({ resourceType: "Patient", id: patientId })) as Task[];
          return { patientId, tasks };
        } catch (error) {
          const failure = taskReadFailure(error);
          patientAppointments.forEach(appointment => {
            taskErrors[appointment.id] = failure;
          });
          return { patientId, tasks: [] };
        }
    };
    const patientResults: PatientResult[] = [];
    await runWithConcurrencyLimit(Array.from(appointmentsByPatient.entries()), TASK_READS_AT_ONCE,
      async (entry) => { patientResults.push(await readPatient(entry)); });
    if (requestSequence !== requestSequenceRef.current || owner !== liveOwner.current) return;
    const nextAppointmentTasks: Record<string, Task[]> = Object.fromEntries(currentAppointments.map(appointment => [appointment.id, []]));
    const nextPatientTasks: Record<string, Task[]> = {};
    patientResults.forEach(({ patientId, tasks }) => {
      const patientAppointments = appointmentsByPatient.get(patientId) ?? [];
      if (patientAppointments.some(appointment => taskErrors[appointment.id])) return;
      const displayed = tasks.map(task => releaseUpdates.current.get(task.id ?? "") ?? task).filter(showDeskTask);
      nextPatientTasks[patientId] = displayed;
      displayed.forEach(task => {
        const resolved = resolveTaskAppointment(task, patientAppointments);
        if (resolved?.id && nextAppointmentTasks[resolved.id]) nextAppointmentTasks[resolved.id].push(task);
      });
    });
    setAppointmentTasksById(nextAppointmentTasks);
    setPatientTasksById(nextPatientTasks);
    setTaskErrorsByAppointmentId(taskErrors);
    setResultOwner(owner);
    setLoading(false);
  }, [fetchTasks, unpackBundle, owner]);

  useEffect(() => {
    void refresh();
    return () => { requestSequenceRef.current += 1; };
  }, [appointmentsKey, refresh]);
  useRereadOnReturn(() => void refresh(), appointments.length > 0);

  // Every screen that shows these tasks follows a task change as it happens, not only the desk home.
  const { subscribe, unsubscribe } = useWebSocketServiceContext();
  useEffect(() => {
    const events = ["created", "updated", "deleted"].map((action) => `com.akashichealthrecords.fhir.task.${action}`);
    const onTask = (cloudEvent: unknown) => {
      const task = (cloudEvent as { data?: Task })?.data;
      if (!frontDesk || !task || !isDiagnosticOrderTask(task)) holdBroadcastTask(cloudEvent);
      void refresh();
    };
    events.forEach((name) => subscribe(name, onTask));
    const onRelease = (notice: unknown) => {
      if (!frontDesk || owner !== liveOwner.current) return;
      const requestSequence = requestSequenceRef.current;
      Object.entries(taskSnapshot.current).forEach(([patientId, tasks]) => tasks.forEach(task => {
        const id = task.id;
        if (!id || !matchesDeskDiagnosticRelease(notice, task)) return;
        const request = Symbol();
        pendingReleaseReads.current.set(id, request);
        void detailRead.current(id, { fresh: true }).catch(() => unconfirmDeskTaskStatus(task)).then(updated => {
          if (owner !== liveOwner.current || requestSequence !== requestSequenceRef.current || pendingReleaseReads.current.get(id) !== request) return;
          pendingReleaseReads.current.delete(id);
          if (updated.id !== id || updated.for?.reference !== task.for?.reference) return;
          releaseUpdates.current.set(id, updated);
          const replace = (rows: Task[]) => rows.map(row => row.id === id ? updated : row).filter(showDeskTask);
          setPatientTasksById(previous => previous[patientId] ? { ...previous, [patientId]: replace(previous[patientId]) } : previous);
          setAppointmentTasksById(previous => Object.fromEntries(Object.entries(previous).map(([appointmentId, rows]) => [
            appointmentId, rows.some(row => row.id === id) ? replace(rows) : rows,
          ])));
        });
      }));
    };
    subscribe(LAB_RELEASED_EVENT, onRelease);
    subscribe(LAB_RETURNED_EVENT, onRelease);
    return () => {
      events.forEach((name) => unsubscribe(name, onTask));
      unsubscribe(LAB_RELEASED_EVENT, onRelease);
      unsubscribe(LAB_RETURNED_EVENT, onRelease);
    };
  }, [frontDesk, owner, refresh, subscribe, unsubscribe]);

  const current = resultOwner === owner;
  return {
    appointmentTasksById: current ? appointmentTasksById : {},
    patientTaskTotalsById: current ? patientTaskTotalsById : {},
    patientTasksById: current ? patientTasksById : {},
    taskErrorsByAppointmentId: current ? taskErrorsByAppointmentId : {},
    loading: loading || !current,
    refresh,
  };
};

export const useReceptionistPatientAppointments = (
  appointment?: Appointment,
  enabled = true,
): ReceptionistPatientAppointments => {
  const { fetchAppointments } = useAppointmentServiceContext();
  const { unpackBundle } = useFhirServiceContext();
  const patientId = appointment ? getAppointmentPatientId(appointment) : undefined;

  // Every answer is stamped with the patient it was read for, and only the current patient's is shown:
  // one patient's history never renders under another while the second read is in flight or failed.
  const [read, setRead] = useState<{ patientId?: string; appointments: Appointment[]; error?: string }>({ appointments: [] });
  const [loading, setLoading] = useState(false);
  const requestSequenceRef = useRef(0);

  const refresh = useCallback(async () => {
    const requestSequence = ++requestSequenceRef.current;

    if (!enabled || !patientId) {
      setRead({ appointments: [] });
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const bundle = await fetchAppointments({
        resourceType: "Patient",
        id: patientId,
      } as Patient);
      const patientAppointments = unpackBundle(bundle) as Appointment[];
      const dedupedAppointments = Array.from(
        new Map(
          patientAppointments.map((patientAppointment, index) => [
            patientAppointment.id ||
              `${patientAppointment.start || "no-start"}:${patientAppointment.end || "no-end"}:${index}`,
            patientAppointment,
          ]),
        ).values(),
      );

      if (requestSequence !== requestSequenceRef.current) {
        return;
      }

      setRead({ patientId, appointments: reconcileAppointmentRows(dedupedAppointments,
        (appointment) => appointmentInQuery(appointment, { patientId }), isCutoffBound(bundle)) });
    } catch (appointmentsError) {
      console.error(
        `Failed to load appointment history for Patient/${patientId}:`,
        appointmentsError,
      );

      if (requestSequence !== requestSequenceRef.current) {
        return;
      }

      setRead({ patientId, appointments: [], error: "We could not load this patient's other appointments." });
    } finally {
      if (requestSequence === requestSequenceRef.current) {
        setLoading(false);
      }
    }
  }, [enabled, fetchAppointments, patientId, unpackBundle]);

  useEffect(() => {
    void refresh();

    return () => {
      requestSequenceRef.current += 1;
    };
  }, [refresh]);

  const current = Boolean(patientId) && read.patientId === patientId;
  return {
    appointments: current ? read.appointments : [],
    loading: Boolean(enabled && patientId) && (loading || !current),
    error: current ? read.error : undefined,
    refresh,
  };
};
