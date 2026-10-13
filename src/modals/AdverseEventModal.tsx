import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { AdverseEvent } from 'fhir/r4';
import {
    useAdverseEventServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirAdverseEvent } from '../components';
import { useFhirAdverseEventTargetedBroadcast, useActiveEncounterReference } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface AdverseEventModalProps {
    isOpen: boolean;
    onClose: () => void;
    adverseEvent?: AdverseEvent;
    onSuccess?: (adverseEvent: AdverseEvent) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const AdverseEventModal: React.FC<AdverseEventModalProps> = ({
                                                                        isOpen,
                                                                        onClose,
                                                                        adverseEvent,
                                                                        onSuccess,
                                                                        onError,
                                                                        title
                                                                    }) => {
    const { currentUser } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const activeEncounter = useActiveEncounterReference();
    const {
        transformToFhirAdverseEvent,
        transformFromFhirAdverseEvent,
        createAdverseEvent,
        updateAdverseEvent
    } = useAdverseEventServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !adverseEvent;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Adverse Event`;

    const methods = useForm({
        defaultValues: {
            identifier: [],
            actuality: '',
            category: [],
            event: null,
            subject: null,
            encounter: activeEncounter,
            date: '',
            detected: '',
            recordedDate: '',
            resultingCondition: [],
            location: null,
            seriousness: null,
            severity: null,
            outcome: null,
            recorder: null,
            contributor: [],
            suspectEntity: [],
            subjectMedicalHistory: [],
            referenceDocument: [],
            study: [],
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((adverseEvent: AdverseEvent) => {
        reset(transformFromFhirAdverseEvent(adverseEvent));
    }, [transformFromFhirAdverseEvent, reset]);

    useFhirAdverseEventTargetedBroadcast({
        adverseEvent,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (adverseEvent) {
            init(adverseEvent);
        }
    }, [adverseEvent, init]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            const errorMsg = 'Patient information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: AdverseEvent;

            if (isNew) {
                result = await createAdverseEvent(transformToFhirAdverseEvent(data, patientState, encounterState, currentUser?.fhir));
            } else {
                result = await updateAdverseEvent({
                    id: adverseEvent?.id,
                    ...transformToFhirAdverseEvent(data)
                });
            }

            const successMsg = `Adverse event ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} adverse event:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} adverse event`);
            setError(errorMsg);
            onError?.(errorMsg);
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <Modal
            title={modalTitle}
            onRequestClose={onClose}
            size="large"
            style={{ maxWidth: '900px' }}
            headerActions={[
                <Flex justify="end">
                    <FlexItem>
                        <button
                            type="button"
                            className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                            onClick={handleSubmit(onSubmit, onInvalid)}
                            disabled={submitting}
                        >
                            {isNew ? 'Create' : 'Update'}
                        </button>
                    </FlexItem>
                </Flex>
            ]}
        >
            <FormProvider {...methods}>
                <form>
                    {success && (
                        <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)} className="mb-4">
                            {success}
                        </DismissibleAlert>
                    )}

                    {error && (
                        <DismissibleAlert status="error" onDismiss={() => setError(undefined)} className="mb-4">
                            {error}
                        </DismissibleAlert>
                    )}

                    <div style={{ paddingBottom: 16 }}>
                        <FhirAdverseEvent elevated={false}
                                          disabled={submitting}
                                          enableInlineActions={false}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
