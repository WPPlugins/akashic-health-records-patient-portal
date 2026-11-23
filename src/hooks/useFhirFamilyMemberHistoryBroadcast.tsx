import { useEffect } from 'react';
import { FamilyMemberHistory } from 'fhir/r4';
import {
    useFamilyMemberHistoryServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';

interface UseFamilyMemberHistoryBroadcastOptions {
    ignore?: boolean;
}

export const useFhirFamilyMemberHistoryBroadcast = (options?: UseFamilyMemberHistoryBroadcastOptions) => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { setFamilyMemberHistoriesList } = useFamilyMemberHistoryServiceContext();
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState || options?.ignore) {
            return;
        }

        const handleFamilyMemberHistoryEvent = (cloudEvent: any) => {
            const familyMemberHistory: FamilyMemberHistory = cloudEvent.data;
            const eventType = cloudEvent.type;
            const patientId = extractReferenceId(familyMemberHistory.patient);

            if (patientState.id === patientId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.familymemberhistory.created':
                        // The list has two writers: this broadcast, and the service's own refetch after a write
                        // (several of which POLL until the new id appears). Refetch first and the list already holds
                        // the record, so an unconditional append put a SECOND copy of it on screen - observed on a
                        // patient's questionnaire answers, where one submission rendered as two completed forms.
                        // Keeping the broadcast's copy rather than skipping: its body is at least as fresh.
                        setFamilyMemberHistoriesList(prev =>
                            prev.some(p => p.id === familyMemberHistory.id)
                                ? prev.map(p => p.id === familyMemberHistory.id ? familyMemberHistory : p)
                                : [...prev, familyMemberHistory]
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.familymemberhistory.updated':
                        setFamilyMemberHistoriesList(prev =>
                            isArchived(familyMemberHistory)
                                ? prev.filter(p => p.id !== familyMemberHistory.id)
                                : prev.map(p => p.id === familyMemberHistory.id ? familyMemberHistory : p)
                        );
                        break;
                    case 'com.akashichealthrecords.fhir.familymemberhistory.deleted':
                        setFamilyMemberHistoriesList(prev => prev.filter(p => p.id !== familyMemberHistory.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.familymemberhistory.created', handleFamilyMemberHistoryEvent);
        subscribe('com.akashichealthrecords.fhir.familymemberhistory.updated', handleFamilyMemberHistoryEvent);
        subscribe('com.akashichealthrecords.fhir.familymemberhistory.deleted', handleFamilyMemberHistoryEvent);

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.familymemberhistory.created', handleFamilyMemberHistoryEvent);
            unsubscribe('com.akashichealthrecords.fhir.familymemberhistory.updated', handleFamilyMemberHistoryEvent);
            unsubscribe('com.akashichealthrecords.fhir.familymemberhistory.deleted', handleFamilyMemberHistoryEvent);
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId]);
};
