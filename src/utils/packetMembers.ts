import type { Task } from "fhir/r4";

/** A packet member Task is named `<assignment>-m<n>`, so a member row is known by its id alone. */
export const packetOfTask = (task: Task): string | undefined => /^(qpa-[0-9a-f]{40})-m[0-9]{1,2}$/.exec(task.id ?? "")?.[1];

/** The packet's own assignment Task carries the assignment id itself. */
export const isPacketAssignmentTask = (task: Task): boolean => /^qpa-[0-9a-f]{40}$/.test(task.id ?? "");
