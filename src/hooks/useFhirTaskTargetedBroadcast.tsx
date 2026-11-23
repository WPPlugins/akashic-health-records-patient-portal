import { useEffect, useRef } from 'react';
import { Task } from 'fhir/r4';
import { usePatientServiceContext, useTaskServiceContext, useWebSocketServiceContext } from '../services';
import { useOptionalAuthServiceContext } from '../services/AuthService';
import { isDiagnosticOrderTask, isFrontDeskWorkspace, matchesDeskDiagnosticRelease, unconfirmDeskTaskStatus } from '../utils/deskDiagnosticTasks';
import { LAB_RELEASED_EVENT, LAB_RETURNED_EVENT } from '../utils/diagnosticOrderQueue';
import { useRereadOnReturn } from './useRereadOnReturn';
import { viewerEpoch } from '../utils/writeThroughHold';

interface UseTaskWebSocketOptions {
    task?: Task;
    taskId?: string;
    isOpen?: boolean;
    opening?: number;
    recheckOnOpen?: boolean;
    onUpdate: (task: Task) => void;
    onDelete: () => void;
}

export const useFhirTaskTargetedBroadcast = ({
                                                 task,
                                                 taskId,
                                                 isOpen = true,
                                                 opening,
                                                 recheckOnOpen = true,
                                                 onUpdate,
                                                 onDelete
                                             }: UseTaskWebSocketOptions) => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { patientState } = usePatientServiceContext();
    const { fetchTask } = useTaskServiceContext();
    const frontDesk = isFrontDeskWorkspace(useOptionalAuthServiceContext());
    const targetId = taskId || task?.id;
    const deskDiagnostic = frontDesk && task !== undefined && isDiagnosticOrderTask(task);
    const watching = Boolean((patientState || deskDiagnostic) && task && targetId && isOpen);
    const handlers = useRef({ task, fetchTask, onUpdate, onDelete, opening });
    handlers.current = { task, fetchTask, onUpdate, onDelete, opening };
    const recheck = useRef<(() => Promise<void>) | undefined>(undefined);

    useRereadOnReturn(() => { void recheck.current?.(); }, watching && deskDiagnostic);

    useEffect(() => {
        if (!watching || !targetId) return;
        let request = 0;
        const read = async () => {
            if (handlers.current.opening !== opening) return;
            const viewer = viewerEpoch();
            const readId = ++request;
            const original = handlers.current.task;
            const latest = await handlers.current.fetchTask(targetId, { fresh: true })
                .catch(() => original && isDiagnosticOrderTask(original) ? unconfirmDeskTaskStatus(original) : undefined);
            if (latest?.id === targetId && latest.for?.reference === original?.for?.reference && request === readId
                && handlers.current.opening === opening && viewerEpoch() === viewer) {
                handlers.current.onUpdate(latest);
            }
        };
        recheck.current = read;
        if (deskDiagnostic && recheckOnOpen) void read();

        const onRelease = (notice: unknown) => {
            const current = handlers.current.task;
            if (current && matchesDeskDiagnosticRelease(notice, current)) void read();
        };

        const handleTaskEvent = (cloudEvent: any) => {
            if (handlers.current.opening !== opening) return;
            const taskPayload: Task | undefined = cloudEvent.data;
            const eventType = cloudEvent.type;

            if (taskPayload?.id === targetId) {
                switch (eventType) {
                    case 'com.akashichealthrecords.fhir.task.updated':
                        if (frontDesk && (deskDiagnostic || isDiagnosticOrderTask(taskPayload))) void read();
                        else handlers.current.onUpdate(taskPayload);
                        break;
                    case 'com.akashichealthrecords.fhir.task.deleted':
                        request += 1;
                        handlers.current.onDelete();
                        break;
                }
            }
        };

        subscribe('com.akashichealthrecords.fhir.task.updated', handleTaskEvent);
        subscribe('com.akashichealthrecords.fhir.task.deleted', handleTaskEvent);
        if (deskDiagnostic) {
            subscribe(LAB_RELEASED_EVENT, onRelease);
            subscribe(LAB_RETURNED_EVENT, onRelease);
        }

        return () => {
            request += 1;
            recheck.current = undefined;
            unsubscribe('com.akashichealthrecords.fhir.task.updated', handleTaskEvent);
            unsubscribe('com.akashichealthrecords.fhir.task.deleted', handleTaskEvent);
            if (deskDiagnostic) {
                unsubscribe(LAB_RELEASED_EVENT, onRelease);
                unsubscribe(LAB_RETURNED_EVENT, onRelease);
            }
        };
    }, [patientState?.id, targetId, watching, frontDesk, deskDiagnostic, recheckOnOpen, opening, subscribe, unsubscribe]);
};
