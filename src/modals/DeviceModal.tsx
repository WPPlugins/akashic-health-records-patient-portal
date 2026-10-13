import React, { useState, useEffect, useCallback } from 'react';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '../components/ui/dialog';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { useForm, FormProvider } from 'react-hook-form';
import { Device } from 'fhir/r4';
import {
    useDeviceServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirDevice } from '../components';
import { useFhirDeviceTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';

interface DeviceModalProps {
    isOpen: boolean;
    onClose: () => void;
    device?: Device;
    onSuccess?: (device: Device) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const DeviceModal: React.FC<DeviceModalProps> = ({
                                                            isOpen,
                                                            onClose,
                                                            device,
                                                            onSuccess,
                                                            onError,
                                                            title
                                                        }) => {
    const { patientState } = usePatientServiceContext();
    const {
        transformToFhirDevice,
        transformFromFhirDevice,
        createDevice,
        updateDevice
    } = useDeviceServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !device;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Device`;

    const methods = useForm({
        defaultValues: {
            status: '',
            type: null,
            deviceName: [],
            manufacturer: '',
            modelNumber: '',
            serialNumber: '',
            lotNumber: '',
            expirationDate: '',
            udiCarrier: [],
            note: [],
            identifier: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((device: Device) => {
        reset(transformFromFhirDevice(device));
    }, [transformFromFhirDevice, reset]);

    useFhirDeviceTargetedBroadcast({
        device,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (device) {
            init(device);
        }
    }, [device, init]);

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
            let result: Device;

            if (isNew) {
                result = await createDevice(transformToFhirDevice(data, patientState));
            } else {
                result = await updateDevice({
                    id: device?.id,
                    ...transformToFhirDevice(data, patientState)
                });
            }

            const successMsg = `Device ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} device:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} device`);
            setError(errorMsg);
            onError?.(errorMsg);
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
            <DialogContent className="sm:max-w-[900px]">
                <DialogHeader>
                    <DialogTitle>{modalTitle}</DialogTitle>
                </DialogHeader>

                <FormProvider {...methods}>
                    <form>
                        {success && (
                            <DismissibleAlert status="success"
                                              onDismiss={() => setSuccess(undefined)}
                                              className="mb-4">
                                {success}
                            </DismissibleAlert>
                        )}

                        {error && (
                            <DismissibleAlert status="error"
                                              onDismiss={() => setError(undefined)}
                                              className="mb-4">
                                {error}
                            </DismissibleAlert>
                        )}

                        <div className="pb-4">
                            <FhirDevice elevated={false}
                                        disabled={submitting}
                                        enableInlineActions={false}/>
                        </div>
                    </form>
                </FormProvider>

                <DialogFooter>
                    <button type="button"
                            className="btn btn-green"
                            disabled={submitting}
                            onClick={handleSubmit(onSubmit)}>
                        {submitting ? 'Saving…' : isNew ? 'Create' : 'Update'}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
