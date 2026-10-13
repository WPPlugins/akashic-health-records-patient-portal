import { useEffect } from 'react';
import { MedicationRequest } from 'fhir/r4';
import {
    useMedicationRequestServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirMedicationRequestBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { medicationRequestsList, setMedicationRequestsList } = useMedicationRequestServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleMedicationRequestEvent = (cloudEvent: any) => {
            const medicationRequest: MedicationRequest = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(medicationRequest.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.medicationrequest.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setMedicationRequestsList(prev =>
                            prev.some(p => p.id === medicationRequest.id)
                                ? prev.map(p => p.id === medicationRequest.id ? medicationRequest : p)
                                : [...prev, medicationRequest]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationrequest.updated':
                        setMedicationRequestsList(prev =>
                            isArchived(medicationRequest)
                                ? prev.filter(p => p.id !== medicationRequest.id)
                                : prev.map(p => p.id === medicationRequest.id ? medicationRequest : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationrequest.deleted':
                        setMedicationRequestsList(prev => prev.filter(p => p.id !== medicationRequest.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.medicationrequest.created', handleMedicationRequestEvent);
        subscribe('com.akashichealthrecords.fhir.medicationrequest.updated', handleMedicationRequestEvent);
        subscribe('com.akashichealthrecords.fhir.medicationrequest.deleted', handleMedicationRequestEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.medicationrequest.created', handleMedicationRequestEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationrequest.updated', handleMedicationRequestEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationrequest.deleted', handleMedicationRequestEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, medicationRequestsList]);
};
