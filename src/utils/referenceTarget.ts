/** The id and edition a local reference names: "Observation/a/_history/2" is a at edition 2; "Observation/a" is a. */
export const referenceTarget = (reference: string | undefined, type: string): { id: string; version?: string } | undefined => {
    const match = reference?.match(new RegExp(`(?:^|/)${type}/([^/]+)(?:/_history/([^/]+))?$`));
    return match ? { id: match[1], ...(match[2] ? { version: match[2] } : {}) } : undefined;
};

type Held = { id?: string; meta?: { versionId?: string } };

/** Is the resource the one named? A named edition matches only that edition when the held one is known. */
export const isTargetOf = (target: { id: string; version?: string } | undefined, resource: Held): boolean =>
    Boolean(target && resource.id && target.id === resource.id
        && (!target.version || !resource.meta?.versionId || target.version === resource.meta.versionId));

export const pointsAt = (reference: string | undefined, type: string, resource: Held): boolean =>
    isTargetOf(referenceTarget(reference, type), resource);

/** Which of many references name a resource, read once: for joining a long list without parsing per pair. */
export const targetIndex = (references: readonly (string | undefined)[], type: string) => {
    const byId = new Map<string, { id: string; version?: string }[]>();
    for (const reference of references) {
        const target = referenceTarget(reference, type);
        if (target) byId.set(target.id, [...(byId.get(target.id) ?? []), target]);
    }
    return (resource: Held) => Boolean(resource.id && byId.get(resource.id)?.some((target) => isTargetOf(target, resource)));
};
