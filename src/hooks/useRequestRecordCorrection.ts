/** Sends a patient's request to correct a provider-authored record, as a message to its author. */
import { useCallback, useState } from 'react';
import type { Patient, Reference } from 'fhir/r4';
import { useCommunicationManager } from './useCommunicationManager';
import { useFhirPractitioners } from './useFhirPractitioners';
import { useAuthServiceContext, useCommunicationServiceContext, useFhirServiceContext } from '../services';
import { buildCorrectionRequestMessage } from '../utils/messaging/requestCorrection';
import { formatFhirHumanName } from '../utils/fhirHumanName';

export const CANNOT_IDENTIFY_RECIPIENT_MESSAGE =
    "We can't tell who recorded this, so a request can't be sent automatically. Message your care team from Messages instead.";

export const useRequestRecordCorrection = () => {
    const { openDirectThread } = useCommunicationManager();
    const {
        createCommunication, createCommunicationForThread, addCommunicationToState, messagingIdentity,
    } = useCommunicationServiceContext();
    const { extractReferenceId, createReferenceObject } = useFhirServiceContext();
    const { practitionersList } = useFhirPractitioners();
    const { currentUser } = useAuthServiceContext();
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const requestCorrection = useCallback(async (author: Reference | undefined, recordLabel: string, note: string) => {
        setError(undefined);
        if (!note.trim()) return { ok: false as const };
        const practitionerId = author ? (extractReferenceId(author) as string | undefined) : undefined;
        const withRoles = practitionerId
            ? practitionersList.find((item) => item.practitioner.id === practitionerId)
            : undefined;
        const activeRoles = (withRoles?.roles || []).filter((role) => role.active !== false);
        let organizationId: string | undefined;
        for (const role of activeRoles) {
            organizationId = extractReferenceId(role.organization) as string | undefined;
            if (organizationId) break;
        }
        const subjectPatientId = messagingIdentity?.id;

        if (!practitionerId || !organizationId || !subjectPatientId) {
            setError(CANNOT_IDENTIFY_RECIPIENT_MESSAGE);
            return { ok: false as const };
        }

        setSubmitting(true);
        try {
            const thread = await openDirectThread(subjectPatientId, practitionerId, 'practitioner', organizationId);
            if (!thread.threadId) {
                setError('Could not send the correction request. Try again.');
                return { ok: false as const };
            }
            const recipient = formatFhirHumanName(withRoles?.practitioner?.name);
            const recipientRef = createReferenceObject('Practitioner', practitionerId, recipient);
            const message = createCommunicationForThread(
                buildCorrectionRequestMessage(recordLabel, note), thread.threadId as string, currentUser?.fhir as Patient, [recipientRef],
            );
            addCommunicationToState(await createCommunication(message));
            return { ok: true as const, practitionerId, recipient: recipient || undefined };
        } catch (err: unknown) {
            console.error('Error requesting a correction:', err);
            setError('Could not send the correction request. Try again.');
            return { ok: false as const };
        } finally {
            setSubmitting(false);
        }
    }, [
        openDirectThread, createCommunication, createCommunicationForThread, addCommunicationToState,
        messagingIdentity, extractReferenceId, createReferenceObject, practitionersList, currentUser,
    ]);

    return { requestCorrection, submitting, error };
};
