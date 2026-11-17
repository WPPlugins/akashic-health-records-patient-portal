import type { Coding, Condition, Reference } from 'fhir/r4';
import { groupImportedCopies } from './importedCopies';
import { PERSONAL_RECORD_SOURCE } from './personalRecordSource';

const EXTERNAL_RECORD = 'https://akashichealthrecords.com/fhir/records-external';
const sourceOf = (condition: Condition): string | undefined => {
    const markers = condition.extension?.filter(entry => entry.url === PERSONAL_RECORD_SOURCE) ?? [];
    const sources = markers[0]?.extension?.filter(entry => entry.url === 'source') ?? [];
    const value = sources[0]?.valueUri;
    return markers.length === 1 && sources.length === 1 && value && /\/Condition\/[^/?#]+$/.test(value) ? value : undefined;
};
const citedSource = (reference: Reference): string | undefined => {
    if (reference.type && !['Condition', 'http://hl7.org/fhir/StructureDefinition/Condition'].includes(reference.type)) return undefined;
    if (reference.reference && reference.identifier
        && (reference.identifier.system !== EXTERNAL_RECORD || reference.identifier.value !== reference.reference)) return undefined;
    return reference.reference ?? (reference.identifier?.system === EXTERNAL_RECORD ? reference.identifier.value : undefined);
};

const codesAgree = (left: Coding[] = [], right: Coding[] = []): boolean => {
    if (![...left, ...right].every(code => code.system && code.code)) return false;
    const shared = [...new Set(left.map(code => code.system))].filter(system => right.some(code => code.system === system));
    const at = (codes: Coding[], system: string | undefined) => codes.filter(code => code.system === system)
        .map(({ display: _display, ...meaning }) => fieldKey(meaning)).sort().join('\n');
    return shared.length > 0 && shared.every(system => at(left, system) === at(right, system));
};

const withoutCitation = (evidence: Condition['evidence'], source: string): Condition['evidence'] => evidence?.flatMap(entry => {
    const detail = entry.detail?.filter(reference => {
        const plain = Object.keys(reference).every(key => ['reference', 'type', 'identifier', 'display'].includes(key))
            && Object.keys(reference.identifier ?? {}).every(key => ['system', 'value'].includes(key));
        return !plain || citedSource(reference) !== source;
    });
    if (detail?.length === entry.detail?.length) return [entry];
    const { detail: _detail, ...rest } = entry;
    return detail?.length ? [{ ...rest, detail }] : Object.keys(rest).length ? [rest] : [];
});

// Category changes where a condition is listed, not the clinical facts under the shared heading.
export const groupConditionRecords = (conditions: readonly Condition[]): Condition[][] => {
    const originals = new Map<Condition, Condition>();
    const displays = new Map<Condition, Condition>();
    const bySource = new Map<string, Condition | undefined>();
    for (const condition of conditions) {
        const { category: _category, ...display } = condition;
        displays.set(condition, display);
        const source = sourceOf(condition);
        if (source) bySource.set(source, bySource.has(source) ? undefined : condition);
    }
    const displayRecords = conditions.map(condition => {
        let display = displays.get(condition)!;
        for (const reference of condition.evidence?.flatMap(entry => entry.detail ?? []) ?? []) {
            const source = citedSource(reference);
            if (!source) continue;
            const target = bySource.get(source);
            if (!target || target === condition || !codesAgree(condition.code?.coding, target.code?.coding)) continue;
            const evidence = withoutCitation(condition.evidence, source);
            const compared: Condition = { ...display, code: { ...condition.code, coding: target.code?.coding } };
            if (evidence?.length) compared.evidence = evidence;
            else delete compared.evidence;
            // The citation proves the pair; the existing comparison still checks every other fact and source.
            if (groupImportedCopies([compared, displays.get(target)!]).length === 1) {
                display = compared;
                break;
            }
        }
        originals.set(display, condition);
        return display;
    });
    return groupImportedCopies(displayRecords).map(group => group.map(display => originals.get(display)!));
};

const fieldKey = (value: unknown): string => {
    if (Array.isArray(value)) return '[' + value.map(fieldKey).join(',') + ']';
    if (value && typeof value === 'object') {
        const fields = value as Record<string, unknown>;
        return '{' + Object.keys(fields).sort().map(key => JSON.stringify(key) + ':' + fieldKey(fields[key])).join(',') + '}';
    }
    return JSON.stringify(value) ?? 'undefined';
};

// One import supplies these rows; each original keeps its own choice and saved-copy state.
export const groupConditionCandidates = <T extends { kind: string; fields: Record<string, unknown> }>(items: readonly T[]): T[][] => {
    const groups: T[][] = [];
    const matching = new Map<string, T[]>();
    for (const item of items) {
        const key = item.kind === 'Condition' ? fieldKey(item.fields) : undefined;
        const group = key === undefined ? undefined : matching.get(key);
        if (group) {
            group.push(item);
        } else {
            const next = [item];
            groups.push(next);
            if (key !== undefined) matching.set(key, next);
        }
    }
    return groups;
};
