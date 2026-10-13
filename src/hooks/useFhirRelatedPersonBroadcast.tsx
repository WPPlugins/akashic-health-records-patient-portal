import { useEffect } from 'react';
import { RelatedPerson } from 'fhir/r4';
import {
    useRelatedPersonServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';

export const useFhirRelatedPersonBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { setRelatedPersonsList } = useRelatedPersonServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleRelatedPersonEvent = (cloudEvent: any) => {
            const relatedPerson: RelatedPerson = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(relatedPerson.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.relatedperson.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setRelatedPersonsList(prev =>
                            prev.some(p => p.id === relatedPerson.id)
                                ? prev.map(p => p.id === relatedPerson.id ? relatedPerson : p)
                                : [...prev, relatedPerson]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.relatedperson.updated':
                        setRelatedPersonsList(prev => prev.map(p => p.id === relatedPerson.id ? relatedPerson : p));
                        break;
                    case 'com.akashichealthrecords.fhir.relatedperson.deleted':
                        setRelatedPersonsList(prev => prev.filter(p => p.id !== relatedPerson.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.relatedperson.created', handleRelatedPersonEvent);
        subscribe('com.akashichealthrecords.fhir.relatedperson.updated', handleRelatedPersonEvent);
        subscribe('com.akashichealthrecords.fhir.relatedperson.deleted', handleRelatedPersonEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.relatedperson.created', handleRelatedPersonEvent);
            unsubscribe('com.akashichealthrecords.fhir.relatedperson.updated', handleRelatedPersonEvent);
            unsubscribe('com.akashichealthrecords.fhir.relatedperson.deleted', handleRelatedPersonEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, setRelatedPersonsList]);
};
