import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider, useWatch } from 'react-hook-form';
import { MedicationRequest } from 'fhir/r4';
import {
    useMedicationRequestServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirMedicationRequest, FhirMedicationRequestDisplay } from '../components';
import { PrescriptionAllergySummary, PrescriptionAllergyWarning, prescriptionRxCui, usePrescriptionAllergyPreview } from '../components/PrescriptionAllergy/PrescriptionAllergyPanel';
import { PrintableRegion, PrintRecord } from '../components/ui/print-record';
import { useFhirMedicationRequestTargetedBroadcast, useActiveEncounterReference } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { medicationRequestEdit } from '../utils/medicationRequestEdit';
import { OwnEntryQuestion } from '../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';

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
    const patientId = /^Patient\/([^/]+)$/.exec(medicationRequest?.subject?.reference ?? '')?.[1] ?? patientState?.id;
    const activeEncounter = useActiveEncounterReference();
    const {
        transformToFhirMedicationRequest,
        transformFromFhirMedicationRequest,
        createMedicationRequest,
        updateMedicationRequest,
        checkPrescriptionAllergies,
    } = useMedicationRequestServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [storedRequest, setStoredRequest] = useState(medicationRequest);

    const isNew = !medicationRequest;
    const ownEntry = useOwnEntryAnswer(isOpen ? medicationRequest?.id ?? 'new' : undefined, storedRequest, isNew, OWN_ENTRY_PRODUCERS.MedicationRequest);
    // A RELATED PERSON IS A PATIENT VIEWER. This read
    // `userRole === USER_ROLES.PATIENT`, so a parent acting for a child was treated as
    // staff here while the matching page and FhirMedicationRequest itself both counted them.
    // It now decides which of the two renders below the reader gets, so a narrow
    // predicate would put a proxy into the edit form rather than the record.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const modalTitle = title || `${isNew ? 'New prescription' : 'Edit prescription'}`;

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

    const { handleSubmit, reset, formState: { dirtyFields } } = methods;
    const medicine = useWatch({ control: methods.control, name: 'medicationCodeableConcept' });
    const allergyPreview = usePrescriptionAllergyPreview(isOpen && !isPatient ? patientId : undefined,
        prescriptionRxCui(medicine), checkPrescriptionAllergies);

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((medicationRequest: MedicationRequest) => {
        setStoredRequest(medicationRequest);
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
        } else {
            setStoredRequest(undefined);
        }
    }, [medicationRequest, init]);

    const onSubmit = async (data: any) => {
        if (isPatient) return;

        if (!patientState || patientState.id !== patientId) {
            const errorMsg = 'We could not find this patient. Close this and open the patient again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        if (!allergyPreview.confirmSave(prescriptionRxCui(data.medicationCodeableConcept))) return;
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: MedicationRequest;

            if (isNew) {
                const recorder = currentUser?.fhir?.resourceType === 'Practitioner' ? currentUser.fhir : undefined;
                result = await createMedicationRequest(transformToFhirMedicationRequest(data, patientState, encounterState, recorder), undefined, ownEntry.source);
                ownEntry.clear();
            } else {
                if (!storedRequest) return;
                result = await updateMedicationRequest(medicationRequestEdit(
                    storedRequest, transformToFhirMedicationRequest(data), dirtyFields,
                ), ownEntry.source);
                setStoredRequest(current => current === storedRequest ? result : current);
                ownEntry.clear();
            }

            const successMsg = `Prescription ${isNew ? 'added' : 'saved'}.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} medication request:`, err);
            const errorMsg = describeWriteFailure(err, 'We could not save this record');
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
                            <>
                                <PrescriptionAllergySummary patientId={patientId} />
                                <PrescriptionAllergyWarning preview={allergyPreview} />
                                {ownEntry.asks && (
                                    <OwnEntryQuestion name="prescription-source" value={ownEntry.source} onChange={ownEntry.setSource}
                                                      editing={ownEntry.editing} disabled={submitting}/>
                                )}
                                <FhirMedicationRequest elevated={false}
                                                       prefillRequester={isNew && !isPatient && ownEntry.source !== 'from-elsewhere'}
                                                       originalRequest={storedRequest}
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
