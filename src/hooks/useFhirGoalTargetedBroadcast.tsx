import { useEffect } from 'react';
import { Goal } from 'fhir/r4';
import { useGoalServiceContext, usePatientServiceContext, useWebSocketServiceContext } from '../services';

interface UseGoalWebSocketOptions {
    goal?: Goal;
    goalId?: string;
    isOpen?: boolean;
    onUpdate: (goal: Goal) => void;
    onDelete: () => void;
}

export const useFhirGoalTargetedBroadcast = ({
                                                 goal,
                                                 goalId,
                                                 isOpen = true,
                                                 onUpdate,
                                                 onDelete
                                             }: UseGoalWebSocketOptions) => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { admitGoalEvent } = useGoalServiceContext();
    const { patientState } = usePatientServiceContext();

    useEffect(() => {
        if (!patientState || !goal || !isOpen) {
            return;
        }

        const handleGoalEvent = (cloudEvent: any) => {
            const goalPayload: Goal = cloudEvent.data;
            const eventType = cloudEvent.type;

            const targetId = goalId || goal.id;

            if (goalPayload.id === targetId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.goal.updated':
                        // An older or removed copy never replaces what the open detail shows.
                        if (admitGoalEvent(goalPayload, 'updated')) onUpdate(goalPayload);
                        break;
                    case 'com.akashichealthrecords.fhir.goal.deleted':
                        admitGoalEvent(goalPayload, 'deleted');
                        onDelete();
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.goal.updated', handleGoalEvent);
        subscribe('com.akashichealthrecords.fhir.goal.deleted', handleGoalEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.goal.updated', handleGoalEvent);
            unsubscribe('com.akashichealthrecords.fhir.goal.deleted', handleGoalEvent);
        };
    }, [patientState, goal, goalId, isOpen, onUpdate, onDelete, subscribe, unsubscribe, admitGoalEvent]);
};
