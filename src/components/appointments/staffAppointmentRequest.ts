import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { Appointment, Patient } from 'fhir/r4';
import { useAppointmentServiceContext, usePatientServiceContext } from '../../services';
import { isSaveRetired, useSaveScope } from '../../utils/saveOperation';
import { onViewerChange, viewerEpoch } from '../../utils/writeThroughHold';

type Request = { kind: 'book' | 'cancel'; id: string; viewer: number };

export const staffAppointmentRequest = (kind: Request['kind'], id: string) => ({
    staffAppointmentRequest: { kind, id, viewer: viewerEpoch() },
});

export const useStaffAppointmentRequest = (actions: {
    onBook: (patient: Patient) => void;
    onCancel: (appointment: Appointment) => void;
    onError: (message: string) => void;
}) => {
    const location = useLocation();
    const navigate = useNavigate();
    const { fetchPatient } = usePatientServiceContext();
    const { fetchAppointment } = useAppointmentServiceContext();
    const [request, setRequest] = useState<Request>();
    const callbacks = useRef(actions);
    callbacks.current = actions;
    const readers = useRef({ fetchPatient, fetchAppointment });
    readers.current = { fetchPatient, fetchAppointment };
    const scope = useSaveScope(request?.id);
    const cancel = useCallback(() => {
        scope.renew();
        setRequest(undefined);
    }, [scope]);

    useEffect(() => onViewerChange(cancel), [cancel]);
    useEffect(() => {
        const value = (location.state as { staffAppointmentRequest?: Request } | null)?.staffAppointmentRequest;
        if (!value) return;
        navigate(location.pathname, { replace: true, state: null });
        if ((value.kind === 'book' || value.kind === 'cancel') && value.viewer === viewerEpoch()
            && typeof value.id === 'string' && /^[A-Za-z0-9.-]{1,64}$/.test(value.id)) setRequest(value);
    }, [location.pathname, location.state, navigate]);

    useEffect(() => {
        if (!request || request.viewer !== viewerEpoch()) return;
        const operation = scope.start();
        const { fetchPatient, fetchAppointment } = readers.current;
        void (async () => {
            try {
                if (request.kind === 'book') {
                    const patient = await operation.step(() => fetchPatient(request.id, false, undefined, true, operation.transport));
                    if (patient.id !== request.id) throw new Error('Patient did not match the request');
                    callbacks.current.onBook(patient);
                } else {
                    const appointment = await operation.step(() => fetchAppointment(request.id, true, operation.transport));
                    if (appointment.id !== request.id) throw new Error('Appointment did not match the request');
                    callbacks.current.onCancel(appointment);
                }
            } catch (error) {
                if (!isSaveRetired(error) && operation.belongs()) callbacks.current.onError('We could not open this appointment. Try again.');
            } finally {
                if (operation.belongs()) setRequest(undefined);
            }
        })();
        return () => operation.retire();
    }, [request, scope]);
    return { opening: request?.kind, cancel };
};
