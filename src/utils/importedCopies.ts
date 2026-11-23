import { PERSONAL_RECORD_SOURCE, personalSourceMarkers } from './personalRecordSource';
import { SHARE_ORIGIN_EVIDENCE_URL } from './selfReportedSource';

// What names one stored copy rather than says anything about the patient: every imported record has its own.
const COPY_FIELDS = new Set(['id', 'meta', 'identifier']);
// The import marker and the share evidence name the copy's own source record and when it was written.
const COPY_EXTENSIONS = new Set([PERSONAL_RECORD_SOURCE, SHARE_ORIGIN_EVIDENCE_URL]);
const object = (value: unknown): Record<string, unknown> | undefined =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const stable = (value: unknown): string => Array.isArray(value) ? '[' + value.map(stable).join(',') + ']'
    : object(value) ? '{' + Object.keys(value as object).sort().map(key => JSON.stringify(key) + ':' + stable((value as Record<string, unknown>)[key])).join(',') + '}'
        : JSON.stringify(value) ?? 'null';

/** The health system an imported record came from: its source address without the record's own type and id. */
const sourceSystem = (resource: unknown): string | undefined => {
    const markers = personalSourceMarkers(resource);
    if (markers.length !== 1) return undefined;
    const inner = object(markers[0])?.extension;
    const source = (Array.isArray(inner) ? inner : []).map(object).find(entry => entry?.url === 'source');
    const address = typeof source?.valueUri === 'string' ? source.valueUri : typeof source?.valueString === 'string' ? source.valueString : undefined;
    const base = address?.replace(/\/[A-Za-z]+\/[^/]+$/, '');
    return base && base !== address ? base : undefined;
};

/** Two imported records are copies only when every fact in them is the same and they came from the same health system. */
const copyKey = (resource: unknown): string | undefined => {
    const system = sourceSystem(resource);
    const row = object(resource);
    if (!system || !row) return undefined;
    const facts = Object.fromEntries(Object.entries(row).filter(([key]) => !COPY_FIELDS.has(key)).map(([key, value]) => key === 'extension' && Array.isArray(value)
        ? [key, value.filter(entry => !COPY_EXTENSIONS.has(String(object(entry)?.url)))] : [key, value]));
    return system + '\n' + stable(facts);
};

/**
 * The list grouped for display only: exact imported copies share one row, in the order the first copy came. Nothing is
 * merged or dropped, and a record written here, or one whose source cannot be read, always stands alone.
 */
export const groupImportedCopies = <T,>(resources: readonly T[]): T[][] => {
    const groups: T[][] = [];
    const byKey = new Map<string, T[]>();
    for (const resource of resources) {
        const key = copyKey(resource);
        const group = key ? byKey.get(key) : undefined;
        if (group) { group.push(resource); continue; }
        const fresh = [resource];
        if (key) byKey.set(key, fresh);
        groups.push(fresh);
    }
    return groups;
};
