import { useEffect, useSyncExternalStore } from 'react';
import type { EncounterNotesApi } from './EncounterNotesContext';

export function hasSavedVisitNote(notes: EncounterNotesApi, patientId?: string, encounterId?: string): boolean {
    if (!patientId || !encounterId) return false;
    const entry = notes.getEntry(encounterId);
    const note = entry?.note;
    return Boolean(entry?.loaded && !entry.loadFailed && note?.id && note.summary?.trim()
        && (note.status === 'in-progress' || note.status === 'completed')
        && note.subject?.reference === `Patient/${patientId}`
        && note.encounter?.reference === `Encounter/${encounterId}`);
}

const noSubscription = () => () => {};

export function useSavedVisitNote(notes: EncounterNotesApi, patientId?: string, encounterId?: string): boolean {
    const { ensureLoaded } = notes;
    useEffect(() => {
        if (patientId && encounterId) {
            void ensureLoaded({ resourceType: 'Patient', id: patientId }, encounterId);
        }
    }, [ensureLoaded, patientId, encounterId]);
    return useSyncExternalStore(
        patientId && encounterId ? notes.subscribeSavedNotes : noSubscription,
        () => hasSavedVisitNote(notes, patientId, encounterId),
    );
}
