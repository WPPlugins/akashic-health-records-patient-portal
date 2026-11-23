import type { MedicationRequest } from 'fhir/r4';
import { isFromAnotherHealthSystem } from './personalRecordSource';

const sourceFields = new Set(['id', 'resourceType', 'subject', 'identifier', 'extension', 'meta', 'requester', 'recorder']);
const wasEdited = (value: unknown): boolean => value === true || (value !== null && typeof value === 'object'
    && Object.values(value).some(wasEdited));

export const medicationRequestEdit = (
    original: MedicationRequest,
    transformed: MedicationRequest,
    dirtyFields: Record<string, unknown>,
): MedicationRequest => {
    if (!isFromAnotherHealthSystem(original)) return { id: original.id, ...transformed };

    // Keep untouched source fields out of the native form's lossy round trip.
    const changes = Object.fromEntries(Object.entries(dirtyFields)
        .filter(([field, dirty]) => wasEdited(dirty) && !sourceFields.has(field)
            && (field in original || field in transformed))
        .map(([field]) => [field, transformed[field as keyof MedicationRequest]]));
    return { ...original, ...changes };
};
