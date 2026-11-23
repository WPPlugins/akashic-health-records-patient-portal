import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { NutritionOrder } from 'fhir/r4';
import {
    useNutritionOrderServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirNutritionOrder, FhirNutritionOrderDisplay } from '../components';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirNutritionOrderTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface NutritionOrderModalProps {
    isOpen: boolean;
    onClose: () => void;
    nutritionOrder?: NutritionOrder;
    onSuccess?: (nutritionOrder: NutritionOrder) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const NutritionOrderModal: React.FC<NutritionOrderModalProps> = ({
                                                                            isOpen,
                                                                            onClose,
                                                                            nutritionOrder,
                                                                            onSuccess,
                                                                            onError,
                                                                            title
                                                                        }) => {
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        transformToFhirNutritionOrder,
        transformFromFhirNutritionOrder,
        createNutritionOrder,
        updateNutritionOrder
    } = useNutritionOrderServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !nutritionOrder;
    // A RELATED PERSON IS A PATIENT VIEWER. This read
    // `userRole === USER_ROLES.PATIENT`, so a parent acting for a child was treated as
    // staff here while the matching page and FhirNutritionOrder itself both counted them.
    // It now decides which of the two renders below the reader gets, so a narrow
    // predicate would put a proxy into the edit form rather than the record.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Nutrition Order`;

    const methods = useForm({
        defaultValues: {
            identifier: [],
            instantiatesCanonical: [],
            instantiatesUri: [],
            status: '',
            intent: '',
            patient: null,
            encounter: null,
            dateTime: '',
            orderer: null,
            allergyIntolerance: [],
            foodPreferenceModifier: [],
            excludeFoodModifier: [],
            oralDiet: {
                type: [],
                schedule: null,
                nutrient: [],
                texture: [],
                fluidConsistencyType: [],
                instruction: ''
            },
            supplement: [],
            enteralFormula: {
                baseFormulaType: null,
                baseFormulaProductName: '',
                additiveType: null,
                additiveProductName: '',
                caloricDensity: null,
                routeOfAdministration: null,
                administration: [],
                maxVolumeToDeliver: null,
                administrationInstruction: ''
            },
            note: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((nutritionOrder: NutritionOrder) => {
        reset(transformFromFhirNutritionOrder(nutritionOrder));
    }, [transformFromFhirNutritionOrder, reset]);

    useFhirNutritionOrderTargetedBroadcast({
        nutritionOrder,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (nutritionOrder) {
            init(nutritionOrder);
        }
    }, [nutritionOrder, init]);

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
            let result: NutritionOrder;

            if (isNew) {
                result = await createNutritionOrder(transformToFhirNutritionOrder(data, patientState, encounterState));
            } else {
                result = await updateNutritionOrder({
                    id: nutritionOrder?.id,
                    ...transformToFhirNutritionOrder(data, patientState, encounterState)
                });
            }

            const successMsg = `Nutrition order ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} nutrition order:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} nutrition order`);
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
                        {/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirNutritionOrderDisplay`
                            already renders this resource for the history viewer, the reference
                            preview and the patient snapshot, so a patient was the one audience shown
                            the edit form instead of the view written for reading it. The old shape
                            wrapped the form in `inert`, which is worse than it looks: the fields stay
                            in the accessibility tree, so a screen reader still reads them as inputs,
                            and a text range over the subtree returns an EMPTY STRING - a patient
                            could not select or copy their own record. */}
                        {isPatient && nutritionOrder ? (
                            <PrintableRegion>
                                <FhirNutritionOrderDisplay nutritionOrder={nutritionOrder}
                                                        isOpen={true}
                                                        onClose={() => undefined}/>
                            </PrintableRegion>
                        ) : (
                            <FhirNutritionOrder elevated={false}
                                                disabled={submitting}
                                                enableInlineActions={false}/>
                        )}
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
