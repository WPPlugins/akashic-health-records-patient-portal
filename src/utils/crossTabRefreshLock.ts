/**
 * - THE REFRESH MUTEX STOPS AT THE TAB BOUNDARY, AND ROTATION DOES NOT.
 *
 * `AuthService` already collapses concurrent refreshes onto one request, and its own comment says why
 * that is a correctness requirement rather than an optimisation: *"under refresh-token ROTATION the first
 * response invalidates the token the other in-flight calls are holding, they fail, and the catch above
 * calls logout(). The symptom is users being signed out at random."*
 *
 * THAT GUARD IS A `useRef` - ONE PER PAGE INSTANCE. Two tabs on this origin share one `localStorage`
 * and therefore one rotating refresh token, and each runs its own independent mutex. The collapsing
 * that makes rotation safe **stops where it is needed most**.
 *
 * Measured before this existed: `BroadcastChannel`, `navigator.locks` and a `storage` listener each
 * appeared ZERO times in the client. There was no cross-tab coordination of any kind.
 *
 * AND IT IS NOT AN EDGE CASE. Access-token lifetime was cut 24h 30m on 2026-08-10, which turned
 * "the expiry boundary is hit once a day" into "every session hits it". A receptionist with a chart in
 * one tab and the front-desk board in the other races the same rotating token every half hour, all day -
 * and losing that race signs them out mid-shift with no explanation. On the patient portal it costs an
 * emailed code.
 */

/** The lock name is per-origin, which is exactly the scope that shares the refresh token. */
const REFRESH_LOCK = 'akashic-token-refresh';

type LockManager = {
    request: (name: string, options: { mode: 'exclusive' }, fn: () => Promise<unknown>) => Promise<unknown>;
};

const lockManager = (): LockManager | undefined =>
    (navigator as Navigator & { locks?: LockManager }).locks;

/**
 * Run `task` with no other TAB running it at the same time.
 *
 * `alreadyDone` is the half that makes this worth having. Serialising two refreshes is not enough on
 * its own - it just rotates twice in a row. The second tab has to look again once it holds the lock and
 * discover that the first one already did the work, which is the difference between "one refresh" and
 * "two refreshes that happen not to overlap".
 *
 * FAILS OPEN, deliberately. Where the Web Locks API is unavailable this behaves exactly as the code
 * did before - one mutex per tab. A session that cannot refresh at all would be a far worse outcome than
 * the race this prevents, and every browser without `locks` is one we already shipped to.
 */
export async function withCrossTabRefreshLock<T>(
    task: () => Promise<T>,
    alreadyDone: () => T | undefined,
): Promise<T> {
    const locks = lockManager();
    if (!locks) {
        return task();
    }

    return await locks.request(REFRESH_LOCK, { mode: 'exclusive' }, async () => {
        // Re-read AFTER acquiring. Between asking for the lock and getting it, another tab may have
        // refreshed and written a perfectly good token to localStorage.
        const settled = alreadyDone();
        if (settled !== undefined) {
            return settled;
        }
        return task();
    }) as T;
}
