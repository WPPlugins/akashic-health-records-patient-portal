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
import { useHttpService } from './HttpService';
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

const PresenceServiceContext = createContext<PresenceContextType | undefined>(undefined);

export const PresenceServiceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const { get } = useHttpService();
    const { subscribe, unsubscribe, isConnected } = useWebSocketServiceContext();
    const { currentUser, currentOrganization, joinRecovery } = useAuthServiceContext();
    const [onlineReferences, setOnlineReferences] = useState<Set<string>>(new Set());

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
    const sessionUserIdRef = useRef(sessionUserId);
    sessionUserIdRef.current = sessionUserId;

    const refresh = useCallback(async () => {
        if (!sessionUserIdRef.current) {
            return;
        }
        try {
            const res = await getRef.current<PresenceResponse>(`${environment.apiUrl}/presence`);
            setOnlineReferences(new Set(res.online ?? []));
        } catch (error) {
            // Best-effort: keep the last known set; the next interval retries.
            console.error('Failed to fetch presence:', error);
        }
    }, []);

    // Seed on mount + self-heal poll (catches hard-crashes whose offline delta never fired).
    // Gated on a session so it (re)starts on login and never fires on /login.
    useEffect(() => {
        if (!sessionUserId) {
            return;
        }
        void refresh();
        const interval = window.setInterval(() => {
            void refresh();
        }, PRESENCE_STALE_SECONDS * 1000);
        return () => window.clearInterval(interval);
    }, [refresh, sessionUserId]);

    // And once a just-joined member's Check again confirms their access, rather than at the next poll.
    useRereadOnJoinRecovery(joinRecovery, refresh);

    // Re-seed whenever the socket (re)connects, so a reconnect resyncs presence.
    useEffect(() => {
        if (isConnected) {
            void refresh();
        }
    }, [isConnected, refresh]);

    // Live deltas.
    useEffect(() => {
        const handler = (data: { reference?: string; online?: boolean }) => {
            if (!data?.reference) {
                return;
            }
            setOnlineReferences((prev) => {
                const next = new Set(prev);
                if (data.online) {
                    next.add(data.reference as string);
                } else {
                    next.delete(data.reference as string);
                }
                return next;
            });
        };
        subscribe('presence.changed', handler);
        return () => unsubscribe('presence.changed', handler);
    }, [subscribe, unsubscribe]);

    const isOnline = useCallback(
        (reference: string) => onlineReferences.has(reference),
        [onlineReferences],
    );

    return (
        <PresenceServiceContext.Provider value={{ isOnline, onlineReferences }}>
            {children}
        </PresenceServiceContext.Provider>
    );
};

export const usePresenceContext = () => {
    const context = useContext(PresenceServiceContext);
    if (context === undefined) {
        throw new Error('usePresenceContext must be used within a PresenceServiceProvider');
    }
    return context;
};
