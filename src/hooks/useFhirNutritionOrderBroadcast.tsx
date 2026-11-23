import { useEffect } from 'react';
import { NutritionOrder } from 'fhir/r4';
import {
    useNutritionOrderServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

export const useFhirNutritionOrderBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { nutritionOrdersList, setNutritionOrdersList } = useNutritionOrderServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleNutritionOrderEvent = (cloudEvent: any) => {
            const nutritionOrder: NutritionOrder = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(nutritionOrder.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.nutritionorder.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setNutritionOrdersList(prev =>
                            prev.some(p => p.id === nutritionOrder.id)
                                ? prev.map(p => p.id === nutritionOrder.id ? nutritionOrder : p)
                                : [...prev, nutritionOrder]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.nutritionorder.updated':
                        setNutritionOrdersList(prev =>
                            isArchived(nutritionOrder)
                                ? prev.filter(p => p.id !== nutritionOrder.id)
                                : prev.map(p => p.id === nutritionOrder.id ? nutritionOrder : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.nutritionorder.deleted':
                        setNutritionOrdersList(prev => prev.filter(p => p.id !== nutritionOrder.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.nutritionorder.created', handleNutritionOrderEvent);
        subscribe('com.akashichealthrecords.fhir.nutritionorder.updated', handleNutritionOrderEvent);
        subscribe('com.akashichealthrecords.fhir.nutritionorder.deleted', handleNutritionOrderEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.nutritionorder.created', handleNutritionOrderEvent);
            unsubscribe('com.akashichealthrecords.fhir.nutritionorder.updated', handleNutritionOrderEvent);
            unsubscribe('com.akashichealthrecords.fhir.nutritionorder.deleted', handleNutritionOrderEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, nutritionOrdersList]);
};
