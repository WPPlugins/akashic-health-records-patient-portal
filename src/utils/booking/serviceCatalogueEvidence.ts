import type { HealthcareService } from 'fhir/r4';
import { viewerEpoch, writeThroughViewer } from '../writeThroughHold';

// Per service, what this tab knows beyond its last search: one observation (a version, or deleted) and, apart from
// it, each DELETE sent whose effect is unknown. An attempt ends only on its own answer; nothing else ends it. Kept per
// API, viewer and practice for this tab session; each change is a fresh revision and each page life a fresh boot, so
// a read settles only what it read in its own boot and opening, never by comparing counters across reloads.

const KEY = 'akashic.serviceEvidence';

export type ServiceObservation = { kind: 'version'; versionId?: string; active?: boolean } | { kind: 'deleted' };

export interface ServiceEvidence {
    observation?: ServiceObservation;
    /** DELETE attempts sent from this tab whose effect is unknown. */
    attempts: string[];
}

export interface ScopeEvidence {
    boot: string;
    revision: string;
    services: Record<string, ServiceEvidence>;
}

/** What a read captured when it began: it may settle evidence only while all of it still holds. */
export interface EvidenceRead {
    boot: string;
    scope: string;
    revision: string;
    viewer: number;
    opening: unknown;
}

export class EvidenceUnavailableError extends Error {
    constructor() { super('What this tab knows about deleted services could not be read back.'); this.name = 'EvidenceUnavailableError'; }
}

const newId = (): string =>
    (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** This page life. Evidence restored under another boot is adopted with a fresh revision; it is never settled by a read from before. */
export const BOOT = newId();

export const evidenceScope = (practiceId: string, api: string): string => `${api}|${writeThroughViewer() ?? ''}|${practiceId}`;

type Store = Record<string, ScopeEvidence>;

const readStore = (): Store => {
    let raw: string | null;
    try {
        raw = sessionStorage.getItem(KEY);
    } catch {
        throw new EvidenceUnavailableError();
    }
    if (raw === null) return {};
    try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
        return parsed as Store;
    } catch {
        throw new EvidenceUnavailableError();
    }
};

const listeners = new Set<() => void>();
export const onEvidenceChange = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

/** The scope's evidence as kept now; evidence from an earlier page life is adopted under this boot first. */
export const evidenceFor = (scope: string): ScopeEvidence => {
    const store = readStore();
    const kept = store[scope];
    if (kept && kept.boot === BOOT) return kept;
    const adopted: ScopeEvidence = { boot: BOOT, revision: newId(), services: kept?.services ?? {} };
    if (kept) persist({ ...store, [scope]: adopted });
    return adopted;
};

const persist = (store: Store) => {
    // A failure here is thrown: nothing that depends on this record goes ahead without it.
    sessionStorage.setItem(KEY, JSON.stringify(store));
};

/** One change, merged into the latest kept evidence, under a fresh revision. */
const change = (scope: string, edit: (services: Record<string, ServiceEvidence>) => Record<string, ServiceEvidence>): ScopeEvidence => {
    const current = evidenceFor(scope);
    const next: ScopeEvidence = { boot: BOOT, revision: newId(), services: edit({ ...current.services }) };
    persist({ ...readStore(), [scope]: next });
    listeners.forEach((listener) => listener());
    return next;
};

const tidy = (services: Record<string, ServiceEvidence>, id: string, entry: ServiceEvidence) => {
    if (!entry.observation && entry.attempts.length === 0) delete services[id];
    else services[id] = entry;
    return services;
};

const entryOf = (services: Record<string, ServiceEvidence>, id: string): ServiceEvidence => {
    const kept = services[id];
    return kept ? { ...kept, attempts: [...kept.attempts] } : { attempts: [] };
};

/** Writes the attempt down before its request may leave; throws, and nothing is sent, if it cannot be kept. */
export const beginDeleteAttempt = (scope: string, id: string): string => {
    const attempt = newId();
    change(scope, (services) => {
        const entry = entryOf(services, id);
        entry.attempts.push(attempt);
        return tidy(services, id, entry);
    });
    return attempt;
};

/** That attempt was never sent, or was refused before it could act: it alone ends. */
export const endUnsentAttempt = (scope: string, id: string, attempt: string): void => {
    change(scope, (services) => {
        const entry = entryOf(services, id);
        entry.attempts = entry.attempts.filter((each) => each !== attempt);
        return tidy(services, id, entry);
    });
};

/** That attempt answered that the service is gone: it ends, and the service is known deleted now. Other attempts stay. */
export const endDeletedAttempt = (scope: string, id: string, attempt: string): void => {
    change(scope, (services) => {
        const entry = entryOf(services, id);
        entry.attempts = entry.attempts.filter((each) => each !== attempt);
        entry.observation = { kind: 'deleted' };
        return tidy(services, id, entry);
    });
};

/** A change seen as it happened (an event, an own save): the service's current state, never an end to an attempt. */
export const observe = (scope: string, id: string, observation: ServiceObservation): void => {
    change(scope, (services) => {
        const entry = entryOf(services, id);
        entry.observation = observation;
        return tidy(services, id, entry);
    });
};

export const beginRead = (scope: string, opening: unknown): EvidenceRead =>
    ({ boot: BOOT, scope, revision: evidenceFor(scope).revision, viewer: viewerEpoch(), opening });

const stillOwns = (read: EvidenceRead, opening: unknown): boolean => {
    if (read.boot !== BOOT || read.viewer !== viewerEpoch() || read.opening !== opening) return false;
    const current = readStore()[read.scope];
    return current?.boot === BOOT && current.revision === read.revision;
};

/**
 * A whole search that began under `read`: each observation it agrees with is settled. A deleted service agrees when
 * the search does not hold it; a known version only when the search holds that same version in the same state, since
 * version ids are opaque and a differing or missing one proves no order. Attempts are never touched.
 */
export const settleFromSearch = (read: EvidenceRead, opening: unknown, found: HealthcareService[]): boolean => {
    if (!stillOwns(read, opening)) return false;
    const byId = new Map(found.filter((each) => each.id).map((each) => [each.id as string, each]));
    const current = evidenceFor(read.scope);
    const agreed = Object.entries(current.services).filter(([id, entry]) => {
        const seen = entry.observation;
        if (!seen) return false;
        const copy = byId.get(id);
        if (seen.kind === 'deleted') return !copy;
        return Boolean(copy) && Boolean(seen.versionId) && copy!.meta?.versionId === seen.versionId
            && (seen.active === undefined || (copy!.active !== false) === seen.active);
    }).map(([id]) => id);
    if (agreed.length === 0) return true;
    change(read.scope, (services) => {
        for (const id of agreed) {
            const entry = entryOf(services, id);
            delete entry.observation;
            tidy(services, id, entry);
        }
        return services;
    });
    return true;
};

/** An exact read that began under `read` found the service absent: it is known deleted now. Attempts stay owed. */
export const settleAbsentFromExact = (read: EvidenceRead, opening: unknown, id: string): boolean => {
    if (!stillOwns(read, opening)) return false;
    observe(read.scope, id, { kind: 'deleted' });
    return true;
};
