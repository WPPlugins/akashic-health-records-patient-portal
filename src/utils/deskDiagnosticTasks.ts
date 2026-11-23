import type { Task } from 'fhir/r4';
import { AKASHIC_TASK_TYPE_SYSTEM } from './referralQueue';
import { STAFF_WORKSPACES } from './staffRoleCatalog';

export const FRONT_DESK_TASK_QUERY = 'view=front-desk';
const RELEASE_KEY_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/desk-diagnostic-release-key';
const statusAbsent = { url: 'http://hl7.org/fhir/StructureDefinition/data-absent-reason', valueCode: 'temp-unknown' };
export const DESK_TASK_STATUS_UNCONFIRMED = 'Could not check status';

export const isFrontDeskWorkspace = (auth?: { selectedWorkspace?: string; userRole?: string }) =>
    (auth?.selectedWorkspace ?? auth?.userRole) === STAFF_WORKSPACES.RECEPTIONIST;

export const isDiagnosticOrderTask = (task: Task): boolean =>
    task.code?.coding?.some(({ system, code }) => system === AKASHIC_TASK_TYPE_SYSTEM && code === 'diagnostic-order') ?? false;

export const isDeskTaskStatusUnconfirmed = (task: Task): boolean =>
    !task.status && isDiagnosticOrderTask(task) && (task._status?.extension?.some(
        extension => extension.url === statusAbsent.url && extension.valueCode === statusAbsent.valueCode,
    ) ?? false);

export function unconfirmDeskTaskStatus(task: Task): Task {
    const unconfirmed = { ...task, _status: { extension: [statusAbsent] } };
    delete (unconfirmed as Partial<Task>).status;
    return unconfirmed;
}

export function matchesDeskDiagnosticRelease(event: unknown, task: Task): boolean {
    const key = (event as { data?: { deskTaskKey?: unknown } })?.data?.deskTaskKey;
    return typeof key === 'string' && /^[A-Za-z0-9_-]{43}$/.test(key) && isDiagnosticOrderTask(task)
        && (task.extension?.some(extension => extension.url === RELEASE_KEY_URL && extension.valueString === key) ?? false);
}
