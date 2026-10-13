import { useEffect } from 'react';
import { Device } from 'fhir/r4';
import {
    useDeviceServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirDeviceBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { devicesList, setDevicesList } = useDeviceServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleDeviceEvent = (cloudEvent: any) => {
            const device: Device = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(device.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.device.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setDevicesList(prev =>
                            prev.some(p => p.id === device.id)
                                ? prev.map(p => p.id === device.id ? device : p)
                                : [...prev, device]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.device.updated':
                        setDevicesList(prev =>
                            isArchived(device)
                                ? prev.filter(p => p.id !== device.id)
                                : prev.map(p => p.id === device.id ? device : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.device.deleted':
                        setDevicesList(prev => prev.filter(p => p.id !== device.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.device.created', handleDeviceEvent);
        subscribe('com.akashichealthrecords.fhir.device.updated', handleDeviceEvent);
        subscribe('com.akashichealthrecords.fhir.device.deleted', handleDeviceEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.device.created', handleDeviceEvent);
            unsubscribe('com.akashichealthrecords.fhir.device.updated', handleDeviceEvent);
            unsubscribe('com.akashichealthrecords.fhir.device.deleted', handleDeviceEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, devicesList]);
};
