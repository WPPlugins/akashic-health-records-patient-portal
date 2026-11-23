import { useEffect, useRef } from 'react';
import { Task } from 'fhir/r4';
import {
    useTaskServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    useWebSocketServiceContext
} from '../services';
import { isArchived } from '../utils/archivedResource';
import { LAB_RELEASED_EVENT, LAB_RETURNED_EVENT } from '../utils/diagnosticOrderQueue';
import { useOptionalAuthServiceContext } from '../services/AuthService';
import { isDiagnosticOrderTask, isFrontDeskWorkspace, matchesDeskDiagnosticRelease, unconfirmDeskTaskStatus } from '../utils/deskDiagnosticTasks';

export const useFhirTaskBroadcast = (onDiagnosticRelease?: () => void) => {
    const frontDesk = isFrontDeskWorkspace(useOptionalAuthServiceContext());
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { setTasksList, tasksList, fetchTask } = useTaskServiceContext();
    const taskReads = useRef({ tasksList, fetchTask });
    taskReads.current = { tasksList, fetchTask };
    const { patientState } = usePatientServiceContext();
    const { extractReferenceId } = useFhirServiceContext();

    useEffect(() => {
        if (!patientState) {
            return;
        }

        const handleTaskEvent = (cloudEvent: any) => {
            const task: Task = cloudEvent.data;
            const eventType = cloudEvent.type;

            if (!task?.id) {
                return;
            }
            const patientId = extractReferenceId(task.for);

            if (patientState.id === patientId) {
                if (frontDesk && isDiagnosticOrderTask(task)) {
                    onDiagnosticRelease?.();
                    return;
                }
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.task.created':
                        setTasksList(prev => [
                            task,
                            ...prev.filter(existingTask => existingTask.id !== task.id)
                        ]);
                        break;
                    case 'com.akashichealthrecords.fhir.task.updated':
                        setTasksList(prev => {
                            if (isArchived(task)) {
                                return prev.filter(existingTask => existingTask.id !== task.id);
                            }

                            const taskExists = prev.some(existingTask => existingTask.id === task.id);

                            if (!taskExists) {
                                return [task, ...prev];
                            }

                            return prev.map(existingTask =>
                                existingTask.id === task.id ? task : existingTask
                            );
                        });
                        break;
                    case 'com.akashichealthrecords.fhir.task.deleted':
                        setTasksList(prev => prev.filter(p => p.id !== task.id));
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.task.created', handleTaskEvent);
        subscribe('com.akashichealthrecords.fhir.task.updated', handleTaskEvent);
        subscribe('com.akashichealthrecords.fhir.task.deleted', handleTaskEvent);
        const pending = new Map<string, symbol>();
        const onRelease = (notice: unknown) => {
            for (const task of taskReads.current.tasksList) {
                const id = task.id;
                if (!id || task.for?.reference !== `Patient/${patientState.id}` || !matchesDeskDiagnosticRelease(notice, task)) continue;
                const request = Symbol();
                pending.set(id, request);
                void taskReads.current.fetchTask(id, { fresh: true }).catch(() => unconfirmDeskTaskStatus(task)).then(updated => {
                    if (pending.get(id) !== request) return;
                    pending.delete(id);
                    if (updated.id !== id || updated.for?.reference !== task.for?.reference) return;
                    setTasksList(current => current.map(row => row.id === id && row.for?.reference === task.for?.reference ? updated : row));
                });
            }
        };
        if (frontDesk && onDiagnosticRelease) {
            subscribe(LAB_RELEASED_EVENT, onRelease);
            subscribe(LAB_RETURNED_EVENT, onRelease);
        }

        return () => {
            unsubscribe('com.akashichealthrecords.fhir.task.created', handleTaskEvent);
            unsubscribe('com.akashichealthrecords.fhir.task.updated', handleTaskEvent);
            unsubscribe('com.akashichealthrecords.fhir.task.deleted', handleTaskEvent);
            pending.clear();
            if (frontDesk && onDiagnosticRelease) {
                unsubscribe(LAB_RELEASED_EVENT, onRelease);
                unsubscribe(LAB_RETURNED_EVENT, onRelease);
            }
        };
    }, [patientState, subscribe, unsubscribe, extractReferenceId, setTasksList, onDiagnosticRelease, frontDesk]);
};
