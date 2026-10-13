import { environment } from '../environments/environment';
import { demoAppOrigin } from '../utils/demoEntrance';
import { readDemoSession, type DemoTabSession } from './demoTab';

// Decided once, when the page loads: every tab on the demo origin keeps its whole session in its own
// sessionStorage, whether or not it holds a visit yet. Every other tab keeps the ordinary session in localStorage.
const onDemoOrigin = typeof window !== 'undefined' && !!demoAppOrigin() && window.location.origin === demoAppOrigin();
export const demoTabAtLoad: DemoTabSession | undefined = onDemoOrigin ? readDemoSession(window.sessionStorage) : undefined;

const named = (name: 'localStorage' | 'sessionStorage'): Storage =>
    globalThis[name] ?? (typeof window !== 'undefined' ? window[name] : globalThis[name]);
const store = (): Storage => named(onDemoOrigin ? 'sessionStorage' : 'localStorage');

// Resolved on each call rather than at import, so code that never touches the session needs no storage.
export const authStorage: Storage = {
    getItem: (key) => store().getItem(key),
    setItem: (key, value) => store().setItem(key, value),
    removeItem: (key) => store().removeItem(key),
    clear: () => store().clear(),
    key: (index) => store().key(index),
    get length() {
        return store().length;
    },
};

/** Which signed-in session this storage holds; a new sign-in, even by the same account, changes it. */
export const authSessionId = (): string | null => authStorage.getItem(environment.localStoragePrefix + '_sessionId');

/** The storage area this tab's session-owned caches belong in, or undefined where there is none. */
export const authStorageArea = (): Storage | undefined => {
    try {
        return store() ?? undefined;
    } catch {
        return undefined;
    }
};

/** The dedicated demo client for this physical mount, or undefined when the stack configures none. */
export const demoClientFor = (staff: boolean): string | undefined => environment.demoCognitoClients?.[staff ? 'staff' : 'patient'];
