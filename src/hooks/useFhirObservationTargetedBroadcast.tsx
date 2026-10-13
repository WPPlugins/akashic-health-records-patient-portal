import { useEffect } from 'react';
import { Observation } from 'fhir/r4';
import { usePatientServiceContext, useWebSocketServiceContext } from '../services';

interface UseObservationWebSocketOptions {
    observation?: Observation;
    observationId?: string;
    isOpen?: boolean;
    onUpdate: (observation: Observation) => void;
    onDelete: () => void;
}

export const useFhirObservationTargetedBroadcast = ({
                                                        observation,
                                                        observationId,
                                                        isOpen = true,
                                                        onUpdate,
                                                        onDelete
                                                    }: UseObservationWebSocketOptions) => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { patientState } = usePatientServiceContext();

    useEffect(() => {
        if (!patientState || !observation || !isOpen) {
            return;
        }

        const handleObservationEvent = (cloudEvent: any) => {
            const observationPayload: Observation = cloudEvent.data;
            const eventType = cloudEvent.type;

            const targetId = observationId || observation.id;

            if (observationPayload.id === targetId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.observation.updated':
                        onUpdate(observationPayload);
                        break;
                    case 'com.akashichealthrecords.fhir.observation.deleted':
                        onDelete();
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.observation.updated', handleObservationEvent);
        subscribe('com.akashichealthrecords.fhir.observation.deleted', handleObservationEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.observation.updated', handleObservationEvent);
            unsubscribe('com.akashichealthrecords.fhir.observation.deleted', handleObservationEvent);
        };
    }, [patientState, observation, observationId, isOpen, onUpdate, onDelete, subscribe, unsubscribe]);
};
