import { useCallback, useRef } from 'react';
import { holdGeneration, viewerEpoch, writtenSince } from '../utils/writeThroughHold';

/** Share only concurrent searches that use the same default transport for the same patient. */
export function useInFlightPatientSearch<T, Subject extends { id?: string }>(
    resourceType: string,
    read: (patient: Subject) => Promise<T>,
) {
    const pending = useRef(new Map<string, {
        viewer: number;
        generation: number;
        read: typeof read;
        startedAt: number;
        result: Promise<T>;
    }>());

    return useCallback(async (patient: Subject): Promise<T> => {
        if (!patient.id) return read(patient);
        const patientId = patient.id;
        const searches = pending.current;
        const viewer = viewerEpoch();
        const generation = holdGeneration(resourceType);
        const existing = searches.get(patientId);
        if (existing?.viewer === viewer && existing.generation === generation && existing.read === read
            && !writtenSince(resourceType, existing.startedAt)) return existing.result;

        const startedAt = Date.now();
        const result = read(patient);
        searches.set(patientId, { viewer, generation, read, startedAt, result });
        try {
            return await result;
        } finally {
            if (searches.get(patientId)?.result === result) searches.delete(patientId);
        }
    }, [read, resourceType]);
}
