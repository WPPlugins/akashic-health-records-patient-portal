import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { DeviceUseStatement } from 'fhir/r4';
import {
    useDeviceUseStatementServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirDeviceUseStatement } from '../components';
import { useFhirDeviceUseStatementTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface DeviceUseStatementModalProps {
    isOpen: boolean;
    onClose: () => void;
    deviceUseStatement?: DeviceUseStatement;
    onSuccess?: (deviceUseStatement: DeviceUseStatement) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const DeviceUseStatementModal: React.FC<DeviceUseStatementModalProps> = ({
                                                                                    isOpen,
                                                                                    onClose,
                                                                                    deviceUseStatement,
                                                                                    onSuccess,
                                                                                    onError,
                                                                                    title
                                                                                }) => {
    const { currentUser } = useAuthServiceContext();
    const { patientState } = usePatientServiceContext();
    const {
        transformToFhirDeviceUseStatement,
        transformFromFhirDeviceUseStatement,
        createDeviceUseStatement,
        updateDeviceUseStatement
    } = useDeviceUseStatementServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !deviceUseStatement;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Device Use Statement`;

    const methods = useForm({
        defaultValues: {
            status: '',
            device: null,
            bodySite: null,
            timingType: 'dateTime',
            timingDateTime: '',
            timingTiming: null,
            reasonCode: [],
            reasonReference: [],
            note: [],
            derivedFrom: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((deviceUseStatement: DeviceUseStatement) => {
        reset(transformFromFhirDeviceUseStatement(deviceUseStatement));
    }, [transformFromFhirDeviceUseStatement, reset]);

    useFhirDeviceUseStatementTargetedBroadcast({
        deviceUseStatement,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (deviceUseStatement) {
            init(deviceUseStatement);
        }
    }, [deviceUseStatement, init]);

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
            let result: DeviceUseStatement;

            if (isNew) {
                result = await createDeviceUseStatement(transformToFhirDeviceUseStatement(data, patientState, currentUser?.fhir));
            } else {
                result = await updateDeviceUseStatement({
                    id: deviceUseStatement?.id,
                    ...transformToFhirDeviceUseStatement(data)
                });
            }

            const successMsg = `Device use statement ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} device use statement:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} device use statement`);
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
                        <FhirDeviceUseStatement elevated={false}
                                                disabled={submitting}
                                                enableInlineActions={false}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
