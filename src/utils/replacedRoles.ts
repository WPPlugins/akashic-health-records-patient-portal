import type { PractitionerRole } from 'fhir/r4';

/**
 * Saved roles keyed by the id of the role each was saved from. An authority edit can come back as a new role
 * that replaces the old one, so a list is updated by source id, and a replacement already listed is not repeated.
 */
export const replaceSavedRoles = (
    roles: PractitionerRole[],
    savedBySourceId: ReadonlyMap<string, PractitionerRole>,
): PractitionerRole[] => {
    const replacementIds = new Set([...savedBySourceId].filter(([sourceId, saved]) => saved.id && saved.id !== sourceId)
        .map(([, saved]) => saved.id as string));
    return roles
        .filter((role) => !role.id || !replacementIds.has(role.id) || savedBySourceId.has(role.id))
        .map((role) => (role.id ? savedBySourceId.get(role.id) : undefined) ?? role);
};

/** The source roles that came back under a new id, and so no longer exist as themselves. */
export const replacedSourceRoles = (
    sources: PractitionerRole[],
    savedBySourceId: ReadonlyMap<string, PractitionerRole>,
): PractitionerRole[] => sources.filter((source) => {
    const saved = source.id ? savedBySourceId.get(source.id) : undefined;
    return Boolean(saved?.id && saved.id !== source.id);
});
