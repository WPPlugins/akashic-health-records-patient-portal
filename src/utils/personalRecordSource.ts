export const PERSONAL_RECORD_SOURCE = 'https://akashichealthrecords.com/fhir/StructureDefinition/personal-external-source';
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
/** The source markers an imported record carries; a record written here carries none. */
export const personalSourceMarkers = (resource: unknown): unknown[] => {
    const extension = object(resource)?.extension;
    return (Array.isArray(extension) ? extension : []).filter(value => object(value)?.url === PERSONAL_RECORD_SOURCE);
};
export const hasPersonalRecordSource = (resource: unknown) => personalSourceMarkers(resource).length > 0;
/** The marker a practice's import from another health system leaves on what it adds to the chart. */
export const RECORDS_IMPORT_SOURCE = 'https://akashichealthrecords.com/fhir/StructureDefinition/records-import-source';
/** Brought in from another health system, by the patient or by a practice. */
export const isFromAnotherHealthSystem = (resource: unknown) => hasPersonalRecordSource(resource)
    || ((object(resource)?.extension as unknown[] | undefined) ?? []).some(value => object(value)?.url === RECORDS_IMPORT_SOURCE);
