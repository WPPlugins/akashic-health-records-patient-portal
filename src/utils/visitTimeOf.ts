import type { RecordEvent } from './patientRecordStream';

// Several visits can fall on one day with the same clinician; the time is what tells them apart.
export const visitTimeOf = (event: Pick<RecordEvent, 'kind' | 'when'>): string | undefined => {
    if (event.kind !== 'visit' || !event.when || !event.when.includes('T')) return undefined;
    const at = new Date(event.when);
    return Number.isNaN(at.getTime()) ? undefined : at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};
