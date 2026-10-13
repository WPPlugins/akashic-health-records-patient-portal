import { useEffect } from 'react';
import { Immunization } from 'fhir/r4';
import {
    useImmunizationServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirImmunizationBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { immunizationsList, setImmunizationsList } = useImmunizationServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleImmunizationEvent = (cloudEvent: any) => {
            const immunization: Immunization = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(immunization.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.immunization.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setImmunizationsList(prev =>
                            prev.some(p => p.id === immunization.id)
                                ? prev.map(p => p.id === immunization.id ? immunization : p)
                                : [...prev, immunization]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.immunization.updated':
                        setImmunizationsList(prev =>
                            isArchived(immunization)
                                ? prev.filter(p => p.id !== immunization.id)
                                : prev.map(p => p.id === immunization.id ? immunization : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.immunization.deleted':
                        setImmunizationsList(prev => prev.filter(p => p.id !== immunization.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.immunization.created', handleImmunizationEvent);
        subscribe('com.akashichealthrecords.fhir.immunization.updated', handleImmunizationEvent);
        subscribe('com.akashichealthrecords.fhir.immunization.deleted', handleImmunizationEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.immunization.created', handleImmunizationEvent);
            unsubscribe('com.akashichealthrecords.fhir.immunization.updated', handleImmunizationEvent);
            unsubscribe('com.akashichealthrecords.fhir.immunization.deleted', handleImmunizationEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, immunizationsList]);
};
