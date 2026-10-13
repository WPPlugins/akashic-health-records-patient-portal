import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { ClinicalImpression, Practitioner } from 'fhir/r4';
import {
    useAuthServiceContext,
    useClinicalImpressionServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirClinicalImpression, FhirClinicalImpressionDisplay } from '../components';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirClinicalImpressionTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface ClinicalImpressionModalProps {
    isOpen: boolean;
    onClose: () => void;
    clinicalImpression?: ClinicalImpression;
    onSuccess?: (clinicalImpression: ClinicalImpression) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const ClinicalImpressionModal: React.FC<ClinicalImpressionModalProps> = ({
                                                                                    isOpen,
                                                                                    onClose,
                                                                                    clinicalImpression,
                                                                                    onSuccess,
                                                                                    onError,
                                                                                    title
                                                                                }) => {
    const { currentUser, userRole, USER_ROLES } = useAuthServiceContext();

    // THIS MODAL HAD NO PATIENT GUARD AT ALL. The form component guards itself, so a patient
    // never got writable fields - but nothing switched off this modal's own Create/Update
    // button, which is a control offering what the server will refuse. A related person counts
    // as a patient viewer here, as they do everywhere else that gets this right.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        transformToFhirClinicalImpression,
        transformFromFhirClinicalImpression,
        createClinicalImpression,
        updateClinicalImpression
    } = useClinicalImpressionServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !clinicalImpression;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Clinical Impression`;

    const methods = useForm({
        defaultValues: {
            identifier: [],
            status: '',
            statusReason: null,
            code: null,
            description: '',
            encounter: null,
            effective: '',
            date: '',
            assessor: null,
            previous: null,
            problem: [],
            protocol: [],
            summary: '',
            finding: [],
            prognosisCodeableConcept: [],
            prognosisReference: [],
            supportingInfo: [],
            note: [],
            investigation: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((clinicalImpression: ClinicalImpression) => {
        reset(transformFromFhirClinicalImpression(clinicalImpression));
    }, [transformFromFhirClinicalImpression, reset]);

    useFhirClinicalImpressionTargetedBroadcast({
        clinicalImpression,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (clinicalImpression) {
            init(clinicalImpression);
        }
    }, [clinicalImpression, init]);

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
            let result: ClinicalImpression;

            if (isNew) {
                result = await createClinicalImpression(transformToFhirClinicalImpression(data, patientState, encounterState, currentUser?.fhir as Practitioner));
            } else {
                result = await updateClinicalImpression({
                    id: clinicalImpression?.id,
                    ...transformToFhirClinicalImpression(data, patientState, encounterState, currentUser?.fhir as Practitioner)
                });
            }

            const successMsg = `Clinical impression ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} clinical impression:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} clinical impression`);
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
                        {/* A READER GETS PRINT WHERE A WRITER GETS SAVE. A patient reading a record has no use
                            for a Create/Update button - live it lies, disabled it tells them what they may not
                            do, and neither answers the question they have: how do I get this to somebody who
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
{/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirClinicalImpressionDisplay` already
                            renders this resource for the history viewer, the reference preview and the patient
                            snapshot, so a patient was the one audience shown the edit form instead of the view
                            written for reading it. The old shape wrapped the form in `inert`, which is worse
                            than it looks: the fields stay in the accessibility tree, so a screen reader still
                            reads them as inputs, and a text range over the subtree returns an EMPTY STRING -
                            a patient could not select or copy their own record. */}
                        {isPatient && clinicalImpression ? (
                            <PrintableRegion>
                                <FhirClinicalImpressionDisplay clinicalImpression={clinicalImpression}
                                                            isOpen={true}
                                                            onClose={() => undefined}/>
                            </PrintableRegion>
                        ) : (
                            <FhirClinicalImpression elevated={false} disabled={submitting} />
                        )}
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
