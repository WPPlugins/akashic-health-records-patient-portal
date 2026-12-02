import type { Appointment } from 'fhir/r4';
import { useCallback } from 'react';
import { useFhirAppointmentBroadcast } from '.';
import { useAppointmentServiceContext, usePatientServiceContext } from '../services';
import { applyAppointmentEvent } from '../utils/liveDayEvents';
import { isArchived } from '../utils/archivedResource';
import { useAppointmentBroadcastOrder } from './useAppointmentBroadcastOrder';

/** Publishes socket changes to the patient appointment list used by Home and My Appointments. */
export function useAppointmentListBroadcast(onRemoved?: (appointment: Appointment) => void) {
    const { appointmentsList, setAppointmentsList } = useAppointmentServiceContext();
    const { patientState } = usePatientServiceContext();
    const accept = useAppointmentBroadcastOrder(appointmentsList, patientState?.id);

    const remove = useCallback((appointment: Appointment) => {
        if (!accept(appointment, true)) return;
        setAppointmentsList((current) => applyAppointmentEvent(current, appointment, true));
        onRemoved?.(appointment);
    }, [accept, setAppointmentsList, onRemoved]);

    const upsert = useCallback((appointment: Appointment) => {
        if (isArchived(appointment)) remove(appointment);
        else if (accept(appointment, false)) setAppointmentsList((current) => applyAppointmentEvent(current, appointment));
    }, [accept, remove, setAppointmentsList]);

    useFhirAppointmentBroadcast({ onCreate: upsert, onUpdate: upsert, onDelete: remove });
}
