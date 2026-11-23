import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Appointment, Encounter } from 'fhir/r4';
import { useLiveDayEvents } from '../../../hooks/useLiveDayEvents';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { useAppointmentServiceContext } from '../../../services/AppointmentService';
import { useSaveScope } from '../../../utils/saveOperation';
import { compareVersions, onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';

const APPOINTMENT_REFERENCE = /^Appointment\/([A-Za-z0-9.-]{1,64})$/;
const REREAD_MS = 30_000;

export function usePrevisitAppointment(encounter: Encounter | undefined, patientId: string, shown?: Appointment): Appointment | undefined {
  const { fetchAppointment } = useAppointmentServiceContext();
  const fetchCurrent = useRef(fetchAppointment);
  fetchCurrent.current = fetchAppointment;
  const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
  const links = encounter?.appointment ?? [];
  const reference = links.length === 1 ? links[0]?.reference
    : links.find((link) => shown?.id && link.reference === `Appointment/${shown.id}`)?.reference;
  const appointmentId = APPOINTMENT_REFERENCE.exec(reference ?? '')?.[1];
  const opening = encounter?.id && encounter.subject?.reference === `Patient/${patientId}` && appointmentId
    ? JSON.stringify([viewer, encounter.serviceProvider?.reference, encounter.id, patientId, appointmentId]) : undefined;
  const currentOpening = useRef(opening);
  currentOpening.current = opening;
  const scope = useSaveScope(opening);
  const [answer, setAnswer] = useState<{ opening: string; appointment: Appointment }>();
  const reread = useRef<() => void>(() => {});

  useLiveDayEvents((event) => {
    if (event.kind === 'appointment' && event.resource.id === appointmentId) reread.current();
  }, () => reread.current(), Boolean(opening));
  useRereadOnReturn(() => reread.current(), Boolean(opening));

  useEffect(() => {
    if (!opening || !appointmentId) return;
    let reading: ReturnType<typeof scope.start> | undefined;
    const load = () => {
      if (currentOpening.current !== opening || viewerEpoch() !== viewer || document.visibilityState === 'hidden') return;
      // The notice names the visit. The authorized read by id supplies the saved time.
      reading?.retire();
      const operation = scope.start(10_000);
      reading = operation;
      void operation.step(() => fetchCurrent.current(appointmentId, true, operation.transport))
        .then((appointment) => {
          if (!operation.belongs() || appointment.resourceType !== 'Appointment' || appointment.id !== appointmentId
            || !appointment.participant?.some((p) => p.actor?.reference === `Patient/${patientId}`)) return;
          setAnswer((previous) => {
            const order = previous?.opening === opening ? compareVersions(appointment, previous.appointment) : undefined;
            return order === -1 || order === 0 ? previous : { opening, appointment };
          });
        })
        .catch(() => undefined)
        .finally(() => {
          operation.retire();
          if (reading === operation) reading = undefined;
        });
    };
    reread.current = load;
    load();
    const timer = window.setInterval(load, REREAD_MS);
    return () => {
      reread.current = () => {};
      window.clearInterval(timer);
      reading?.retire();
    };
  }, [opening, appointmentId, patientId, scope, viewer]);

  const initial = !appointmentId || shown?.id === appointmentId ? shown : undefined;
  const fresh = answer?.opening === opening ? answer?.appointment : undefined;
  return fresh && (!initial || compareVersions(initial, fresh) !== 1) ? fresh : initial;
}
