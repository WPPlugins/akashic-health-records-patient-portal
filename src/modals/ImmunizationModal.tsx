import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { Immunization } from 'fhir/r4';
import {
    useImmunizationServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirImmunization, FhirImmunizationDisplay } from '../components';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirImmunizationTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { OwnEntryQuestion } from '../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';

interface ImmunizationModalProps {
    isOpen: boolean;
    onClose: () => void;
    immunization?: Immunization;
    onSuccess?: (immunization: Immunization) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const ImmunizationModal: React.FC<ImmunizationModalProps> = ({
                                                                        isOpen,
                                                                        onClose,
                                                                        immunization,
                                                                        onSuccess,
                                                                        onError,
                                                                        title
                                                                    }) => {
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        transformToFhirImmunization,
        transformFromFhirImmunization,
        createImmunization,
        updateImmunization
    } = useImmunizationServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !immunization;
    const ownEntry = useOwnEntryAnswer(isOpen ? immunization?.id ?? 'new' : undefined, immunization, isNew, OWN_ENTRY_PRODUCERS.Immunization);
    // A RELATED PERSON IS A PATIENT VIEWER. This read
    // `userRole === USER_ROLES.PATIENT`, so a parent acting for a child was treated as
    // staff here while the matching page and FhirImmunization itself both counted them.
    // It now decides which of the two renders below the reader gets, so a narrow
    // predicate would put a proxy into the edit form rather than the record.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Immunization`;

    const methods = useForm({
        defaultValues: {
            status: '',
            statusReason: null,
            vaccineCode: null,
            encounter: null,
            occurrenceDateTime: '',
            recorded: '',
            primarySource: true,
            reportOrigin: null,
            location: null,
            manufacturer: null,
            lotNumber: '',
            expirationDate: '',
            site: null,
            route: null,
            doseQuantity: null,
            performer: [],
            note: [],
            reasonCode: [],
            isSubpotent: false,
            subpotentReason: [],
            programEligibility: [],
            fundingSource: null,
            reaction: [],
            protocolApplied: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((immunization: Immunization) => {
        reset(transformFromFhirImmunization(immunization));
    }, [transformFromFhirImmunization, reset]);

    useFhirImmunizationTargetedBroadcast({
        immunization,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (immunization) {
            init(immunization);
        }
    }, [immunization, init]);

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
            let result: Immunization;

            if (isNew) {
                result = await createImmunization(transformToFhirImmunization(data, patientState, encounterState), undefined, ownEntry.source);
                ownEntry.clear();
            } else {
                result = await updateImmunization({
                    id: immunization?.id,
                    ...transformToFhirImmunization(data, patientState, encounterState)
                }, ownEntry.source);
                ownEntry.clear();
            }

            const successMsg = `Immunization ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} immunization:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} immunization`);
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
                        {/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirImmunizationDisplay`
                            already renders this resource for the history viewer, the reference
                            preview and the patient snapshot, so a patient was the one audience shown
                            the edit form instead of the view written for reading it. The old shape
                            wrapped the form in `inert`, which is worse than it looks: the fields stay
                            in the accessibility tree, so a screen reader still reads them as inputs,
                            and a text range over the subtree returns an EMPTY STRING - a patient
                            could not select or copy their own record. */}
                        {isPatient && immunization ? (
                            <PrintableRegion>
                                <FhirImmunizationDisplay immunization={immunization}
                                                      isOpen={true}
                                                      onClose={() => undefined}/>
                            </PrintableRegion>
                        ) : (
                            <>
                                {ownEntry.asks && (
                                    <OwnEntryQuestion name="vaccine-source" value={ownEntry.source} onChange={ownEntry.setSource}
                                                      editing={ownEntry.editing} disabled={submitting}/>
                                )}
                                <FhirImmunization elevated={false}
                                                  disabled={submitting}
                                                  enableInlineActions={false}/>
                            </>
                        )}
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
