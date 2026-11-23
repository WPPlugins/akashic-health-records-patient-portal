import { isSaveRetired, outcomeUnknown, useSaveScope } from '../utils/saveOperation';
import { OwnEntryQuestion } from '../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';
import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { MedicationStatement } from 'fhir/r4';
import {
    useMedicationStatementServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirMedicationStatement } from '../components';
import { useFhirMedicationStatementTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';

interface MedicationStatementModalProps {
    isOpen: boolean;
    onClose: () => void;
    medicationStatement?: MedicationStatement;
    onSuccess?: (medicationStatement: MedicationStatement) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const MedicationStatementModal: React.FC<MedicationStatementModalProps> = ({
                                                                                      isOpen,
                                                                                      onClose,
                                                                                      medicationStatement,
                                                                                      onSuccess,
                                                                                      onError,
                                                                                      title
                                                                                  }) => {
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        transformToFhirMedicationStatement,
        transformFromFhirMedicationStatement,
        createMedicationStatement,
        updateMedicationStatement
    } = useMedicationStatementServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [saveResult, setSaveResult] = useState<'saved' | 'unconfirmed'>();
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !medicationStatement;
    const editorOwner = isOpen ? `${patientState?.id}:${medicationStatement?.id ?? 'new'}` : undefined;
    const ownEntry = useOwnEntryAnswer(editorOwner ? `${editorOwner}:${medicationStatement?.meta?.versionId ?? ''}` : undefined,
        medicationStatement, isNew, OWN_ENTRY_PRODUCERS.MedicationStatement);
    const saveScope = useSaveScope(editorOwner, () => {
        setSubmitting(false);
        setSaveResult(undefined);
        setSuccess(undefined);
        setError(undefined);
    });
    const modalTitle = title || `${isNew ? 'Record a medicine taken' : 'Edit medicine taken'}`;

    const methods = useForm({
        defaultValues: {
            status: '',
            statusReason: null,
            category: null,
            medicationCodeableConcept: null,
            effectiveType: 'dateTime',
            effectiveDateTime: '',
            dateAsserted: '',
            informationSource: null,
            reasonCode: [],
            reasonReference: [],
            context: [],
            partOf: [],
            basedOn: [],
            note: [],
            dosage: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((medicationStatement: MedicationStatement) => {
        reset(transformFromFhirMedicationStatement(medicationStatement));
    }, [transformFromFhirMedicationStatement, reset]);

    useFhirMedicationStatementTargetedBroadcast({
        medicationStatement,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (medicationStatement) {
            init(medicationStatement);
        }
    }, [medicationStatement, init]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            const errorMsg = 'We could not find this patient. Close this and open the patient again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        if (saveResult) return;
        const operation = saveScope.start();
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: MedicationStatement;

            if (isNew) {
                result = await operation.step(() => createMedicationStatement(
                    transformToFhirMedicationStatement(data, patientState, encounterState), operation.transport, ownEntry.source), true);
            } else {
                result = await operation.step(() => updateMedicationStatement({
                    id: medicationStatement?.id,
                    ...transformToFhirMedicationStatement(data, patientState)
                }, medicationStatement?.meta?.versionId, operation.transport, ownEntry.source), true);
            }

            setSaveResult('saved');
            ownEntry.clear();
            const successMsg = `Medicine taken ${isNew ? 'added' : 'saved'}.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                if (!operation.belongs()) return;
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            if (isSaveRetired(err)) return;
            if (outcomeUnknown(err)) {
                const message = isNew
                    ? 'We are not sure this record was saved. Close this and check the list before trying again.'
                    : 'We are not sure your changes were saved. Close and reopen this record to check before trying again.';
                setSaveResult('unconfirmed');
                setError(message);
                onError?.(message);
                return;
            }
            console.error(`Error ${isNew ? 'creating' : 'updating'} medication statement:`, err);
            const errorMsg = describeWriteFailure(err, 'We could not save this record');
            setError(errorMsg);
            onError?.(errorMsg);
        } finally {
            if (operation.belongs()) setSubmitting(false);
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
                            disabled={submitting || Boolean(saveResult)}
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

                    {ownEntry.asks && <OwnEntryQuestion name="medication-statement-source" value={ownEntry.source} onChange={ownEntry.setSource}
                        editing={ownEntry.editing} disabled={submitting || Boolean(saveResult)} />}

                    <div style={{ paddingBottom: 16 }}>
                        <FhirMedicationStatement elevated={false}
                                                 disabled={submitting || Boolean(saveResult)}
                                                 enableInlineActions={false}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
