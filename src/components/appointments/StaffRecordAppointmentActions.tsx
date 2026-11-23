import type { Appointment } from 'fhir/r4';
import { CalendarPlus, CalendarX } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useCapabilityServiceContext } from '../../services/CapabilityService';
import { FRONT_DESK_APPOINTMENTS } from '../PortalFrameHeader/frontDeskHeaderAction';
import { staffAppointmentRequest } from './staffAppointmentRequest';
import { staffMayCancel } from '../../utils/appointmentCancellation';
import { Button } from '../ui/button';

export default function StaffRecordAppointmentActions({ patientId, appointment, onNavigate }: {
    patientId?: string;
    appointment?: Appointment;
    onNavigate?: () => void;
}) {
    const navigate = useNavigate();
    const { mayCall, isConditionalOnResource } = useCapabilityServiceContext();
    const mayCancel = mayCall('PUT', '/Appointment/*') !== false
        || isConditionalOnResource('PUT', '/Appointment/*');
    const open = (kind: 'book' | 'cancel', id: string) => {
        const state = staffAppointmentRequest(kind, id);
        onNavigate?.();
        navigate(FRONT_DESK_APPOINTMENTS, { state });
    };
    return <div className="flex flex-wrap gap-2">
        {patientId && mayCall('POST', '/Appointment') !== false && (
            <button type="button" className="btn btn-blue" onClick={() => open('book', patientId)}>
                <CalendarPlus aria-hidden="true" size={16} />Book appointment
            </button>
        )}
        {appointment?.id && staffMayCancel(appointment)
            && mayCancel && (
            <Button variant="destructive" className="btn btn-red-ghost" onClick={() => open('cancel', appointment.id!)}>
                <CalendarX aria-hidden="true" size={16} />Cancel appointment
            </Button>
        )}
    </div>;
}
