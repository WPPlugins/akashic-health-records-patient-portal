import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { HealthcareService, Organization, Attachment } from 'fhir/r4';
import {
    useHealthcareServiceServiceContext,
    useAuthServiceContext,
    useValueSetServiceContext
} from '../services';
import { FhirHealthcareService } from '../components';
import { useFhirHealthcareServiceTargetedBroadcast } from '../hooks';
import { preserveHealthcareServiceExtensions } from '../config/healthcareServiceExtensions';
import { applyServiceDefaultDuration, visitLengthMinutesOf, visitLengthValuesOf } from '../config/appointmentDuration';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { defaultHoursRows } from '../utils/defaultHoursRows';

interface HealthcareServiceModalProps {
    isOpen: boolean;
    onClose: () => void;
    healthcareService?: HealthcareService;
    onSuccess?: (healthcareService: HealthcareService) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const HealthcareServiceModal: React.FC<HealthcareServiceModalProps> = ({
                                                                                  isOpen,
                                                                                  onClose,
                                                                                  healthcareService,
                                                                                  onSuccess,
                                                                                  onError,
                                                                                  title
                                                                              }) => {
    const { wpOrganization } = useAuthServiceContext();
    const { daysOfWeek } = useValueSetServiceContext();
    const {
        transformToFhirHealthcareService,
        transformFromFhirHealthcareService,
        createHealthcareService,
        updateHealthcareService
    } = useHealthcareServiceServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [photo, setPhoto] = useState<Attachment | undefined>();

    const isNew = !healthcareService;
    const modalTitle = title || (isNew ? 'Add a service' : 'Edit service');

    const methods = useForm({
        defaultValues: {
            active: true,
            name: '',
            comment: '',
            extraDetails: '',
            category: [],
            type: [],
            specialty: [],
            location: [],
            coverageArea: [],
            serviceProvisionCode: [],
            eligibility: [],
            program: [],
            characteristic: [],
            communication: [],
            referralMethod: [],
            appointmentRequired: false,
            availabilityExceptions: '',
            availableTime: defaultHoursRows(daysOfWeek),
            notAvailable: [],
            telecom: [],
            endpoint: [],
            photo: null,
            identifier: [],
            ...visitLengthValuesOf(undefined),
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((healthcareService: HealthcareService) => {
        const { photo: healthcareServicePhoto, formData } = transformFromFhirHealthcareService(healthcareService);
        reset({ ...formData, ...visitLengthValuesOf(healthcareService) });
        setPhoto(healthcareServicePhoto);
    }, [transformFromFhirHealthcareService, reset]);

    useFhirHealthcareServiceTargetedBroadcast({
        healthcareService,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (healthcareService) {
            init(healthcareService);
        }
    }, [healthcareService, init]);

    const handlePhotoChange = (newPhoto: Attachment | undefined) => {
        setPhoto(newPhoto);
    };

    const onSubmit = async (data: any) => {
        if (!wpOrganization.current) {
            const errorMsg = 'We could not find your practice. Try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: HealthcareService;

            if (isNew) {
                result = await createHealthcareService(applyServiceDefaultDuration(
                    transformToFhirHealthcareService(data, photo, wpOrganization.current as Organization),
                    visitLengthMinutesOf(data),
                ));
            } else {
                // The transform emits no `extension`; carry the existing service's extensions
                // (duration, self-bookable, price) through so this edit doesn't wipe them.
                result = await updateHealthcareService(applyServiceDefaultDuration(
                    preserveHealthcareServiceExtensions(
                        {
                            id: healthcareService?.id,
                            ...transformToFhirHealthcareService(data, photo)
                        },
                        healthcareService
                    ),
                    visitLengthMinutesOf(data),
                ));
            }

            const successMsg = isNew ? 'Service added.' : 'Service saved.';
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} healthcare service:`, err);
            const errorMsg = describeWriteFailure(err, `We could not ${isNew ? 'add' : 'save'} this service`);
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
                        <FhirHealthcareService photo={photo}
                                               onPhotoChange={handlePhotoChange}
                                               elevated={false}
                                               disabled={submitting}
                                               enableInlineActions={false}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
