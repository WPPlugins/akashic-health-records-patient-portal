import { useEffect } from 'react';
import { MedicationAdministration } from 'fhir/r4';
import {
    useMedicationAdministrationServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirMedicationAdministrationBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { medicationAdministrationsList, setMedicationAdministrationsList } = useMedicationAdministrationServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleMedicationAdministrationEvent = (cloudEvent: any) => {
            const medicationAdministration: MedicationAdministration = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(medicationAdministration.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.medicationadministration.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setMedicationAdministrationsList(prev =>
                            prev.some(p => p.id === medicationAdministration.id)
                                ? prev.map(p => p.id === medicationAdministration.id ? medicationAdministration : p)
                                : [...prev, medicationAdministration]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationadministration.updated':
                        setMedicationAdministrationsList(prev =>
                            isArchived(medicationAdministration)
                                ? prev.filter(p => p.id !== medicationAdministration.id)
                                : prev.map(p => p.id === medicationAdministration.id ? medicationAdministration : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.medicationadministration.deleted':
                        setMedicationAdministrationsList(prev => prev.filter(p => p.id !== medicationAdministration.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.medicationadministration.created', handleMedicationAdministrationEvent);
        subscribe('com.akashichealthrecords.fhir.medicationadministration.updated', handleMedicationAdministrationEvent);
        subscribe('com.akashichealthrecords.fhir.medicationadministration.deleted', handleMedicationAdministrationEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.medicationadministration.created', handleMedicationAdministrationEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationadministration.updated', handleMedicationAdministrationEvent);
            unsubscribe('com.akashichealthrecords.fhir.medicationadministration.deleted', handleMedicationAdministrationEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, medicationAdministrationsList]);
};
