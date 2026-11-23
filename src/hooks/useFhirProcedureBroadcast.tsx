import { useEffect } from 'react';
import { Procedure } from 'fhir/r4';
import {
    useProcedureServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirProcedureBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { proceduresList, setProceduresList } = useProcedureServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleProcedureEvent = (cloudEvent: any) => {
            const procedure: Procedure = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(procedure.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.procedure.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setProceduresList(prev =>
                            prev.some(p => p.id === procedure.id)
                                ? prev.map(p => p.id === procedure.id ? procedure : p)
                                : [...prev, procedure]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.procedure.updated':
                        setProceduresList(prev =>
                            isArchived(procedure)
                                ? prev.filter(p => p.id !== procedure.id)
                                : prev.map(p => p.id === procedure.id ? procedure : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.procedure.deleted':
                        setProceduresList(prev => prev.filter(p => p.id !== procedure.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.procedure.created', handleProcedureEvent);
        subscribe('com.akashichealthrecords.fhir.procedure.updated', handleProcedureEvent);
        subscribe('com.akashichealthrecords.fhir.procedure.deleted', handleProcedureEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.procedure.created', handleProcedureEvent);
            unsubscribe('com.akashichealthrecords.fhir.procedure.updated', handleProcedureEvent);
            unsubscribe('com.akashichealthrecords.fhir.procedure.deleted', handleProcedureEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, proceduresList]);
};
