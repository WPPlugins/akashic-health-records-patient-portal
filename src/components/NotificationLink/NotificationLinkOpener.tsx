import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { environment } from '../../environments/environment';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import { useHttpService } from '../../services/HttpService.tsx';
import { credentials } from '../../services/authStorage';
import {
    clearNotificationLinkToken,
    captureNotificationLink,
    extractNotificationLinkToken,
    destinationPath,
    destinationState,
    getNotificationLinkToken,
    type NotificationDestination,
} from '../../utils/notificationLink';

const ELLIPSIS = String.fromCharCode(8230);
type Refusal = 'not-yours' | 'expired' | 'failed';
type Resolution = { destination: NotificationDestination; organization?: { id: string; name?: string } };
type Navigation = { key: string; path: string; fromLocation: string; state: ReturnType<typeof destinationState> };

const subscribe = (wake: () => void) => credentials().onChange(wake);
const sessionEpoch = () => credentials().epoch();

const refusalOf = (error: unknown): Refusal => {
    const status = (error as { status?: unknown } | null | undefined)?.status;
    return status === 403 ? 'not-yours' : status === 404 ? 'expired' : 'failed';
};

/**
 * Holds the signed-in app while an emailed link is checked, so nothing of the account on this browser shows as if
 * it were the link's. The server answers only the person the link was sent to; the link is kept for them.
 */
export function NotificationLinkGate({ children }: { children: ReactNode }) {
    const { isLoggedIn, logout } = useAuthServiceContext();
    const { post } = useHttpService();
    const navigate = useNavigate();
    const location = useLocation();
    const currentLocation = useRef(location); currentLocation.current = location;
    const epoch = useSyncExternalStore(subscribe, sessionEpoch, () => null);
    const [attempt, setAttempt] = useState(0);
    const [refusal, setRefusal] = useState<{ key: string; outcome: Refusal } | null>(null);
    const [, setSettled] = useState(0);
    const [navigation, setNavigation] = useState<Navigation>();
    const request = useRef<{ key: string; promise: Promise<Resolution> }>();
    // HashRouter also receives links in an already-running tab. Hold the private subtree
    // on that very render, then retain/strip the token before any resolving effects run.
    const incoming = extractNotificationLinkToken('#' + location.pathname + location.search);
    const token = incoming ?? getNotificationLinkToken();
    useLayoutEffect(() => {
        if (incoming) captureNotificationLink('#/go/' + incoming);
    }, [incoming]);
    const key = `${epoch ?? ''}|${token ?? ''}|${attempt}`;

    useEffect(() => {
        if (!isLoggedIn || !token || navigation?.key === key || refusal?.key === key) return;
        let live = true;
        // An answer belongs to the session and link it was asked for; a newer sign-in or link asks again.
        const current = () => live && sessionEpoch() === epoch && getNotificationLinkToken() === token;
        // Effect replay and callback changes share this attempt; Retry or a new session/link owns another.
        if (request.current?.key !== key) request.current = { key, promise: post<Resolution>(
            `${environment.fhirBaseApi}/notification-link-resolve`, { token },
        ) };
        request.current.promise
            .then((result) => {
                if (!current()) return;
                const path = destinationPath(result.destination);
                const state = destinationState(result.destination, result.organization);
                setNavigation({ key, path, state, fromLocation: currentLocation.current.key });
                navigate(path, { replace: true, state });
            })
            .catch((error: unknown) => {
                if (current()) { setNavigation(undefined); setRefusal({ key, outcome: refusalOf(error) }); }
            });
        return () => { live = false; };
    }, [isLoggedIn, token, epoch, attempt, navigate, post, key, navigation?.key, refusal?.key]);

    useEffect(() => {
        if (!isLoggedIn || !navigation || navigation.key !== key || location.key === navigation.fromLocation
            || location.pathname + location.search !== navigation.path
            || (navigation.state && location.state?.recordPractice !== navigation.state.recordPractice)) return;
        if (sessionEpoch() !== epoch || getNotificationLinkToken() !== token) return;
        // Router navigation is a transition. Until it commits, mounting the old root can schedule Home over it.
        clearNotificationLinkToken();
        if (getNotificationLinkToken() === token) {
            setNavigation(undefined); setRefusal({ key, outcome: 'failed' }); return;
        }
        request.current = undefined; setNavigation(undefined); setRefusal(null);
    }, [isLoggedIn, navigation, key, location, epoch, token]);

    if (!isLoggedIn || !token) return <>{children}</>;

    const leave = () => {
        clearNotificationLinkToken(); request.current = undefined; setNavigation(undefined);
        if (getNotificationLinkToken() === token) { setRefusal({ key, outcome: 'failed' }); return; }
        setRefusal(null); setSettled((count) => count + 1);
    };
    const outcome = refusal?.key === key ? refusal.outcome : null;
    const continueButton = <button type="button" className="btn btn-blue-ghost mt-4" onClick={leave}>Continue to your portal</button>;

    return (
        <main className="mx-auto max-w-xl p-8">
            {outcome === null && <h1 className="ak-page-title" role="status">{'Opening your link' + ELLIPSIS}</h1>}
            {outcome === 'not-yours' && <>
                <h1 className="ak-page-title">This link is for someone else</h1>
                <p className="mt-3" role="status">It was sent to a different person. Switch account and sign in as the person it was sent to.</p>
                <button type="button" className="btn btn-blue mt-4 mr-3" onClick={() => logout()}>Switch account</button>
                {continueButton}
            </>}
            {outcome === 'expired' && <>
                <h1 className="ak-page-title">This link has expired</h1>
                <p className="mt-3" role="status">It may be old, or not one we sent. Everything it pointed to is still in your portal.</p>
                {continueButton}
            </>}
            {outcome === 'failed' && <>
                <h1 className="ak-page-title">We could not open this link</h1>
                <p className="mt-3" role="status">Check your connection and try again.</p>
                <button type="button" className="btn btn-blue mt-4 mr-3" onClick={() => setAttempt((count) => count + 1)}>Try again</button>
                {continueButton}
            </>}
        </main>
    );
}
