import { useEffect } from 'react';
import { Device } from 'fhir/r4';
import { usePatientServiceContext, useWebSocketServiceContext } from '../services';

interface UseDeviceWebSocketOptions {
    device?: Device;
    deviceId?: string;
    isOpen?: boolean;
    onUpdate: (device: Device) => void;
    onDelete: () => void;
}

export const useFhirDeviceTargetedBroadcast = ({
                                                   device,
                                                   deviceId,
                                                   isOpen = true,
                                                   onUpdate,
                                                   onDelete
                                               }: UseDeviceWebSocketOptions) => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { patientState } = usePatientServiceContext();

    useEffect(() => {
        if (!patientState || !device || !isOpen) {
            return;
        }

        const handleDeviceEvent = (cloudEvent: any) => {
            const devicePayload: Device = cloudEvent.data;
            const eventType = cloudEvent.type;

            const targetId = deviceId || device.id;

            if (devicePayload.id === targetId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.device.updated':
                        onUpdate(devicePayload);
                        break;
                    case 'com.akashichealthrecords.fhir.device.deleted':
                        onDelete();
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.device.updated', handleDeviceEvent);
        subscribe('com.akashichealthrecords.fhir.device.deleted', handleDeviceEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.device.updated', handleDeviceEvent);
            unsubscribe('com.akashichealthrecords.fhir.device.deleted', handleDeviceEvent);
        };
    }, [patientState, device, deviceId, isOpen, onUpdate, onDelete, subscribe, unsubscribe]);
};
