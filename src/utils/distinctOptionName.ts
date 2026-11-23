import type { Condition, FhirResource } from 'fhir/r4';
import { formatDate, formatDateTime } from './dateUtils';
import { visitLine } from './visitLine';

type Detail = (condition: Condition) => string | undefined;
type Refinement = 'started' | 'recorded' | 'changed';
type Label = { name: string; visit?: string } & Partial<Record<Refinement, string>>;

const SEPARATOR = ' ' + String.fromCharCode(0xb7) + ' ';
const RECORDED = 'Recorded ';

const started = (c: Condition) => c.onsetString
    || (c.onsetPeriod?.start ? formatDate(c.onsetPeriod.start) : undefined)
    || (c.onsetAge?.value !== undefined ? 'age ' + c.onsetAge.value : undefined);

const visit: Detail = (c) => (c.encounter?.display ? visitLine(c.encounter.display) : undefined);

// After the visit, in order of what helps a clinician most. An onset date is already part of the name.
const REFINEMENTS: { part: Refinement; detail: Detail }[] = [
    { part: 'started', detail: (c) => (started(c) ? 'Started ' + started(c) : undefined) },
    { part: 'recorded', detail: (c) => (c.recordedDate ? RECORDED + formatDate(c.recordedDate) : undefined) },
    { part: 'recorded', detail: (c) => (c.recordedDate ? RECORDED + formatDateTime(c.recordedDate) : undefined) },
    { part: 'changed', detail: (c) => (c.meta?.lastUpdated ? 'Last changed ' + formatDateTime(c.meta.lastUpdated) : undefined) },
];

const groupsOf = <T,>(items: T[], key: (item: T) => string) => {
    const groups = new Map<string, T[]>();
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
    return [...groups.values()];
};

// Same-name conditions read alike in a picker. Each keeps its linked visit; entries that still match gain the
// next detail that tells them apart, and a count is added only to those that remain identical.
export const distinctOptionName = (
    resource: FhirResource, all: readonly FhirResource[], nameOf: (resource: FhirResource) => string,
): string => {
    const name = nameOf(resource);
    if (resource?.resourceType !== 'Condition') return name;
    const twins = all.filter((other): other is Condition => other.resourceType === 'Condition' && nameOf(other) === name);
    if (twins.length < 2) return name;
    const labels = new Map<Condition, Label>(twins.map((c) => [c, { name, visit: visit(c) }]));
    const text = (c: Condition) => {
        const label = labels.get(c) as Label;
        return [label.name, label.visit, label.started, label.recorded, label.changed].filter(Boolean).join(SEPARATOR);
    };
    for (const { part, detail } of REFINEMENTS) {
        for (const group of groupsOf(twins, text).filter((g) => g.length > 1)) {
            if (new Set(group.map((c) => detail(c) ?? '')).size < 2) continue;
            for (const c of group) {
                const value = detail(c);
                if (value) (labels.get(c) as Label)[part] = value;
            }
        }
    }
    const alike = twins.filter((c) => text(c) === text(resource));
    return alike.length === 1 ? text(resource) : text(resource) + SEPARATOR + (alike.indexOf(resource) + 1) + ' of ' + alike.length;
};
