import {
    ReactNode,
    createContext,
    useCallback,
    useContext,
    useEffect,
    useRef,
    useState,
} from 'react';
import { environment } from '../environments/environment';
import { HttpError, useHttpService } from './HttpService';
import { authSessionId } from './authStorage';
import { useWebSocketServiceContext } from './WebSocketService';
import { useAuthServiceContext } from './AuthService';
import { isStaffOfInactivePractice } from './PracticeClosureService';
import { PRESENCE_STALE_SECONDS } from './presenceConstants';
import { useRereadOnJoinRecovery } from '../hooks/useRereadOnJoinRecovery';

type PresenceResponse = { online: string[] };

interface PresenceContextType {
    isOnline: (reference: string) => boolean;
    onlineReferences: Set<string>;
}

const EMPTY_PRESENCE = new Set<string>();
const PresenceServiceContext = createContext<(PresenceContextType & { observe: () => () => void }) | undefined>(undefined);

export const PresenceServiceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const { get } = useHttpService();
    const { subscribe, unsubscribe, isConnected } = useWebSocketServiceContext();
    const { currentUser, currentOrganization, joinRecovery } = useAuthServiceContext();
    const [observers, setObservers] = useState(0);
    const [roster, setRoster] = useState<{ scope: string; online: Set<string> }>();
    const observe = useCallback(() => {
        setObservers(count => count + 1);
        return () => setObservers(count => count - 1);
    }, []);

    // useHttpService returns a fresh `get` each render; hold it in a ref so `refresh`
    // stays stable and the seed/poll effect doesn't re-fire on every render.
    const getRef = useRef(get);
    getRef.current = get;

    // /presence is authenticated. If it fires without a session (e.g. on the /login page - this
    // provider wraps the whole app), getValidToken() refreshAccessToken() logout()
    // window.location.reload(), which re-mounts this provider and loops the login page forever.
    // Gate every fetch on an established session; a ref keeps `refresh` stable for the poll effect.
    // A closed practice refuses its staff this read, so it is not made at all.
    const sessionUserId = isStaffOfInactivePractice(currentUser, currentOrganization) ? undefined : currentUser?.fhir?.id;
    // Presence is a practice's own list, read by the practice the request names; a patient with no practice has none.
    // The sign-in is part of the scope: a new one, even by the same person, is asked again; a record update is not.
    const scope = observers > 0 && sessionUserId && currentOrganization?.id
        ? `${authSessionId() ?? ''}|${sessionUserId}|${currentOrganization.id}` : undefined;
    const scopeRef = useRef(scope);
    scopeRef.current = scope;
    const previousRead = useRef<{ scope: string | undefined; connected: boolean }>({ scope: undefined, connected: false });
    // Each sign-in, practice and confirmed join starts a new generation of reads. A refusal stops only its own
    // generation, and an answer or refusal from an older one changes nothing: its request is cancelled.
    const generation = useRef({ count: 0, cancel: new AbortController() });
    const refusedGeneration = useRef<number | undefined>(undefined);
    const pendingRead = useRef<{ scope: string; changes: Map<string, boolean> }>();
    const nextGeneration = useCallback(() => {
        generation.current.cancel.abort();
        pendingRead.current = undefined;
        generation.current = { count: generation.current.count + 1, cancel: new AbortController() };
    }, []);

    const refresh = useCallback(async () => {
        const { count, cancel } = generation.current;
        const askedUnder = scopeRef.current;
        if (!askedUnder || refusedGeneration.current === count) {
            return;
        }
        const read = { scope: askedUnder, changes: new Map<string, boolean>() };
        pendingRead.current = read;
        const isCurrent = () => pendingRead.current === read && scopeRef.current === askedUnder && !cancel.signal.aborted;
        try {
            const res = await getRef.current<PresenceResponse>(`${environment.apiUrl}/presence`, { signal: cancel.signal });
            if (!isCurrent()) return;
            const online = new Set(res.online ?? []);
            // Keep socket events that arrived after this snapshot started.
            for (const [reference, present] of read.changes) {
                if (present) online.add(reference);
                else online.delete(reference);
            }
            setRoster({ scope: askedUnder, online });
        } catch (error) {
            if (!isCurrent()) return;
            if (error instanceof HttpError && error.status === 403) {
                refusedGeneration.current = count;
                return;
            }
            // Best-effort: keep the last known set; the next interval retries.
            console.error('Failed to fetch presence:', error);
        } finally {
            if (pendingRead.current === read) pendingRead.current = undefined;
        }
    }, []);

    // Seed when indicators are shown. A reconnect also re-seeds an observed roster.
    useEffect(() => {
        const previous = previousRead.current;
        const scopeChanged = previous.scope !== scope || generation.current.cancel.signal.aborted;
        previousRead.current = { scope, connected: isConnected };
        if (scopeChanged) {
            nextGeneration();
            setRoster(previousRoster => previousRoster?.scope === scope ? previousRoster : undefined);
        }
        if (scope && (scopeChanged || (isConnected && !previous.connected))) void refresh();
    }, [refresh, nextGeneration, scope, isConnected]);
    useEffect(() => () => generation.current.cancel.abort(), []);

    // Poll only while the socket is down: a connected socket carries every presence change.
    useEffect(() => {
        if (!scope || isConnected) {
            return;
        }
        const interval = window.setInterval(() => {
            void refresh();
        }, PRESENCE_STALE_SECONDS * 1000);
        return () => window.clearInterval(interval);
    }, [refresh, scope, isConnected]);

    // And once a just-joined member's Check again confirms their access: a refusal while it settled is asked again.
    const rereadAfterJoin = useCallback(() => {
        if (!scopeRef.current) return;
        nextGeneration();
        void refresh();
    }, [refresh, nextGeneration]);
    useRereadOnJoinRecovery(joinRecovery, rereadAfterJoin);

    // Live deltas.
    useEffect(() => {
        if (!scope) return;
        const handler = (data: { reference?: string; online?: boolean }) => {
            if (!data?.reference || scopeRef.current !== scope) {
                return;
            }
            const { reference } = data;
            const online = !!data.online;
            const read = pendingRead.current;
            if (read?.scope === scope) read.changes.set(reference, online);
            setRoster((previous) => {
                const next = new Set(previous?.scope === scope ? previous.online : EMPTY_PRESENCE);
                if (online) next.add(reference);
                else next.delete(reference);
                return { scope, online: next };
            });
        };
        subscribe('presence.changed', handler);
        return () => unsubscribe('presence.changed', handler);
    }, [scope, subscribe, unsubscribe]);

    const onlineReferences = roster && roster.scope === scope ? roster.online : EMPTY_PRESENCE;
    const isOnline = useCallback(
        (reference: string) => onlineReferences.has(reference),
        [onlineReferences],
    );

    return (
        <PresenceServiceContext.Provider value={{ isOnline, onlineReferences, observe }}>
            {children}
        </PresenceServiceContext.Provider>
    );
};

export const usePresenceContext = (): PresenceContextType => {
    const context = useContext(PresenceServiceContext);
    const observe = context?.observe;
    useEffect(() => observe?.(), [observe]);
    if (context === undefined) {
        throw new Error('usePresenceContext must be used within a PresenceServiceProvider');
    }
    return context;
};
