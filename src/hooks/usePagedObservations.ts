import { useCallback, useEffect, useRef, useState } from 'react';
import type { Observation } from 'fhir/r4';
import { useObservationServiceContext } from '../services';
import { isArchived } from '../utils/archivedResource';
import { describeFetchFailure, isRefusedRead } from '../utils/fetchFailureMessage';
import { useSaveScope } from '../utils/saveOperation';
import { isAsOfIncomplete } from '../utils/searchTruncation';
import { laterThan } from '../utils/writeThroughHold';

type PageState = {
    owner: string;
    rows: Observation[];
    next?: string;
    loading: boolean;
    error?: string;
    moreError?: string;
    refused?: boolean;
    incomplete?: boolean;
};

const noRows: Observation[] = [];

const NAME_SEARCH_DELAY_MS = 300;

export function usePagedObservations(viewOwner: string | undefined, patientId: string | undefined, name?: string) {
    const { fetchObservationsPage } = useObservationServiceContext();
    const owner = viewOwner && JSON.stringify([viewOwner, name]);
    const scope = useSaveScope(owner);
    const [state, setState] = useState<PageState>();
    const current = state?.owner === owner ? state : undefined;
    const inFlight = useRef<ReturnType<typeof scope.start>>();
    const used = useRef(new Set<string>());

    const read = useCallback(async (cursor?: string) => {
        if (!owner || !patientId || (cursor && inFlight.current?.belongs())) return;
        if (!cursor) {
            scope.renew();
            used.current.clear();
        }
        const request = scope.start();
        inFlight.current = request;
        setState(previous => previous?.owner === owner
            ? { ...previous, loading: true, error: undefined, moreError: undefined, refused: false }
            : { owner, rows: [], loading: true });
        try {
            const bundle = await request.step(() => fetchObservationsPage(patientId, cursor, request.transport, name));
            if (cursor) used.current.add(cursor);
            const link = bundle.link?.find(each => each.relation === 'next');
            const token = link?.url ? new URL(link.url, 'https://paging.invalid').searchParams.get('page') : undefined;
            const next = token && !used.current.has(token) ? token : undefined;
            const incomplete = isAsOfIncomplete(bundle) || Boolean(link && !next);
            setState(previous => {
                const prior = cursor && previous?.owner === owner ? previous.rows : [];
                const merged = new Map(prior.map(item => [item.id, item]));
                for (const { resource } of bundle.entry ?? []) {
                    if (resource?.resourceType !== 'Observation' || !resource.id) continue;
                    const held = merged.get(resource.id);
                    if (held && laterThan(held, resource)) continue;
                    if (isArchived(resource)) merged.delete(resource.id);
                    else merged.set(resource.id, resource);
                }
                return { owner, rows: [...merged.values()], next, loading: false, incomplete: incomplete || Boolean(cursor && previous?.incomplete) };
            });
        } catch (failure) {
            if (!request.belongs()) return;
            const refused = isRefusedRead(failure);
            const message = describeFetchFailure(failure, cursor ? 'We could not load older readings' : 'We could not load readings');
            setState(previous => cursor && !refused && previous?.owner === owner
                ? { ...previous, loading: false, moreError: message }
                : { owner, rows: [], loading: false, error: message, refused });
        } finally {
            request.retire();
        }
    }, [fetchObservationsPage, name, owner, patientId, scope]);

    const refresh = useCallback(() => read(), [read]);
    const loadMore = useCallback(() => current?.next ? read(current.next) : Promise.resolve(), [current?.next, read]);
    useEffect(() => {
        if (!name) {
            void refresh();
            return;
        }
        const timer = setTimeout(() => { void refresh(); }, NAME_SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [name, refresh]);

    return {
        observationsList: current?.rows ?? noRows,
        loading: Boolean(owner && (!current || (current.loading && !current.rows.length && !current.next))),
        loadingMore: Boolean(current?.loading && current.next),
        error: current?.error,
        refused: current?.refused ?? false,
        moreError: current?.moreError,
        incomplete: current?.incomplete,
        hasMore: Boolean(current?.next),
        refresh,
        loadMore,
    };
}
