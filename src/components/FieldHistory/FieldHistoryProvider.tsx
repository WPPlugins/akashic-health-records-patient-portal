import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode } from 'react';
import { buildFieldTimeline } from '../../utils/fieldHistory/buildFieldTimeline';
import { demographicTimeline } from '../../utils/fieldHistory/demographicTimeline';
import type { FieldTimeline } from '../../utils/fieldHistory/buildFieldTimeline';
import { correlateMyHistory, correlateProvenance } from '../../utils/fieldHistory/correlateProvenance';
import type { MyHistoryEvent } from '../../utils/history/collapseHistory';
import { useFieldHistoryFetch } from '../../utils/fieldHistory/useFieldHistoryFetch';
import { readRecordCreation } from '../../utils/fieldHistory/recordCreation';
import type { RecordCreation } from '../../utils/fieldHistory/recordCreation';
import type { ResourceHistoryFetchResult } from '../../utils/fieldHistory/useFieldHistoryFetch';
import { isPermanentDenial } from '../../utils/fetchFailureMessage';

/** How many `_history`+`Provenance` fetches (Task 4) run concurrently during `activate()`. */
const CONCURRENCY_LIMIT = 6;

function resourceKey(resourceType: string, id: string): string {
    return `${resourceType}/${id}`;
}


/**
 * Runs `worker` over `items` with at most `limit` in flight at once. A fixed-size pool of
 * "runners" each pull the next unclaimed item off the shared cursor until the list is exhausted --
 * standard bounded-concurrency pattern, no external dependency.
 */
async function runWithConcurrencyLimit<T>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<void>
): Promise<void> {
    let cursor = 0;

    async function runNext(): Promise<void> {
        const index = cursor++;
        if (index >= items.length) {
            return;
        }
        await worker(items[index]);
        return runNext();
    }

    const poolSize = Math.min(limit, items.length);
    await Promise.all(Array.from({ length: poolSize }, () => runNext()));
}

export interface FieldHistoryContextValue {
    isActive: boolean;
    loading: boolean;
    /** Fetches history for every currently-registered resource (bounded concurrency), then goes active. Fire-and-forget. */
    activate: () => void;
    deactivate: () => void;
    /** Idempotent: registering the same resourceType/id again is a no-op. Never churns a render. */
    register: (resourceType: string, id: string) => void;
    /** After a save while history shows: re-reads the saved field until its edit lands. Returns a cancel. */
    refresh: (resourceType: string, id: string, path?: string) => () => void;
    /** True only when every registered resource was read and has its initial version. */
    nothingEverEdited: boolean;
    /** Who created each registered resource, set only when nothing was ever edited. */
    creations: RecordCreation[];
    /** True when every registered resource history was read during the latest activation. */
    historyComplete: boolean;
    /** Bound fields on screen, and how many of them have changed, while history shows. */
    shownFields: { count: number; changed: number };
    /** A bound field reports itself while mounted; returns its removal. */
    reportShownField: (key: string, changed: boolean) => () => void;
    /** True when no registered resource history could be read during the latest activation. */
    historyUnavailable: boolean;
    /** True when every one of those failed reads was refused rather than broken. */
    historyRefused: boolean;
    /** True when a registered resource showed only this practice's verified edits. */
    verifiedOnly?: boolean;
    /** Null when not active, when the resource hasn't been fetched, or when the field never changed. */
    getFieldHistory: (
        resourceType: string,
        id: string,
        path: string,
        label: string
    ) => FieldTimeline | null;
}

/**
 * Safe no-op default so `useFieldHistory()` NEVER throws when called with no `FieldHistoryProvider`
 * above it. `renderField` (Task 6) calls this hook at 752 existing call sites that have no provider
 * yet -- a throwing `useContext` guard (the pattern most other service contexts in this codebase
 * use, e.g. `useCareViewAnchorServiceContext`) would crash every one of them. Passing this object
 * directly as `createContext`'s default (rather than `undefined`) makes "no provider" behave
 * exactly like "provider present but inactive": every field query returns null, activate/deactivate/
 * register are inert.
 */
const DEFAULT_FIELD_HISTORY_CONTEXT: FieldHistoryContextValue = {
    isActive: false,
    loading: false,
    nothingEverEdited: false,
    creations: [],
    historyUnavailable: false,
    historyRefused: false,
    historyComplete: false,
    shownFields: { count: 0, changed: 0 },
    reportShownField: () => () => {},
    activate: () => {},
    deactivate: () => {},
    register: () => {},
    refresh: () => () => {},
    getFieldHistory: () => null,
};

const FieldHistoryContext = createContext<FieldHistoryContextValue>(
    DEFAULT_FIELD_HISTORY_CONTEXT
);

export function useFieldHistory(): FieldHistoryContextValue {
    return useContext(FieldHistoryContext);
}

export interface FieldHistoryScopeValue {
    resourceType: string;
    id?: string;
}

/** Absent (no `FieldHistoryScope` ancestor) is a real, expected state -- callers must handle `null`. */
const FieldHistoryScopeContext = createContext<FieldHistoryScopeValue | null>(null);

export function useFieldHistoryScope(): FieldHistoryScopeValue | null {
    return useContext(FieldHistoryScopeContext);
}

/**
 * Registers `resourceType`/`id` with the nearest `FieldHistoryProvider` on mount (and again
 * whenever `resourceType`/`id` change). A missing/empty `id` (e.g. an unsaved, not-yet-created
 * record) is a deliberate no-op -- there is no `_history` to fetch for a resource that doesn't
 * exist yet. Registration only ever adds; there is no unregister -- `register` is idempotent by
 * design (a re-mount or a second scope for the same resource costs nothing), and a provider is
 * expected to be scoped to the view it fetches history for, not mounted for the lifetime of the
 * whole app.
 */
export function useRegisterFieldHistoryResource(resourceType: string, id?: string): void {
    const { register } = useFieldHistory();

    useEffect(() => {
        if (!id) {
            return;
        }
        register(resourceType, id);
    }, [register, resourceType, id]);
}

/**
 * Supplies `{ resourceType, id }` to descendants (so `renderField`/Task 6 knows which resource a
 * field path belongs to) and registers that resource with the enclosing `FieldHistoryProvider`.
 */
export const FieldHistoryScope: React.FC<{
    resourceType: string;
    id?: string;
    children: ReactNode;
}> = ({ resourceType, id, children }) => {
    useRegisterFieldHistoryResource(resourceType, id);

    const scopeValue = useMemo<FieldHistoryScopeValue>(
        () => ({ resourceType, id }),
        [resourceType, id]
    );

    return (
        <FieldHistoryScopeContext.Provider value={scopeValue}>
            {children}
        </FieldHistoryScopeContext.Provider>
    );
};

/**
 * The field-history feature's context provider: tracks which resources are in view (via
 * `register`), fetches their `_history`+`Provenance` on `activate()`, and answers per-field
 * timeline queries (`getFieldHistory`) built from Tasks 2/3 once active.
 *
 * Two caches, both ref-backed (no render churn from populating them):
 * - `resourceCacheRef` (`type/id` -> `{ versions, provenances }`) -- the Task 4 fetch results.
 * - `fieldCacheRef` (`type/id/path` -> `FieldTimeline | null`) -- the built-and-correlated
 * timeline per field, memoizing the Task 2 (`buildFieldTimeline`) + Task 3
 * (`correlateProvenance`) work across the many `getFieldHistory` calls a single render can make
 * (752 `renderField` call sites). Cleared on every successful `activate()` so a re-activation
 * (fresh fetch) is reflected rather than serving stale computed timelines.
 */
// When a saved field's history is re-read: soon, then wider, out to the couple of minutes it can take.
const REFRESH_DELAYS_MS = [2_000, 6_000, 15_000, 35_000, 75_000, 150_000];

/** How much history a read returned; a save adds a version, a Provenance or a verified row. */
const historySize = (entry: ResourceHistoryFetchResult | undefined): number =>
    entry ? entry.versions.length + entry.provenances.length + (entry.demographicRows?.length ?? 0) : 0;

/** How many entries one field's timeline has in a read; the whole read when no field is named. */
const fieldSize = (entry: ResourceHistoryFetchResult | undefined, path?: string): number => {
    if (!entry) return 0;
    if (!path) return historySize(entry);
    return (entry.demographicRows
        ? demographicTimeline(entry.demographicRows, path, '')
        : buildFieldTimeline(entry.versions, path, '')).entries.length;
};

export const FieldHistoryProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const { fetchResourceHistory, fetchActorFallback } = useFieldHistoryFetch();

    const registeredRef = useRef<Map<string, { resourceType: string; id: string }>>(new Map());
    const resourceCacheRef = useRef<Map<string, ResourceHistoryFetchResult>>(new Map());
    const fieldCacheRef = useRef<Map<string, FieldTimeline | null>>(new Map());
    // Fallback actors when Provenance is refused. A ref, not state: getFieldHistory reads it and
    // must not re-render the tree when it arrives.
    const myHistoryRef = useRef<MyHistoryEvent[]>([]);
    // Guards against a slow, superseded activate() (one a deactivate()/newer activate() has since
    // overtaken) re-flipping isActive/loading after the fact.
    const generationRef = useRef(0);

    const [isActive, setIsActive] = useState(false);
    const [loading, setLoading] = useState(false);
    // Set from what was actually fetched, never assumed: a resource with a single version has never
    // been edited, and one that failed to fetch is not evidence of anything either way.
    const [nothingEverEdited, setNothingEverEdited] = useState(false);
    const [historyUnavailable, setHistoryUnavailable] = useState(false);
    const [historyRefused, setHistoryRefused] = useState(false);
    const [historyComplete, setHistoryComplete] = useState(false);
    const [verifiedOnly, setVerifiedOnly] = useState(false);
    const shownRef = useRef<Map<string, boolean>>(new Map());
    const [shownFields, setShownFields] = useState({ count: 0, changed: 0 });
    const reportShownField = useCallback((key: string, changed: boolean) => {
        const recount = () => {
            const values = Array.from(shownRef.current.values());
            setShownFields({ count: values.length, changed: values.filter(Boolean).length });
        };
        shownRef.current.set(key, changed);
        recount();
        return () => {
            shownRef.current.delete(key);
            recount();
        };
    }, []);
    const [creations, setCreations] = useState<RecordCreation[]>([]);
    // Bumped when a refresh lands, so fields re-ask getFieldHistory.
    const [revision, setRevision] = useState(0);
    const refreshTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
    const isActiveRef = useRef(false);
    isActiveRef.current = isActive;
    const unmountedRef = useRef(false);
    // Set again on every setup: StrictMode runs setup, cleanup, setup on one mounted provider.
    useEffect(() => {
        unmountedRef.current = false;
        const timers = refreshTimersRef.current;
        return () => {
            unmountedRef.current = true;
            timers.forEach(clearTimeout);
            timers.clear();
        };
    }, []);

    const register = useCallback((resourceType: string, id: string) => {
        // Set on a ref, not state -- registering a resource must never trigger a re-render by
        // itself; it only matters the next time activate() runs.
        registeredRef.current.set(resourceKey(resourceType, id), { resourceType, id });
    }, []);

    const activate = useCallback(() => {
        const generation = ++generationRef.current;
        setLoading(true);
        setNothingEverEdited(false);
        setHistoryUnavailable(false);
        setHistoryRefused(false);
        setHistoryComplete(false);
        setVerifiedOnly(false);
        setCreations([]);

        const targets = Array.from(registeredRef.current.values());

        const run = async () => {
            let anyRefused = false;
            let historyReadFailed = false;
            let historyReadBroke = false;
            let successfulReads = 0;

            await runWithConcurrencyLimit(targets, CONCURRENCY_LIMIT, async ({ resourceType, id }) => {
                try {
                    const result = await fetchResourceHistory(resourceType, id);
                    resourceCacheRef.current.set(resourceKey(resourceType, id), result);
                    anyRefused = anyRefused || result.provenanceRefused;
                    successfulReads++;
                } catch (err) {
                    historyReadFailed = true;
                    // The record itself is on screen, so a 404 on its history is the server refusing
                    // it without saying so (an affiliation-only org), not a missing record.
                    const status = (err as { status?: unknown } | null | undefined)?.status;
                    if (!(typeof status === 'number' && (isPermanentDenial(status) || status === 404))) {
                        historyReadBroke = true;
                    }
                    // Isolated per-resource: one resource's _history fetch failing (e.g. a 404 on
                    // a type/gateway mismatch) must not block the rest of the pool or the overall
                    // activation -- it just leaves that resource with no cached data, so
                    // getFieldHistory degrades to null for its fields (matches Task 4's own
                    // Provenance-failure isolation philosophy).
                    console.error(
                        `Failed to load field history for ${resourceKey(resourceType, id)}:`,
                        err
                    );
                }
            });

            // Patients are refused GET /R4/Provenance by design and have my-history instead, so
            // fall back to that for the actor. One call for the whole activation, not per resource,
            // and only when something was actually refused. Isolated: a failure here just leaves
            // the overlay unable to name anyone, as before.
            // One request per refused resource, filtered to that resource.
            if (anyRefused) {
                const rows = await Promise.all(
                    targets
                        .filter(({ resourceType, id }) =>
                            resourceCacheRef.current.get(resourceKey(resourceType, id))?.provenanceRefused)
                        .map(({ resourceType, id }) => fetchActorFallback(resourceType, id)),
                );
                myHistoryRef.current = rows.flat();
            }

            if (generationRef.current !== generation) {
                // A deactivate() or a newer activate() ran while this pool was in flight --
                // discard this pass's completion rather than resurrecting isActive/loading.
                return;
            }

            // Partial, failed, or empty reads cannot establish that nothing was edited.
            const fetched = targets
                .map(({ resourceType, id }) => resourceCacheRef.current.get(resourceKey(resourceType, id)))
                .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

            const unedited = !historyReadFailed && targets.length > 0 && fetched.length === targets.length &&
                fetched.every((entry) => entry.versions.length === 1 && entry.versions[0].meta?.versionId === '1');
            setNothingEverEdited(unedited);
            // An unedited record has no change to attribute, so it names who created it instead.
            setCreations(unedited
                ? targets.flatMap(({ resourceType, id }) => {
                    const entry = resourceCacheRef.current.get(resourceKey(resourceType, id));
                    return entry ? [readRecordCreation(entry, myHistoryRef.current, resourceType, id)] : [];
                })
                : []);
            const unavailable = targets.length > 0 && historyReadFailed && successfulReads === 0;
            setHistoryUnavailable(unavailable);
            setHistoryRefused(unavailable && !historyReadBroke);
            // Verified edits alone cannot say every change is accounted for.
            const anyVerifiedOnly = fetched.some((entry) => entry.demographicRows !== undefined);
            setVerifiedOnly(anyVerifiedOnly);
            setHistoryComplete(!anyVerifiedOnly && targets.length > 0 && !historyReadFailed && fetched.length === targets.length);

            fieldCacheRef.current.clear();
            setLoading(false);
            setIsActive(true);
        };

        void run();
    }, [fetchResourceHistory, fetchActorFallback]);

    // A save's history lands late (the Provenance is written from a queue, then indexed), so the saved
    // field is re-read on a widening schedule until its own edit is attributed. Per field, so two saves
    // close together each wait for their own row; the caller cancels on unmount or a record switch.
    const refresh = useCallback((resourceType: string, id: string, path?: string) => {
        if (!isActiveRef.current || unmountedRef.current) return () => {};
        const key = resourceKey(resourceType, id);
        const chain = `${key}#${path ?? '*'}`;
        const generation = generationRef.current;
        const before = resourceCacheRef.current.get(key);
        const fieldBefore = fieldSize(before, path);
        const landed = (result: ResourceHistoryFetchResult) => {
            if (fieldSize(result, path) <= fieldBefore) return false;
            if (result.demographicRows || result.provenanceRefused) return true;
            // Each new version has its own Provenance before the edit can say who made it.
            return result.provenances.length - (before?.provenances.length ?? 0)
                >= result.versions.length - (before?.versions.length ?? 0);
        };
        let cancelled = false;
        const attempt = (index: number) => {
            refreshTimersRef.current.set(chain, setTimeout(() => {
                refreshTimersRef.current.delete(chain);
                const next = () => {
                    if (!cancelled && generationRef.current === generation && index + 1 < REFRESH_DELAYS_MS.length) attempt(index + 1);
                };
                void fetchResourceHistory(resourceType, id).then((result) => {
                    if (cancelled || generationRef.current !== generation) return;
                    if (historySize(result) > historySize(resourceCacheRef.current.get(key))) {
                        resourceCacheRef.current.set(key, result);
                        for (const cached of Array.from(fieldCacheRef.current.keys())) {
                            if (cached.startsWith(`${key}/`)) fieldCacheRef.current.delete(cached);
                        }
                        setRevision((n) => n + 1);
                    }
                    if (!landed(result)) next();
                }, next);
            }, REFRESH_DELAYS_MS[index]));
        };
        const pending = refreshTimersRef.current.get(chain);
        if (pending) clearTimeout(pending);
        attempt(0);
        return () => {
            cancelled = true;
            const timer = refreshTimersRef.current.get(chain);
            if (timer) clearTimeout(timer);
            refreshTimersRef.current.delete(chain);
        };
    }, [fetchResourceHistory]);

    const deactivate = useCallback(() => {
        generationRef.current++;
        refreshTimersRef.current.forEach(clearTimeout);
        refreshTimersRef.current.clear();
        setLoading(false);
        setIsActive(false);
        setNothingEverEdited(false);
        setHistoryUnavailable(false);
        setHistoryRefused(false);
        setHistoryComplete(false);
        setVerifiedOnly(false);
        setCreations([]);
    }, []);

    const getFieldHistory = useCallback(
        (resourceType: string, id: string, path: string, label: string): FieldTimeline | null => {
            if (!isActive) {
                return null;
            }

            const fieldCacheKey = `${resourceType}/${id}/${path}`;
            const cached = fieldCacheRef.current.get(fieldCacheKey);
            if (cached !== undefined) {
                return cached;
            }

            const resource = resourceCacheRef.current.get(resourceKey(resourceType, id));
            if (!resource) {
                // Not yet fetched (e.g. registered after the last activate()) -- no data to show.
                fieldCacheRef.current.set(fieldCacheKey, null);
                return null;
            }

            if (resource.demographicRows) {
                const verified = demographicTimeline(resource.demographicRows, path, label);
                fieldCacheRef.current.set(fieldCacheKey, verified.changed ? verified : null);
                return verified.changed ? verified : null;
            }

            const timeline = buildFieldTimeline(resource.versions, path, label);

            if (!timeline.changed) {
                fieldCacheRef.current.set(fieldCacheKey, null);
                return null;
            }

            const entries = resource.provenanceRefused
                ? correlateMyHistory(timeline.entries, myHistoryRef.current, resourceType, id)
                : correlateProvenance(
                    timeline.entries,
                    resource.provenances,
                    resource.provenanceRefused,
                );

            const correlated: FieldTimeline = { ...timeline, entries };

            fieldCacheRef.current.set(fieldCacheKey, correlated);
            return correlated;
        },
        // revision: a refreshed resource must be re-read by every field showing it.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [isActive, revision]
    );

    const value = useMemo<FieldHistoryContextValue>(
        () => ({
            isActive,
            loading,
            nothingEverEdited,
            creations,
            historyUnavailable,
            historyRefused,
            historyComplete,
            verifiedOnly,
            shownFields,
            reportShownField,
            activate,
            deactivate,
            register,
            refresh,
            getFieldHistory,
        }),
        [isActive, loading, nothingEverEdited, creations, historyUnavailable, historyRefused, historyComplete, verifiedOnly, shownFields, reportShownField, activate, deactivate, register, refresh, getFieldHistory]
    );

    return (
        <FieldHistoryContext.Provider value={value}>{children}</FieldHistoryContext.Provider>
    );
};
