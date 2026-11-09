/**
 * Whether a path segment is an identifier rather than a word: a UUID, a long hex hash, a number, or a hash behind a
 * short prefix such as an imported record's `psm-<hash>`. A title made from one is the id read aloud.
 */
export const isOpaqueSegment = (segment: string): boolean =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment) ||
    /^[0-9a-f]{16,}$/i.test(segment) ||
    /^[a-z]{2,8}-[0-9a-f]{16,}$/i.test(segment) ||
    /^\d+$/.test(segment);
