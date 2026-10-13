import { useEffect } from 'react';
import { MedicationDispense } from 'fhir/r4';
import {
    useMedicationDispenseServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirMedicationDispenseBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { medicationDispensesList, setMedicationDispensesList } = useMedicationDispenseServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleMedicationDispenseEvent = (cloudEvent: any) => {
            const medicationDispense: MedicationDispense = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(medicationDispense.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.medicationdispense.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setMedicationDispensesList(prev =>
                            prev.some(p => p.id === medicationDispense.id)
                                ? prev.map(p => p.id === medicationDispense.id ? medicationDispense : p)
                                : [...prev, medicationDispense]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationdispense.updated':
                        setMedicationDispensesList(prev =>
                            isArchived(medicationDispense)
                                ? prev.filter(p => p.id !== medicationDispense.id)
                                : prev.map(p => p.id === medicationDispense.id ? medicationDispense : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationdispense.deleted':
                        setMedicationDispensesList(prev => prev.filter(p => p.id !== medicationDispense.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.medicationdispense.created', handleMedicationDispenseEvent);
        subscribe('com.akashichealthrecords.fhir.medicationdispense.updated', handleMedicationDispenseEvent);
        subscribe('com.akashichealthrecords.fhir.medicationdispense.deleted', handleMedicationDispenseEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.medicationdispense.created', handleMedicationDispenseEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationdispense.updated', handleMedicationDispenseEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationdispense.deleted', handleMedicationDispenseEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, medicationDispensesList]);
};
