import React, { useState, useEffect, useCallback } from 'react';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../components/ui/flex';
import { Spacer } from '../components/ui/spacer';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { DeviceRequest } from 'fhir/r4';
import {
    useDeviceRequestServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirDeviceRequest, FhirDeviceRequestDisplay } from '../components';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirDeviceRequestTargetedBroadcast, useActiveEncounterReference } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface DeviceRequestModalProps {
    isOpen: boolean;
    onClose: () => void;
    deviceRequest?: DeviceRequest;
    onSuccess?: (deviceRequest: DeviceRequest) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const DeviceRequestModal: React.FC<DeviceRequestModalProps> = ({
                                                                          isOpen,
                                                                          onClose,
                                                                          deviceRequest,
                                                                          onSuccess,
                                                                          onError,
                                                                          title
                                                                      }) => {
    const { currentUser, userRole, USER_ROLES } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const activeEncounter = useActiveEncounterReference();
    const {
        transformToFhirDeviceRequest,
        transformFromFhirDeviceRequest,
        createDeviceRequest,
        updateDeviceRequest
    } = useDeviceRequestServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !deviceRequest;
    // A RELATED PERSON IS A PATIENT VIEWER. This read
    // `userRole === USER_ROLES.PATIENT`, so a parent acting for a child was treated as
    // staff here while the matching page and FhirDeviceRequest itself both counted them.
    // It now decides which of the two renders below the reader gets, so a narrow
    // predicate would put a proxy into the edit form rather than the record.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Device Request`;
    const spacerMargin = '16px';

    const methods = useForm({
        defaultValues: {
            encounter: activeEncounter,
            status: '',
            intent: '',
            priority: '',
            codeCodeableConcept: null,
            occurrenceType: '',
            occurrenceDateTime: '',
            occurrenceTiming: null,
            reasonCode: [],
            reasonReference: [],
            supportingInfo: [],
            performerType: null,
            performer: null,
            note: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((deviceRequest: DeviceRequest) => {
        reset(transformFromFhirDeviceRequest(deviceRequest));
    }, [transformFromFhirDeviceRequest, reset]);

    useFhirDeviceRequestTargetedBroadcast({
        deviceRequest,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (deviceRequest) {
            init(deviceRequest);
        }
    }, [deviceRequest, init]);

    const onSubmit = async (data: any) => {
        if (isPatient) return;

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
            let result: DeviceRequest;

            if (isNew) {
                result = await createDeviceRequest(transformToFhirDeviceRequest(data, patientState, encounterState, currentUser?.fhir));
            } else {
                result = await updateDeviceRequest({
                    id: deviceRequest?.id,
                    ...transformToFhirDeviceRequest(data)
                });
            }

            const successMsg = `Device request ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} device request:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} device request`);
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
                        {/* A READER GETS PRINT WHERE A WRITER GETS SAVE. This was a disabled
                            Create/Update button, which tells a patient what they may not do - a denial
                            rendered as a dead control, the same failure the record itself had. Print
                            answers the question they actually have: how do I get this to somebody who
                            is not on Akashic. */}
                        {isPatient ? (
                            <PrintRecord/>
                        ) : (
                            <button
                                type="button"
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                onClick={handleSubmit(onSubmit, onInvalid)}
                                disabled={submitting}
                            >
                                {isNew ? 'Create' : 'Update'}
                            </button>
                        )}
                    </FlexItem>
                </Flex>
            ]}
        >
            <FormProvider {...methods}>
                <form>
                    {success && (
                        <>
                            <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                                {success}
                            </DismissibleAlert>
                            <Spacer margin={spacerMargin}/>
                        </>
                    )}

                    {error && (
                        <>
                            <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                                <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                            </DismissibleAlert>
                            <Spacer margin={spacerMargin}/>
                        </>
                    )}

                    <div style={{ paddingBottom: 16 }}>
                        {/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirDeviceRequestDisplay`
                            already renders this resource for the history viewer, the reference
                            preview and the patient snapshot, so a patient was the one audience shown
                            the edit form instead of the view written for reading it. The old shape
                            wrapped the form in `inert`, which is worse than it looks: the fields stay
                            in the accessibility tree, so a screen reader still reads them as inputs,
                            and a text range over the subtree returns an EMPTY STRING - a patient
                            could not select or copy their own record. */}
                        {isPatient && deviceRequest ? (
                            <PrintableRegion>
                                <FhirDeviceRequestDisplay deviceRequest={deviceRequest}
                                                       isOpen={true}
                                                       onClose={() => undefined}/>
                            </PrintableRegion>
                        ) : (
                            <FhirDeviceRequest elevated={false}
                                               disabled={submitting}
                                               enableInlineActions={false}/>
                        )}
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
