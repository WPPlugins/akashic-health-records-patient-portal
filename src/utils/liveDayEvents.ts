import type { Appointment, Encounter } from 'fhir/r4';
import { isArchived } from './archivedResource';
import { visitState } from './visitState';
import { compareVersions, newestById } from './writeThroughHold';

export const DAY_EVENT_TYPES = [
    'com.akashichealthrecords.fhir.appointment.created',
    'com.akashichealthrecords.fhir.appointment.updated',
    'com.akashichealthrecords.fhir.appointment.deleted',
    'com.akashichealthrecords.fhir.encounter.created',
    'com.akashichealthrecords.fhir.encounter.updated',
    'com.akashichealthrecords.fhir.encounter.deleted',
] as const;

export type DayEvent =
    | { kind: 'appointment'; removed: boolean; resource: Appointment }
    | { kind: 'encounter'; removed: boolean; resource: Encounter };

type Resource = { resourceType?: string; id?: string };

/** The payload's resource of this type: sent bare (Encounter) or inside a Bundle with its Slot (Appointment). */
const resourceIn = (data: unknown, resourceType: string): Resource | undefined => {
    const payload = data as (Resource & { entry?: Array<{ resource?: Resource }> }) | undefined;
    if (payload?.resourceType === resourceType) return payload;
    if (payload?.resourceType !== 'Bundle') return undefined;
    return (payload.entry ?? []).find((entry) => entry.resource?.resourceType === resourceType)?.resource;
};

/** Reads a broadcast CloudEvent; undefined for anything the day boards do not show or a payload without an id. */
export const readDayEvent = (cloudEvent: { type?: string; data?: unknown } | undefined): DayEvent | undefined => {
    const match = /^com\.akashichealthrecords\.fhir\.(appointment|encounter)\.(created|updated|deleted)$/.exec(cloudEvent?.type ?? '');
    if (!match) return undefined;
    const resource = resourceIn(cloudEvent?.data, match[1] === 'appointment' ? 'Appointment' : 'Encounter');
    if (!resource?.id) return undefined;
    const removed = match[2] === 'deleted' || isArchived(resource);
    return match[1] === 'appointment'
        ? { kind: 'appointment', removed, resource: resource as Appointment }
        : { kind: 'encounter', removed, resource: resource as Encounter };
};

/** The list with `item` replacing its id, added when `keep` and absent, or dropped when not `keep`. */
export const applyById = <T extends { id?: string }>(list: readonly T[], item: T, keep: boolean): T[] => {
    const rest = list.filter((entry) => entry.id !== item.id);
    if (!keep) return rest.length === list.length ? (list as T[]) : rest;
    return list.some((entry) => entry.id === item.id)
        ? list.map((entry) => (entry.id === item.id ? item : entry))
        : [...list, item];
};

/** The last appointment revision known to this board. A sequence marks a live write still awaiting a read. */
export interface DayBooking { item: Appointment; removed: boolean; seq?: number }

const ended = (item: Appointment): boolean => visitState(item.status) === 'ended';

/** A booking can only be revived by a revision known to be newer than its cancellation or removal. */
export const keepsKnownBooking = (known: DayBooking, proposed: Appointment, removed: boolean): boolean => {
    const version = compareVersions(proposed, known.item);
    if (version === -1) return true;
    return version !== 1 && !removed && (known.removed || (ended(known.item) && !ended(proposed)));
};

/** Apply a live visit to a displayed list only if it can supersede the copy already shown. */
export const applyAppointmentEvent = (current: Appointment[], appointment: Appointment, removed = false): Appointment[] => {
    const known = current.find((item) => item.id === appointment.id);
    if (known && keepsKnownBooking({ item: known, removed: false }, appointment, removed)) return current;
    return applyById(current, appointment, !removed);
};

/** Reconcile a completed read with newer revisions and writes seen while it was pending. */
export const withLaterWrites = (
    read: readonly Appointment[],
    known: Map<string, DayBooking>,
    readStartedAt: number,
    admit: (item: Appointment) => boolean,
): Appointment[] => {
    const seen = new Set<string>();
    const list: Appointment[] = [];
    for (const item of newestById(read)) {
        const id = item.id;
        const previous = id ? known.get(id) : undefined;
        const removed = isArchived(item);
        const unconfirmed = previous && (previous.seq ?? 0) > readStartedAt
            && compareVersions(item, previous.item) === undefined;
        if (id) seen.add(id);
        if (previous && (keepsKnownBooking(previous, item, removed) || unconfirmed)) {
            if (!previous.removed && admit(previous.item)) list.push(previous.item);
        } else {
            const belongs = admit(item);
            if (id && (previous || belongs)) known.set(id, { item, removed });
            if (!removed && belongs) list.push(item);
        }
    }
    for (const [id, write] of known) {
        // Omitting a booking does not confirm a cancellation. Keep it available to suppress linked encounters.
        if (seen.has(id) || write.removed || !admit(write.item)) continue;
        if (ended(write.item) || (write.seq ?? 0) > readStartedAt) list.push(write.item);
    }
    return list;
};

/** Whether an encounter belongs on a board showing these appointments (or is already on it). */
export const encounterBelongsToDay = (
    encounter: Encounter,
    appointmentIds: ReadonlySet<string>,
    shown: readonly Encounter[],
): boolean =>
    shown.some((entry) => entry.id === encounter.id) ||
    (encounter.appointment ?? []).some((ref) => appointmentIds.has(ref.reference?.split('/').pop() ?? ''));

/** A fallback read for a missed event; the socket carries the day between reads. */
export const DAY_FALLBACK_READ_MS = 5 * 60_000;
