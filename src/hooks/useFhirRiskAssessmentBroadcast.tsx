import { useEffect } from 'react';
import { RiskAssessment } from 'fhir/r4';
import {
    useRiskAssessmentServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirRiskAssessmentBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { riskAssessmentsList, setRiskAssessmentsList } = useRiskAssessmentServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleRiskAssessmentEvent = (cloudEvent: any) => {
            const riskAssessment: RiskAssessment = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(riskAssessment.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.riskassessment.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setRiskAssessmentsList(prev =>
                            prev.some(p => p.id === riskAssessment.id)
                                ? prev.map(p => p.id === riskAssessment.id ? riskAssessment : p)
                                : [...prev, riskAssessment]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.riskassessment.updated':
                        setRiskAssessmentsList(prev =>
                            isArchived(riskAssessment)
                                ? prev.filter(p => p.id !== riskAssessment.id)
                                : prev.map(p => p.id === riskAssessment.id ? riskAssessment : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.riskassessment.deleted':
                        setRiskAssessmentsList(prev => prev.filter(p => p.id !== riskAssessment.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.riskassessment.created', handleRiskAssessmentEvent);
        subscribe('com.akashichealthrecords.fhir.riskassessment.updated', handleRiskAssessmentEvent);
        subscribe('com.akashichealthrecords.fhir.riskassessment.deleted', handleRiskAssessmentEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.riskassessment.created', handleRiskAssessmentEvent);
            unsubscribe('com.akashichealthrecords.fhir.riskassessment.updated', handleRiskAssessmentEvent);
            unsubscribe('com.akashichealthrecords.fhir.riskassessment.deleted', handleRiskAssessmentEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, riskAssessmentsList]);
};
