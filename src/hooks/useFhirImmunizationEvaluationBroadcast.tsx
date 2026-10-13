import { useEffect } from 'react';
import { ImmunizationEvaluation } from 'fhir/r4';
import {
    useImmunizationEvaluationServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirImmunizationEvaluationBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { immunizationEvaluationsList, setImmunizationEvaluationsList } = useImmunizationEvaluationServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleImmunizationEvaluationEvent = (cloudEvent: any) => {
            const immunizationEvaluation: ImmunizationEvaluation = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(immunizationEvaluation.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.immunizationevaluation.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setImmunizationEvaluationsList(prev =>
                            prev.some(p => p.id === immunizationEvaluation.id)
                                ? prev.map(p => p.id === immunizationEvaluation.id ? immunizationEvaluation : p)
                                : [...prev, immunizationEvaluation]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.immunizationevaluation.updated':
                        setImmunizationEvaluationsList(prev =>
                            isArchived(immunizationEvaluation)
                                ? prev.filter(p => p.id !== immunizationEvaluation.id)
                                : prev.map(p => p.id === immunizationEvaluation.id ? immunizationEvaluation : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.immunizationevaluation.deleted':
                        setImmunizationEvaluationsList(prev => prev.filter(p => p.id !== immunizationEvaluation.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.immunizationevaluation.created', handleImmunizationEvaluationEvent);
        subscribe('com.akashichealthrecords.fhir.immunizationevaluation.updated', handleImmunizationEvaluationEvent);
        subscribe('com.akashichealthrecords.fhir.immunizationevaluation.deleted', handleImmunizationEvaluationEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.immunizationevaluation.created', handleImmunizationEvaluationEvent);
            unsubscribe('com.akashichealthrecords.fhir.immunizationevaluation.updated', handleImmunizationEvaluationEvent);
            unsubscribe('com.akashichealthrecords.fhir.immunizationevaluation.deleted', handleImmunizationEvaluationEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, immunizationEvaluationsList]);
};
