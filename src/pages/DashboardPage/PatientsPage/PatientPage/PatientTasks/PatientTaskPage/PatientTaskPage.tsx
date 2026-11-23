import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { Organization, Practitioner, Task } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import {
    useAuthServiceContext,
    usePatientServiceContext,
    useTaskServiceContext
} from '../../../../../../services';
import { AppHeader, AppSpinner, ProfileLayoutContainer, ScrollableTab, HistoryNavigator, FhirTask, FhirTaskDisplay } from '../../../../../../components';
import { PrintableRegion, PrintRecord } from '../../../../../../components/ui/print-record';
import { useFhirTaskTargetedBroadcast } from '../../../../../../hooks';
import { useArchive } from '../../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeFetchFailure, describeWriteFailure } from '../../../../../../utils/fetchFailureMessage';
import { isDiagnosticOrderTask, isFrontDeskWorkspace } from '../../../../../../utils/deskDiagnosticTasks';

interface PatientTaskPageProps {
    // When embedded in a modal: the task id + a back-to-list handler. Absent = routed mode (useParams/navigate).
    taskId?: string;
    onExit?: () => void;
}

const PatientTaskPage = ({ taskId: propTaskId, onExit }: PatientTaskPageProps = {}) => {
    const { taskId: routeTaskId } = useParams<{ taskId: string }>();
    const taskId = propTaskId ?? routeTaskId;
    const navigate = useNavigate();

    // Back-to-list when embedded in a modal; navigate up when routed.
    const exit = () => {
        if (onExit) onExit();
        else navigate('..', { relative: 'path' });
    };
    const auth = useAuthServiceContext();
    const { currentUser, userRole, USER_ROLES, wpOrganization } = auth;
    const frontDesk = isFrontDeskWorkspace(auth);
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        fetchTask,
        createTask,
        updateTask,
        archiveTask,
        transformToFhirTask,
        transformFromFhirTask,
        tasksList
    } = useTaskServiceContext();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [loaded, setLoaded] = useState<{ task: Task; desk: boolean }>();
    const task = loaded?.desk === frontDesk && loaded.task.id === taskId ? loaded.task : undefined;
    const [loadFailure, setLoadFailure] = useState<string | undefined>();

    const archive = useArchive((reason, note) => archiveTask(task!, reason, note));

    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const readOnly = isPatient || (frontDesk && task !== undefined && isDiagnosticOrderTask(task));
    const isNew = taskId === 'new';
    const spacerMargin = '24px';

    const methods = useForm({
        defaultValues: {
            identifier: [],
            instantiatesCanonical: [],
            instantiatesUri: [],
            basedOn: [],
            groupIdentifier: null,
            partOf: [],
            status: '',
            statusReason: null,
            businessStatus: null,
            intent: '',
            priority: '',
            code: null,
            description: '',
            focus: [{}],
            for: null,
            authoredOn: '',
            lastModified: '',
            requester: null,
            performerType: [],
            owner: null,
            location: null,
            reasonCode: [],
            reasonReference: [],
            insurance: [],
            note: [],
            relevantHistory: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((task: Task) => {
        reset(transformFromFhirTask(task));
        setLoaded({ task, desk: frontDesk });
    }, [transformFromFhirTask, frontDesk]);

    useFhirTaskTargetedBroadcast({
        task,
        taskId,
        recheckOnOpen: false,
        onUpdate: init,
        onDelete: exit
    });

    useEffect(() => {
        let active = true;
        const loadTask = async () => {
            if (isNew || !taskId || task?.id === taskId) return;

            const foundTask = tasksList?.find(t => t.id === taskId);

            if (!frontDesk && foundTask) {
                init(foundTask);
                return;
            }

            setLoading(true);
            setLoadFailure(undefined);

            try {
                const fetchedTask = await fetchTask(taskId, { fresh: frontDesk });
                if (active) init(fetchedTask);
            } catch (err) {
                if (!active) return;
                console.error('Error loading task:', err);
                setLoadFailure(describeFetchFailure(err, 'This task could not be opened'));
            } finally {
                if (active) setLoading(false);
            }
        };

        loadTask();
        return () => { active = false; };
    }, [task, tasksList, taskId, fetchTask, init, isNew, frontDesk]);

    const onSubmit = async (data: any) => {
        if (readOnly) return;

        if (!patientState) {
            setError('We could not find this patient. Try again.');
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            const practitioner: Practitioner = currentUser?.fhir as Practitioner;

            if (isNew) {
                await createTask(transformToFhirTask(data, patientState, practitioner, encounterState, wpOrganization.current as Organization));

                exit();
            } else {
                await updateTask({
                    id: task?.id,
                    ...transformToFhirTask(data)
                });
            }

            setSuccess(`Task ${isNew ? 'created' : 'updated'} successfully.`);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} task:`, err);
            setError(describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} task`));
        } finally {
            setSubmitting(false);
        }
    };

    // NOTHING LOADED IS NOT A BLANK TASK. A read that failed renders its refusal alone: a 403 as a
    // denial, anything else as a failure to retry, and never the staff editor over nothing.
    if (!isNew && !task && loadFailure) {
        return (
            <>
                <AppHeader showBackButton={true} onBack={onExit}/>
                <p role="alert" className="text-sm text-secondary">{loadFailure}</p>
            </>
        );
    }

    if (loading || (!isNew && !task)) {
        return (
            <AppSpinner/>
        );
    }

    return (
        <HistoryNavigator<Task> resourceType="Task" resourceId={taskId || ''}>
            {(showHistory) => (
                <FormProvider {...methods}>

                    <form onSubmit={handleSubmit(onSubmit)}>
                        <AppHeader showBackButton={true} onBack={onExit}>

                            {!isNew && (
                                <button
                                    type="button"
                                    className="btn btn-blue"
                                    disabled={submitting}
                                    onClick={showHistory}
                                >
                                    <FileText />
                                    History
                                </button>
                            )}

                            {!readOnly && (
                                <button
                                    className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                    disabled={submitting}
                                    type="submit"
                                >
                                    <Check />
                                    Save
                                </button>
                            )}

                            {!isNew && !readOnly && (
                                <button type="button"
                                        className="btn btn-green"
                                        onClick={archive.open}>
                                    Archive
                                </button>
                            )}

                            {/* The record has to be able to leave the screen. Without this a
                                patient sending it to somebody not on Akashic photographs a scrolling
                                page or prints the browser window, navigation and all. */}
                            {readOnly && task && <PrintRecord/>}
                        </AppHeader>

                        <ScrollableTab>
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

                            <ProfileLayoutContainer>
                                {/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirTaskDisplay`
                                    already renders this resource for the history viewer, the reference
                                    preview and the patient snapshot, so a patient was the one audience shown
                                    the edit form instead of the view written for reading it. The old shape
                                    wrapped the form in `inert`, which is worse than it looks: the fields stay
                                    in the accessibility tree, so a screen reader still reads them as inputs,
                                    and a text range over the subtree returns an EMPTY STRING - a patient
                                    could not select or copy their own record. */}
                                {readOnly && task ? (
                                    <PrintableRegion>
                                        <FhirTaskDisplay task={task}
                                                      isOpen={true}
                                                      onClose={() => undefined}/>
                                    </PrintableRegion>
                                ) : (
                                    <FhirTask elevated={true}
                                              disabled={submitting}/>
                                )}
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        {!readOnly && (
                            <ArchiveConfirmModal
                                open={archive.isOpen}
                                onOpenChange={(o) => { if (!o) archive.close(); }}
                                resourceLabel="Task"
                                submitting={archive.submitting}
                                error={archive.error}
                                onConfirm={async (reason, note) => {
                                    if (await archive.submit(reason, note)) {
                                        exit();
                                    }
                                }}
                            />
                        )}
                    </form>
                </FormProvider>
            )}
        </HistoryNavigator>
    );
};

export default PatientTaskPage;
