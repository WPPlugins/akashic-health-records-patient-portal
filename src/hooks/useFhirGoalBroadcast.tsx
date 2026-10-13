import { useEffect } from 'react';
import { Goal } from 'fhir/r4';
import {
    useGoalServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';

export const useFhirGoalBroadcast = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { goalsList, publishGoal } = useGoalServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleGoalEvent = (cloudEvent: any) => {
            const goal: Goal = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(goal.subject);

            // Through the service's floor, as its search and save answers are: an older event never replaces a newer row.
            if (patientState.id === patientId) {
                if (eventType === 'com.akashichealthrecords.fhir.goal.created') publishGoal(goal, 'created');
                else if (eventType === 'com.akashichealthrecords.fhir.goal.updated') publishGoal(goal, 'updated');
                else if (eventType === 'com.akashichealthrecords.fhir.goal.deleted') publishGoal(goal, 'deleted');
            }
        };

        subscribe('com.akashichealthrecords.fhir.goal.created', handleGoalEvent);
        subscribe('com.akashichealthrecords.fhir.goal.updated', handleGoalEvent);
        subscribe('com.akashichealthrecords.fhir.goal.deleted', handleGoalEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.goal.created', handleGoalEvent);
            unsubscribe('com.akashichealthrecords.fhir.goal.updated', handleGoalEvent);
            unsubscribe('com.akashichealthrecords.fhir.goal.deleted', handleGoalEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, goalsList, publishGoal]);
};
