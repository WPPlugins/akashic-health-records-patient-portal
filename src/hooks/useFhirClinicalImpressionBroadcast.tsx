import { useEffect } from 'react';
import { ClinicalImpression } from 'fhir/r4';
import {
    useClinicalImpressionServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirClinicalImpressionBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { clinicalImpressionsList, setClinicalImpressionsList } = useClinicalImpressionServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleClinicalImpressionEvent = (cloudEvent: any) => {
            const clinicalImpression: ClinicalImpression = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(clinicalImpression.subject);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.clinicalimpression.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setClinicalImpressionsList(prev =>
                            prev.some(p => p.id === clinicalImpression.id)
                                ? prev.map(p => p.id === clinicalImpression.id ? clinicalImpression : p)
                                : [...prev, clinicalImpression]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.clinicalimpression.updated':
                        setClinicalImpressionsList(prev =>
                            isArchived(clinicalImpression)
                                ? prev.filter(p => p.id !== clinicalImpression.id)
                                : prev.map(p => p.id === clinicalImpression.id ? clinicalImpression : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.clinicalimpression.deleted':
                        setClinicalImpressionsList(prev => prev.filter(p => p.id !== clinicalImpression.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.clinicalimpression.created', handleClinicalImpressionEvent);
        subscribe('com.akashichealthrecords.fhir.clinicalimpression.updated', handleClinicalImpressionEvent);
        subscribe('com.akashichealthrecords.fhir.clinicalimpression.deleted', handleClinicalImpressionEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.clinicalimpression.created', handleClinicalImpressionEvent);
            unsubscribe('com.akashichealthrecords.fhir.clinicalimpression.updated', handleClinicalImpressionEvent);
            unsubscribe('com.akashichealthrecords.fhir.clinicalimpression.deleted', handleClinicalImpressionEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, clinicalImpressionsList]);
};
