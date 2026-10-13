import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { MedicationRequest } from 'fhir/r4';
import {
    useMedicationRequestServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirMedicationRequest, FhirMedicationRequestDisplay } from '../components';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirMedicationRequestTargetedBroadcast, useActiveEncounterReference } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface MedicationRequestModalProps {
    isOpen: boolean;
    onClose: () => void;
    medicationRequest?: MedicationRequest;
    onSuccess?: (medicationRequest: MedicationRequest) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const MedicationRequestModal: React.FC<MedicationRequestModalProps> = ({
                                                                                  isOpen,
                                                                                  onClose,
                                                                                  medicationRequest,
                                                                                  onSuccess,
                                                                                  onError,
                                                                                  title
                                                                              }) => {
    const { currentUser, userRole, USER_ROLES } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const activeEncounter = useActiveEncounterReference();
    const {
        transformToFhirMedicationRequest,
        transformFromFhirMedicationRequest,
        createMedicationRequest,
        updateMedicationRequest
    } = useMedicationRequestServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !medicationRequest;
    // A RELATED PERSON IS A PATIENT VIEWER. This read
    // `userRole === USER_ROLES.PATIENT`, so a parent acting for a child was treated as
    // staff here while the matching page and FhirMedicationRequest itself both counted them.
    // It now decides which of the two renders below the reader gets, so a narrow
    // predicate would put a proxy into the edit form rather than the record.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Medication Request`;

    const methods = useForm({
        defaultValues: {
            encounter: activeEncounter,
            status: '',
            intent: '',
            priority: '',
            doNotPerform: false,
            reported: false,
            medicationCodeableConcept: null,
            reasonCode: [],
            note: [],
            dosageInstruction: [],
            dispenseRequest: null,
            substitution: null,
            requester: [{}]
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((medicationRequest: MedicationRequest) => {
        reset(transformFromFhirMedicationRequest(medicationRequest));
    }, [transformFromFhirMedicationRequest, reset]);

    useFhirMedicationRequestTargetedBroadcast({
        medicationRequest,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (medicationRequest) {
            init(medicationRequest);
        }
    }, [medicationRequest, init]);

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
            let result: MedicationRequest;

            if (isNew) {
                result = await createMedicationRequest(transformToFhirMedicationRequest(data, patientState, encounterState, currentUser?.fhir));
            } else {
                result = await updateMedicationRequest({
                    id: medicationRequest?.id,
                    ...transformToFhirMedicationRequest(data)
                });
            }

            const successMsg = `Medication request ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} medication request:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} medication request`);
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
                        {/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirMedicationRequestDisplay`
                            already renders this resource for the history viewer, the reference
                            preview and the patient snapshot, so a patient was the one audience shown
                            the edit form instead of the view written for reading it. The old shape
                            wrapped the form in `inert`, which is worse than it looks: the fields stay
                            in the accessibility tree, so a screen reader still reads them as inputs,
                            and a text range over the subtree returns an EMPTY STRING - a patient
                            could not select or copy their own record. */}
                        {isPatient && medicationRequest ? (
                            <PrintableRegion>
                                <FhirMedicationRequestDisplay medicationRequest={medicationRequest}
                                                           isOpen={true}
                                                           onClose={() => undefined}/>
                            </PrintableRegion>
                        ) : (
                            <FhirMedicationRequest elevated={false}
                                                   disabled={submitting}
                                                   enableInlineActions={false}/>
                        )}
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
