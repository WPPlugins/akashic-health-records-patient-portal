import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useAuthServiceContext } from '../../services/AuthService';
import { isSaveRetired, outcomeUnknown, useSaveScope } from '../../utils/saveOperation';
import { viewerEpoch } from '../../utils/writeThroughHold';
import { SelectControl } from "../ui/select-control";
import { Spinner } from "../ui/spinner";
import { DismissibleAlert } from '../ui/dismissible-alert';
import { Flex, FlexItem } from '../ui/flex';
import { Modal } from '../ui/wp-modal-shim';
import { Appointment, Patient, Questionnaire, Task } from 'fhir/r4';
import { useFhirQuestionnaires } from '../../hooks';
import { usePublicQuestionnaireIds } from '../../hooks/usePublicQuestionnaireIds';
import { isPublicFormDraft } from '../../utils/publicFormKind';
import { TaskWithheld, useTaskServiceContext } from '../../services/TaskService.tsx';
import { operationStatusToast } from '../OperationStatusToast/OperationStatusToast.tsx';
import { relayServerFailure } from '../../utils/fetchFailureMessage';
import { TaskPrioritySelect, type TaskPriority } from '../TaskPrioritySelect/TaskPrioritySelect';

interface QuestionnaireTaskAssignmentModalProps {
    isOpen: boolean;
    patient: Patient;
    appointment?: Appointment;
    onClose: () => void;
    onAssigned?: (task: Task) => void;
    onPrepared?: (questionnaire: Questionnaire, priority: TaskPriority) => void | Promise<void>;
    presentation?: 'modal' | 'inline';
    submitLabel?: string;
    excludedQuestionnaireIds?: string[];
    initialQuestionnaireId?: string;
    initialPriority?: TaskPriority;
    formTitle?: string;
    formDescription?: string;
}

const getQuestionnaireLabel = (questionnaire: Questionnaire): string =>
    questionnaire.title?.trim() ||
    questionnaire.name?.trim() ||
    'Untitled questionnaire';

/**
 * ONLY AN ACTIVE QUESTIONNAIRE MAY BE SENT TO A PATIENT.
 *
 * MEASURED walking B8: this picker offered a DRAFT questionnaire for assignment. A draft is the
 * library saying, in its own vocabulary, that the form is not finished - and the person choosing here
 * is choosing what a patient will be asked to fill in before a visit.
 *
 * `retired` is excluded for the mirror reason: the practice has said to stop using it, and a new
 * assignment is exactly using it. Neither exclusion touches a questionnaire ALREADY assigned - this
 * is the list of what may be sent next, and a form retired after somebody was asked to complete it
 * still has to render for them.
 */
const ASSIGNABLE_STATUS = 'active';

const ASSIGNMENT_UNCONFIRMED = 'We are not sure this questionnaire was assigned. Try again. It will not be added twice.';
const ASSIGNMENT_WITHHELD = "This questionnaire was assigned, but it cannot be shown here. Close this and check the patient's tasks before assigning it again.";
// Assignments sent without a Task in reply, by viewer, practice, patient, visit and form. Held from
// the moment a send is handed off, so leaving before the answer frees nothing. Until that same send is answered with a
// Task it is the only one this form can send for this patient, so the server matches it to the first instead of adding
// another: a renamed form or patient, or a changed priority, would ask for a new one. Kept across openings; a reload
// starts afresh. `saved` marks a send the server confirmed but withheld.
type HeldAssignment = {
    priority: TaskPriority;
    questionnaire: Questionnaire;
    patient: Patient;
    appointment?: Appointment;
    saved?: boolean;
};
const unconfirmedAssignments = new Map<string, HeldAssignment>();

export const QuestionnaireTaskAssignmentModal = ({
    isOpen,
    patient,
    appointment,
    onClose,
    onAssigned,
    onPrepared,
    presentation = 'modal',
    submitLabel,
    excludedQuestionnaireIds = [],
    initialQuestionnaireId = '',
    initialPriority = 'routine',
    formTitle,
    formDescription
}: QuestionnaireTaskAssignmentModalProps) => {
    const { createQuestionnaireTask } = useTaskServiceContext();
    const { currentUser, wpOrganization, USER_ROLES, availableWorkspaces } = useAuthServiceContext();
    const viewerKey = `${currentUser?.fhir?.resourceType ?? ''}/${currentUser?.fhir?.id ?? ''}|${wpOrganization?.current?.id ?? ''}|${patient.id ?? ''}`;
    const assignmentScope = `${viewerKey}|${appointment?.id ?? ''}`;
    const scope = useSaveScope(assignmentScope, () => setSubmitting(false));
    // Forms is open to Administrators and Platform Managers; anyone else is told who to ask.
    const formsHelp = (step: string) => availableWorkspaces?.some((workspace) => workspace === USER_ROLES.ADMIN)
        ? `To ${step}, go to Practice > Forms in the Administrator workspace.`
        : availableWorkspaces?.some((workspace) => workspace === USER_ROLES.PLATFORM_MANAGER)
            ? `To ${step}, go to Forms in the Platform Manager workspace menu.`
            : `An Administrator or a Platform Manager at your practice can ${step}. Ask one of them.`;
    const {
        loading,
        error: loadError,
        questionnaireList,
        loadQuestionnaires,
        clearError
    } = useFhirQuestionnaires({
        autoLoad: isOpen,
        pageSize: 100,
        fresh: { scope: `${viewerKey}|${viewerEpoch()}`, organizationId: wpOrganization?.current?.id },
        errorMessage: 'We could not load the questionnaires'
    });
    // Public forms are website content and are never offered here; nothing is offered until that is known.
    const { publicIds, publicRead, retryPublicRead } = usePublicQuestionnaireIds(isOpen);
    const [selectedQuestionnaireId, setSelectedQuestionnaireId] = useState(
        initialQuestionnaireId
    );
    const [priority, setPriority] = useState<TaskPriority>(initialPriority);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | undefined>();

    // The Forms library's rule: a website form is one already registered for the website, or saved as one.
    const isWebsiteForm = (questionnaire: Questionnaire) =>
        Boolean(questionnaire.id && publicIds.has(questionnaire.id)) || isPublicFormDraft(questionnaire);

    const availableQuestionnaires = useMemo(
        () =>
            questionnaireList
                .filter((questionnaire): questionnaire is Questionnaire & { id: string } =>
                    Boolean(
                        questionnaire.id &&
                        questionnaire.status === ASSIGNABLE_STATUS &&
                        !isWebsiteForm(questionnaire) &&
                        !excludedQuestionnaireIds.includes(questionnaire.id)
                    )
                )
                .sort((left, right) =>
                    getQuestionnaireLabel(left).localeCompare(
                        getQuestionnaireLabel(right)
                    )
                ),
        [excludedQuestionnaireIds, publicIds, questionnaireList]
    );

    /**
     * DOES THE LIBRARY HOLD ANYTHING SENDABLE AT ALL?
     *
     * Without this the empty state has two branches for three states, and the new one lands on the
     * wrong branch: a library of nothing but drafts would report *"All available questionnaires have
     * already been added"* - which is false, and false in the direction that stops somebody looking.
     * Nothing was added; the forms are not finished.
     */
    const assignableExist = questionnaireList.some(
        (questionnaire) => questionnaire.id && questionnaire.status === ASSIGNABLE_STATUS && !isWebsiteForm(questionnaire),
    );

    // A preselected form is not sendable until the public-forms read says it is not website content.
    // Website forms are never sent to a patient, so only questionnaires decide which empty state applies.
    const hasClinicalQuestionnaire = questionnaireList.some((questionnaire) => questionnaire.id && !isWebsiteForm(questionnaire));
    const hasWebsiteForm = questionnaireList.some((questionnaire) => questionnaire.id && isWebsiteForm(questionnaire));

    const selectedQuestionnaire = publicRead === 'ready'
        ? availableQuestionnaires.find(questionnaire => questionnaire.id === selectedQuestionnaireId)
        : undefined;

    const resetModal = useCallback(() => {
        setSelectedQuestionnaireId(initialQuestionnaireId);
        setPriority(initialPriority);
        setError(undefined);
        clearError();
    }, [clearError, initialPriority, initialQuestionnaireId]);

    useEffect(() => {
        if (!isOpen) {
            resetModal();
        }
    }, [isOpen, resetModal]);

    if (!isOpen) {
        return null;
    }

    const handleClose = () => {
        if (submitting) {
            return;
        }

        resetModal();
        onClose();
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();

        if (!selectedQuestionnaire) {
            setError('Select a questionnaire to assign.');
            return;
        }

        if (onPrepared) {
            setSubmitting(true);
            setError(undefined);

            try {
                await onPrepared(selectedQuestionnaire, priority);
                resetModal();
                onClose();
            } catch (err) {
                console.error('Failed to save Questionnaire task:', err);
                setError(
                    relayServerFailure(err, 'We could not save this questionnaire task.')
                );
            } finally {
                setSubmitting(false);
            }

            return;
        }

        setSubmitting(true);
        setError(undefined);
        const operationToastId = operationStatusToast.saving();
        const key = `${assignmentScope}|${selectedQuestionnaire.id}`;
        const prior = unconfirmedAssignments.get(key);
        const sent: HeldAssignment = prior ?? { priority, questionnaire: selectedQuestionnaire, patient, appointment };
        unconfirmedAssignments.set(key, sent);
        const operation = scope.start();

        let createdTask: Task | undefined;

        try {
            createdTask = await operation.step(() => createQuestionnaireTask({
                patient: sent.patient,
                questionnaire: sent.questionnaire,
                priority: sent.priority,
                appointment: sent.appointment,
                transport: operation.transport,
            }), true);
            // Only a Task confirms the assignment; a saved-but-withheld receipt is not one.
            if ((createdTask as Task | undefined)?.resourceType !== 'Task') {
                createdTask = undefined;
                throw new TaskWithheld();
            }
            unconfirmedAssignments.delete(key);
        } catch (err) {
            if (isSaveRetired(err)) return;
            console.error('Failed to assign Questionnaire:', err);
            if (err instanceof TaskWithheld) {
                unconfirmedAssignments.set(key, { ...sent, saved: true });
                setError(ASSIGNMENT_WITHHELD);
                return;
            }
            // A refused first send was never saved; a refused retry says nothing about the first, so its hold stays.
            if (!outcomeUnknown(err) && !prior) unconfirmedAssignments.delete(key);
            setError(outcomeUnknown(err)
                ? ASSIGNMENT_UNCONFIRMED
                : relayServerFailure(err, 'We could not assign this questionnaire.'));
        } finally {
            operationStatusToast.dismiss(operationToastId);
            if (operation.belongs()) setSubmitting(false);
            operation.retire();
        }

        if (createdTask) {
            onAssigned?.(createdTask);
            resetModal();
            onClose();
        }
    };

    // A held assignment keeps the priority it was sent with, and says why, every time its form is chosen. Only a new
    // assignment is held: editing a task already set up for a visit goes through onPrepared and keeps its own priority.
    const held = !onPrepared && selectedQuestionnaireId ? unconfirmedAssignments.get(`${assignmentScope}|${selectedQuestionnaireId}`) : undefined;
    const heldPriority = held?.priority;
    const heldWords = held?.saved ? ASSIGNMENT_WITHHELD : ASSIGNMENT_UNCONFIRMED;
    const holdNotice = held && !submitting && error !== heldWords ? heldWords : undefined;

    const resolvedSubmitLabel = submitLabel || (onPrepared ? 'Add questionnaire' : 'Assign questionnaire');
    const resolvedFormTitle = formTitle || (presentation === 'modal' ? 'Assign questionnaire' : 'Questionnaire');
    const resolvedFormDescription = formDescription ||
        'Choose the questionnaire now. It will be assigned only after the appointment is booked.';

    const form = (
        <form onSubmit={handleSubmit}>
            <div className="space-y-5">
                {(error || loadError) && (
                    <DismissibleAlert status="error">
                        {error || loadError}
                    </DismissibleAlert>
                )}
                {holdNotice && <DismissibleAlert status="warning">{holdNotice}</DismissibleAlert>}

                {loading || publicRead === 'loading' ? (
                    <div className="flex items-center gap-3 py-6">
                        <Spinner />
                        <span>Loading questionnaires…</span>
                    </div>
                ) : publicRead === 'failed' ? (
                    <div role="alert" className="space-y-2">
                        <p>We could not confirm which forms are public, so none can be offered yet.</p>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void retryPublicRead()}>
                            Try again
                        </button>
                    </div>
                ) : loadError && questionnaireList.length === 0 ? null : availableQuestionnaires.length === 0 ? (
                    <DismissibleAlert status="info">
                        {/* Three states, three sentences. Each names what is true and what to do about
                            it, because "nothing to choose" has three different causes here and only one
                            of them is the reader's to fix. */}
                        {!hasClinicalQuestionnaire && hasWebsiteForm ? (
                            <>
                                <p>This practice’s only forms are website forms. People fill those in on your website, so they cannot be assigned to a patient.</p>
                                <p>{formsHelp('create a questionnaire')}</p>
                            </>
                        ) : !hasClinicalQuestionnaire ? (
                            <>
                                <p>This practice has no questionnaires yet, so there is nothing to send.</p>
                                <p>{formsHelp('create one')}</p>
                            </>
                        ) : !assignableExist ? (
                            <>
                                <p>This practice has no Active questionnaire to send yet. Drafts and retired ones cannot be sent.</p>
                                <p>{formsHelp('open one and set its Status to Active')}</p>
                            </>
                        ) : 'All available questionnaires have already been added.'}
                    </DismissibleAlert>
                ) : (
                    <SelectControl
                        label="Questionnaire"
                        value={selectedQuestionnaireId}
                        options={[
                            {
                                label: 'Select a questionnaire',
                                value: ''
                            },
                            ...availableQuestionnaires.map(questionnaire => ({
                                label: getQuestionnaireLabel(questionnaire),
                                value: questionnaire.id
                            }))
                        ]}
                        onChange={(value) => {
                            setSelectedQuestionnaireId(value);
                            setError(undefined);
                        }}
                        disabled={submitting}
                    />
                )}

                {availableQuestionnaires.length > 0 && (
                    <TaskPrioritySelect value={heldPriority ?? priority} onChange={setPriority} disabled={submitting || Boolean(heldPriority)} />
                )}

                {loadError && (
                    <button
                        type="button"
                        className="btn btn-blue-ghost"
                        onClick={loadQuestionnaires}
                        disabled={loading || submitting}
                    >
                        Retry
                    </button>
                )}

                <Flex justify="end" gap="12px">
                    <FlexItem>
                        {/* Cancel removed: the Modal's onRequestClose IS `handleClose`,
                            the same function reference this called. */}
                        <button
                            className={'btn btn-blue' + (submitting ? ' btn-busy' : '')}
                            type="submit"
                            disabled={
                                submitting ||
                                loading ||
                                !selectedQuestionnaire
                            }
                        >
                            {submitting ? (onPrepared ? 'Adding…' : 'Assigning…') : resolvedSubmitLabel}
                        </button>
                    </FlexItem>
                </Flex>
            </div>
        </form>
    );

    if (presentation === 'inline') {
        return (
            <div className="rounded border bg-white p-4">
                <div className="mb-4">
                    <h4 className="font-semibold">{resolvedFormTitle}</h4>
                    <p className="text-sm text-secondary">
                        {resolvedFormDescription}
                    </p>
                </div>
                {form}
            </div>
        );
    }

    return (
        <Modal
            title={resolvedFormTitle}
            onRequestClose={handleClose}
            shouldCloseOnClickOutside={false}
            style={{ width: 'min(660px, calc(100vw - 48px))' }}
        >
            {form}
        </Modal>
    );
};
