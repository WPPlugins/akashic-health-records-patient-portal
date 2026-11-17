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
import { runWithConcurrencyLimit } from "../../../utils/runWithConcurrencyLimit";
import { holdBroadcastTask } from "./receptionistAppointmentBroadcast";

type ReceptionistAppointmentSupport = {
  appointmentTasksById: Record<string, Task[]>;
  patientTaskTotalsById: Record<string, { completed: number; total: number }>;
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

const codeOf = (error: HttpError): unknown => (error.body as { code?: unknown } | undefined)?.code;

// A refusal from the gateway itself (it names its error type) came before any patient check, so it says nothing either.
export const isTaskReadRefused = (error: unknown): boolean => error instanceof HttpError && error.status === 403
  && !error.awsErrorType && !STANDING_NOT_DECIDED.has(codeOf(error) as string);

/** Only a refusal that names the agreements is told as one; any other refusal says no more than that it was refused. */
const taskReadFailure = (error: unknown): string => {
  if (!isTaskReadRefused(error)) return TASKS_UNAVAILABLE_MESSAGE;
  return codeOf(error as HttpError) === "CONSENT_REQUIRED" ? TASKS_CONSENT_MESSAGE : TASKS_REFUSED_MESSAGE;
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
  const { fetchTasks } = useTaskServiceContext();
  const { unpackBundle } = useFhirServiceContext();
  const { currentUser, wpOrganization } = useAuthServiceContext();
  const owner = `${currentUser?.cognito?.sub ?? ""}|${wpOrganization.current?.id ?? ""}`;
  const liveOwner = useRef(owner);
  liveOwner.current = owner;
  const [resultOwner, setResultOwner] = useState(owner);
  const [appointmentTasksById, setAppointmentTasksById] = useState<Record<string, Task[]>>({});
  const [patientTaskTotalsById, setPatientTaskTotalsById] = useState<Record<string, { completed: number; total: number }>>({});
  const [taskErrorsByAppointmentId, setTaskErrorsByAppointmentId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const appointmentsRef = useRef(appointments);
  appointmentsRef.current = appointments;
  const requestSequenceRef = useRef(0);
  const appointmentsKey = useMemo(() => appointments
    .map(appointment => `${appointment.id || ""}:${getAppointmentPatientId(appointment) || ""}:${appointment.status || ""}`)
    .sort().join("|"), [appointments]);

  const refresh = useCallback(async () => {
    if (owner !== liveOwner.current) return;
    const requestSequence = ++requestSequenceRef.current;
    const currentAppointments = appointmentsRef.current.filter(
      (appointment): appointment is Appointment & { id: string } => Boolean(appointment.id),
    );
    if (currentAppointments.length === 0) {
      setAppointmentTasksById({});
      setPatientTaskTotalsById({});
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

    type PatientResult = { patientId: string; appointmentTasks: Record<string, Task[]>; taskTotals?: { completed: number; total: number } };
    const readPatient = async ([patientId, patientAppointments]: [string, Array<Appointment & { id: string }>]): Promise<PatientResult> => {
        const appointmentTasks: Record<string, Task[]> = Object.fromEntries(
          patientAppointments.map(appointment => [appointment.id, [] as Task[]]),
        );
        try {
          // Task search needs only the patient id; its server enforces access without a clinical or demographics pre-read.
          const tasks = unpackBundle(await fetchTasks({ resourceType: "Patient", id: patientId })) as Task[];
          const displayed = tasks.filter(task => DISPLAY_APPOINTMENT_TASK_STATUSES.has(task.status));
          displayed.forEach(task => {
            const resolved = resolveTaskAppointment(task, patientAppointments);
            if (resolved?.id && appointmentTasks[resolved.id]) appointmentTasks[resolved.id].push(task);
          });
          return { patientId, appointmentTasks, taskTotals: {
            total: displayed.length,
            completed: displayed.filter(task => task.status === "completed").length,
          } };
        } catch (error) {
          const failure = taskReadFailure(error);
          patientAppointments.forEach(appointment => {
            taskErrors[appointment.id] = failure;
          });
          return { patientId, appointmentTasks, taskTotals: undefined };
        }
    };
    const patientResults: PatientResult[] = [];
    await runWithConcurrencyLimit(Array.from(appointmentsByPatient.entries()), TASK_READS_AT_ONCE,
      async (entry) => { patientResults.push(await readPatient(entry)); });
    if (requestSequence !== requestSequenceRef.current || owner !== liveOwner.current) return;
    const nextAppointmentTasks: Record<string, Task[]> = {};
    const nextPatientTaskTotals: Record<string, { completed: number; total: number }> = {};
    patientResults.forEach(result => {
      Object.assign(nextAppointmentTasks, result.appointmentTasks);
      if (result.taskTotals) nextPatientTaskTotals[result.patientId] = result.taskTotals;
    });
    currentAppointments.forEach(appointment => { nextAppointmentTasks[appointment.id] ??= []; });
    setAppointmentTasksById(nextAppointmentTasks);
    setPatientTaskTotalsById(nextPatientTaskTotals);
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
      holdBroadcastTask(cloudEvent);
      void refresh();
    };
    events.forEach((name) => subscribe(name, onTask));
    return () => events.forEach((name) => unsubscribe(name, onTask));
  }, [refresh, subscribe, unsubscribe]);

  const current = resultOwner === owner;
  return {
    appointmentTasksById: current ? appointmentTasksById : {},
    patientTaskTotalsById: current ? patientTaskTotalsById : {},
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

      setRead({ patientId, appointments: dedupedAppointments });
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
