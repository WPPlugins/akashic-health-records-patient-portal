import type { Task } from 'fhir/r4';
import { AKASHIC_TASK_TYPE_SYSTEM } from './referralQueue';
import { packetOfTask } from './packetMembers';

/**
 * The name a practice gave a task, carried in code.text. Tasks without one fall back to the type's
 * own label there ("Custom task"), which is not a name, so it reads as absent.
 */
export const taskName = (task: Task): string | undefined => {
    const text = task.code?.text?.trim();
    if (!text) return undefined;
    const typeLabel = task.code?.coding?.find((coding) => coding.system === AKASHIC_TASK_TYPE_SYSTEM)?.display;
    return text === typeLabel ? undefined : text;
};

/**
 * A patient's task as it is named on every list: a packet's form under its packet's name, as My Tasks groups it,
 * and any other task by its own name.
 */
export const patientTaskTitle = (task: Task, tasks: Task[]): string => {
    const own = taskName(task) || task.description?.trim() || task.code?.text?.trim() || 'Something to complete';
    const packetId = packetOfTask(task);
    const packet = packetId ? tasks.find((each) => each.id === packetId) : undefined;
    const packetTitle = packet ? taskName(packet) || packet.description?.trim() : undefined;
    return packetTitle ? `${packetTitle}: ${own.replace(/^Complete questionnaire:\s*/i, '')}` : own;
};
