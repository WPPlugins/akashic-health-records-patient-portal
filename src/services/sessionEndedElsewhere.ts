import { environment } from '../environments/environment';
import { authStorage } from './authStorage';

/**
 * WHEN ANOTHER TAB SIGNS OUT, THIS ONE IS NEVER TOLD.
 *
 * A front desk keeps several tabs open. The idle timer is per-tab and in-memory - it watches document
 * events on its own tab - so whichever tab goes quiet first is the one that signs everybody out. It calls
 * logout(), which clears the shared localStorage keys and then navigates ITSELF back to the portal page.
 *
 * Every other tab keeps rendering. Its React state still says signed in, so the nav, the clinician's name
 * and any open patient dialog stay on the monitor with the session already gone underneath them. Nothing
 * in the app listened for `storage`, so there was no path by which those tabs could find out.
 *
 * WHY THIS WATCHES THE TOKEN RATHER THAN A FLAG. The token key IS the session, and its removal is the
 * event - not a message one tab remembers to send. A flag would have to be written by every path that
 * ends a session, and the next path added would forget.
 *
 * IT VERIFIES RATHER THAN TRUSTS THE EVENT. `storage` also fires when a value is REPLACED - somebody
 * signing in again in the other tab - and reacting to that would cover a screen because a session
 * started. The event is the prompt to look; localStorage is the answer.
 */
const ACCESS_TOKEN_KEY = `${environment.localStoragePrefix}_accessToken`;

/** Whether the shared session is gone right now. Reads storage rather than remembering. */
export const sessionTokenIsGone = (): boolean => {
    try {
        return authStorage.getItem(ACCESS_TOKEN_KEY) === null;
    } catch {
        // A browser refusing storage cannot tell us the session ended, and claiming it did would cover a
        // working screen. Silence is the safe direction here, unlike everywhere else in this file.
        return false;
    }
};

const SESSION_ID_KEY = `${environment.localStoragePrefix}_sessionId`;

/** The id AuthService gives the shared session, or null when there is none (or none was ever numbered). */
export const storedSessionId = (): string | null => {
    try {
        return authStorage.getItem(SESSION_ID_KEY);
    } catch {
        return null;
    }
};

/** A view signed in under a session that predates ids is judged by its token alone. */
export const UNNUMBERED_SESSION = '';

// The session this tab is ending itself. Its own sweep and the moments before its reload are not another tab's.
let endingHere: string | null | undefined;

/** Called by logout before it sweeps: this tab's own sign-out never covers this tab. */
export const noteSessionEndingHere = (): void => {
    endingHere = storedSessionId() ?? UNNUMBERED_SESSION;
};

/** Check the displayed session on storage changes and tab return; a different session cannot restore this view. */
export function watchForSessionEndedElsewhere(
    onEnded: () => void,
    viewSession: () => string | undefined,
): () => void {
    if (typeof window === 'undefined') return () => undefined;

    const check = () => {
        const shown = viewSession();
        if (shown === undefined || shown === endingHere) return;
        if (sessionTokenIsGone() || (shown !== UNNUMBERED_SESSION && storedSessionId() !== shown)) onEnded();
    };

    const onStorage = (event: StorageEvent) => {
        // A `null` key is localStorage.clear(), which takes the token with it.
        if (event.key !== null && event.key !== ACCESS_TOKEN_KEY) return;
        check();
    };
    const onVisible = () => {
        if (document.visibilityState === 'visible') check();
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisible);
    check();
    return () => {
        window.removeEventListener('storage', onStorage);
        window.removeEventListener('pageshow', check);
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', onVisible);
    };
}
