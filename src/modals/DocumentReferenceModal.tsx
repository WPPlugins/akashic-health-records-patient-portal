import { OwnEntryQuestion } from '../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLifetime } from '../hooks/useLifetime';
import { SAVED_WITHHELD_MESSAGE } from '../utils/documentListScope';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { DocumentReference, Organization } from 'fhir/r4';
import {
    useDocumentReferenceServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirDocumentReference } from '../components';
import { useFhirDocumentReferenceTargetedBroadcast } from '../hooks';
import { describeWriteFailure, mayHaveBeenWritten } from '../utils/fetchFailureMessage';

const SAVE_RECEIVED_THEN_WITHDRAWN = 'Your access changed after your save was received. You can no longer change this document here.';
const SAVE_UNCONFIRMED_THEN_WITHDRAWN = 'Your access changed, and we could not confirm whether your last save went through. Reload to check before changing it again.';
import { isArchived } from '../utils/archivedResource';
import { ArchivedNotice } from '../components/ArchivedNotice/ArchivedNotice';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { isFiledOriginal, keepFiledLineage } from '../utils/records/filedOriginal';
import { documentAnswersRequest, filingOwnerOf, useDocumentFiling, type FilingTarget } from '../services/DocumentFilingService';
import { useSaveScope } from '../utils/saveOperation';
import { newDocumentValues } from '../utils/newDocumentValues';

interface DocumentReferenceModalProps {
    isOpen: boolean;
    onClose: () => void;
    documentReference?: DocumentReference;
    onSuccess?: (documentReference: DocumentReference) => void;
    onError?: (error: string) => void;
    title?: string;
    visitContext?: { patientName: string; when?: string };
    isRoot?: boolean;
    /** Read at the moment of writing, so a submit still validating when access is lost writes nothing. */
    mayWrite?: () => boolean;
    /**
     * Asked once Save is pressed and before anything is written: undefined to go ahead, or the sentence that
     * says why nothing was saved. For access that may have changed since this dialog opened.
     */
    confirmWrite?: () => Promise<string | undefined>;
    /** Set when the writer's access changed while this edit was open: it stays readable, and nothing can be sent. */
    withdrawn?: string;
}

export const DocumentReferenceModal: React.FC<DocumentReferenceModalProps> = ({
                                                                                  isOpen,
                                                                                  onClose,
                                                                                  documentReference,
                                                                                  onSuccess,
                                                                                  onError,
                                                                                  title,
                                                                                  visitContext,
                                                                                  isRoot = false,
                                                                                  mayWrite,
                                                                                  confirmWrite,
                                                                                  withdrawn
                                                                              }) => {
    const { userRole, USER_ROLES, wpOrganization, currentUser } = useAuthServiceContext();
    const { patientState } = usePatientServiceContext();
    const {
        transformToFhirDocumentReference,
        transformFromFhirDocumentReference,
        createDocumentReference,
        updateDocumentReference,
        fetchDocumentReference,
        filings
    } = useDocumentReferenceServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    // A save that answers after this dialog closed, or the viewer changed, reports to nobody; the delayed close
    // is cancelled with the dialog, so it can never close the one opened after it.
    const lifetime = useLifetime();
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(closeTimerRef.current), []);
    // Hidden, this dialog stays mounted, so each opening is its own: a save or delayed close from an earlier
    // opening touches nothing in a later one.
    const openingRef = useRef(0);
    const saveOwner = filingOwnerOf({ currentUser, wpOrganization });
    const saves = useSaveScope(`${saveOwner.viewer}|${saveOwner.practice}|${patientState?.id ?? ''}|${documentReference?.id ?? 'new'}|${isOpen}`);
    // Set when the server refused an Update because the document was archived meanwhile; the reread copy when
    // it could be read, else the document as opened, which the refusal has already said is archived.
    const [archivedMeanwhile, setArchivedMeanwhile] = useState<DocumentReference | undefined>();
    // What this opening's last write is known to have done, kept apart from what the writer may still do: a change
    // of access never turns a save that was received, or one whose answer was lost, into one that was not saved.
    const [writeOutcome, setWriteOutcome] = useState<'unsent' | 'sending' | 'received' | 'unconfirmed'>('unsent');
    useEffect(() => {
        openingRef.current += 1;
        clearTimeout(closeTimerRef.current);
        setSubmitting(false);
        setSuccess(undefined);
        setError(undefined);
        setArchivedMeanwhile(undefined);
    }, [isOpen]);

    const isNew = !documentReference;
    const ownEntry = useOwnEntryAnswer(isOpen && !isRoot ? `${patientState?.id}:${documentReference?.id ?? 'new'}:${documentReference?.meta?.versionId ?? ''}` : undefined,
        documentReference, isNew, OWN_ENTRY_PRODUCERS.DocumentReference);
    // Staff file each opening's new files through one filing: a create for the practice or the patient, or an
    // amendment of the edition this edit opened on. Each opening is a new target, so a new filing.
    const staffSide = userRole !== USER_ROLES.PATIENT && userRole !== USER_ROLES.RELATED_PERSON;
    const editedId = documentReference?.id;
    const editedVersion = documentReference?.meta?.versionId;
    const filingTarget = useMemo((): FilingTarget | undefined => {
        if (!isOpen || !staffSide) return undefined;
        if (!isNew) return editedId && editedVersion ? { kind: 'amendment', documentId: editedId, baseVersion: editedVersion } : undefined;
        if (isRoot) return { kind: 'create', purpose: 'practice-document' };
        return patientState?.id ? { kind: 'create', purpose: 'document', patientId: patientState.id } : undefined;
    }, [isOpen, staffSide, isNew, editedId, editedVersion, isRoot, patientState?.id]);
    const filing = useDocumentFiling(filingTarget, filingTarget, filings, filingOwnerOf({ currentUser, wpOrganization }));
    const modalTitle = title || (isNew ? 'Add document' : 'Edit document');
    // An archived document opens read-only here as on its page: the notice, and no Update.
    const archived = !isNew && (isArchived(documentReference) || archivedMeanwhile !== undefined);
    const shown = archivedMeanwhile ?? documentReference;

    const methods = useForm({ defaultValues: newDocumentValues() });

    const { handleSubmit, reset } = methods;
    const requestAnswer = documentAnswersRequest(methods.watch('context.related'));
    const entrySource = !isRoot && patientState && !requestAnswer ? ownEntry.source : undefined;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((documentReference: DocumentReference) => {
        reset(transformFromFhirDocumentReference(documentReference));
    }, [transformFromFhirDocumentReference, reset]);

    useFhirDocumentReferenceTargetedBroadcast({
        documentReference,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (documentReference) {
            init(documentReference);
        }
    }, [documentReference, init]);

    const onSubmit = async (data: any) => {
        if (withdrawn) return;
        if (mayWrite && !mayWrite()) return;
        // An archived document is read-only; the server refuses the write too.
        if (!isNew && isArchived(documentReference)) {
            const errorMsg = 'This document is archived and cannot be changed. Nothing was saved.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }
        if (!patientState) {
            const errorMsg = 'Patient information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);
        const mounted = lifetime();
        const operation = saves.start();
        const opening = openingRef.current;
        const alive = () => mounted() && opening === openingRef.current && operation.belongs();

        try {
            if (confirmWrite) {
                const refusal = await confirmWrite();
                if (!alive()) return;
                if (refusal || (mayWrite && !mayWrite())) {
                    const message = refusal ?? 'Your access no longer lets you change this document.';
                    setError(message);
                    onError?.(message);
                    return;
                }
            }
            let result: DocumentReference | undefined;
            setWriteOutcome('sending');

            if (isNew) {
                result = await operation.step(() => createDocumentReference(transformToFhirDocumentReference(data, patientState, wpOrganization.current as Organization), { filingId: filing.filingId(), transport: operation.transport, source: entrySource }), true);
            } else {
                // THE PATIENT AND THE PRACTICE GO BACK IN, and leaving them out is not a
                // cosmetic omission: `transformToFhirDocumentReference` writes `subject` and
                // `custodian` only when it is handed them, so an update without them PUTs a document
                // belonging to nobody, at no practice. It never showed because nothing in the product
                // could reach an edit until now.
                // A filed Records original keeps its file and source binding, which the form does not carry.
                result = await operation.step(() => updateDocumentReference(keepFiledLineage(documentReference, {
                    id: documentReference?.id,
                    ...transformToFhirDocumentReference(data, patientState, wpOrganization.current as Organization)
                }), { filingId: filing.filingId(), transport: operation.transport, source: entrySource, basedOn: editedVersion }), true);
            }

            if (!alive()) return;
            setWriteOutcome('received');
            ownEntry.clear();
            const successMsg = result ? `Document reference ${isNew ? 'created' : 'updated'} successfully.` : SAVED_WITHHELD_MESSAGE;
            setSuccess(successMsg);
            if (result) onSuccess?.(result);

            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = setTimeout(() => {
                if (!alive()) return;
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            if (!alive()) return;
            setWriteOutcome((outcome) => (outcome === 'sending' ? (mayHaveBeenWritten(err) ? 'unconfirmed' : 'unsent') : outcome));
            console.error(`Error ${isNew ? 'creating' : 'updating'} document reference:`, err);
            const errorMsg = describeWriteFailure(err, `This document could not be ${isNew ? 'created' : 'updated'}`);
            setError(errorMsg);
            onError?.(errorMsg);
            if (!isNew && documentReference?.id && (err as { body?: { code?: string } } | null)?.body?.code === 'ARCHIVED_DOCUMENT') {
                setArchivedMeanwhile(documentReference);
                fetchDocumentReference(documentReference.id)
                    .then((reread) => {
                        if (!alive() || !isArchived(reread)) return;
                        setArchivedMeanwhile(reread);
                        init(reread);
                    })
                    .catch(() => undefined);
            }
        } finally {
            if (alive()) setSubmitting(false);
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
                    {/* No Cancel: the X already calls onClose. Its only extra was a stray
                        console.log, which goes with it. */}
                    {!archived && !withdrawn && (
                    <FlexItem>
                        <button
                            type="button"
                            className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                            onClick={handleSubmit(onSubmit, onInvalid)}
                            disabled={submitting}
                        >
                            {isNew ? (visitContext ? 'Save document' : 'Create') : 'Update'}
                        </button>
                    </FlexItem>
                    )}
                </Flex>
            ]}
        >
            {visitContext && (
                <p className="mb-4 text-sm text-muted-foreground">
                    {visitContext.patientName}{visitContext.when ? ` · Visit on ${visitContext.when}` : ''}
                </p>
            )}
            <FormProvider {...methods}>
                <form>
                    {archived && isArchived(shown) && <ArchivedNotice resource={shown} />}

                    {withdrawn && writeOutcome !== 'sending' && (
                        <DismissibleAlert status="warning" className="mb-4">
                            {writeOutcome === 'received'
                                ? SAVE_RECEIVED_THEN_WITHDRAWN
                                : writeOutcome === 'unconfirmed' ? SAVE_UNCONFIRMED_THEN_WITHDRAWN : withdrawn}
                        </DismissibleAlert>
                    )}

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

                    {!isRoot && patientState && !requestAnswer && ownEntry.asks && <OwnEntryQuestion name="document-source" value={ownEntry.source} onChange={ownEntry.setSource}
                        editing={ownEntry.editing} disabled={submitting || archived || Boolean(withdrawn)} />}

                    <div style={{ paddingBottom: 16 }}>
                        {/* `enableInlineActions` was passed here from a name that was never declared -
                            a ReferenceError sitting in a file nothing could reach, which the type
                            ratchet counted as one of its known errors and therefore said nothing about.
                            MEASURED 2026-09-07: the first press of the Edit control that made this modal
                            reachable took down the screen with "enableInlineActions is not defined".
                            The prop defaults to true, which is what the create path already passes. */}
                        <FhirDocumentReference isRoot={isRoot}
                                               elevated={false}
                                               titled
                                               fileLocked={isFiledOriginal(documentReference)}
                                               filing={filingTarget ? filing : undefined}
                                               disabled={submitting || archived}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
