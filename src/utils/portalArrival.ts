export type ArrivalAudience = 'patient' | 'staff' | 'contractor';
export type ArrivalRequirement = { hint: string; destination: string; opening: string; unavailable?: true };
export type ArrivalOutcome = 'match' | 'switch-account' | 'unavailable';
const PARAM = 'ak_arrival';
const KEY = 'akashic.portal-arrival.v1:';
const HISTORY_KEY = '__akashicPortalArrival';

export function arrivalDestination(value: string): string {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || value.length > 4096) throw new Error('Invalid portal destination');
    const [route, query = ''] = url.hash.slice(1).split(/\?(.*)/s, 2);
    const params = new URLSearchParams(query); params.delete(PARAM); params.delete('session_id');
    url.searchParams.delete('session_id');
    url.hash = (route || '/') + (params.size ? '?' + params.toString() : '');
    return url.href;
}
export function withPortalArrival(destination: string, hint: string): string {
    arrivalDestination(destination);
    const url = new URL(destination);
    const [route, query = ''] = url.hash.slice(1).split(/\?(.*)/s, 2);
    const params = new URLSearchParams(query); params.set(PARAM, hint);
    url.hash = (route || '/') + '?' + params.toString(); return url.href;
}
const returnParams = ['session_id', 'proofing_return', 'portal_return', 'autopayOperation', 'autopayContractor'];
const mountKey = (value = window.location.href) => {
    const url = new URL(value);
    for (const param of returnParams) url.searchParams.delete(param);
    return KEY + url.origin + url.pathname + url.search;
};
const isCapabilityEntry = (url: URL) => /^#\/(owner-accept|credential-unlock|credential-revert|recover-by-phone|pay-invoice)(?:[/?]|$)/.test(url.hash);
const isProviderReturn = (url: URL) => {
    const fragment = new URLSearchParams(url.hash.slice(1).split(/\?(.*)/s, 2)[1] ?? '');
    const has = (name: string) => Boolean(url.searchParams.get(name) || fragment.get(name));
    return !isCapabilityEntry(url) && (has('session_id') || has('proofing_return') || has('portal_return') || has('autopayOperation'));
};
const withoutArrival = (value: string) => {
    const url = new URL(value);
    const [route, query = ''] = url.hash.slice(1).split(/\?(.*)/s, 2);
    const params = new URLSearchParams(query); params.delete(PARAM);
    url.hash = (route || '/') + (params.size ? '?' + params.toString() : '');
    return url.href;
};
// Tab-local memory also keeps a refused write unresolved while this document is alive.
// Storage is checked on every capture/completion; memory never turns unreadable custody into admission.
const openings = new Map<string, ArrivalRequirement>();
const newOpening = (hint: string, destination: string): ArrivalRequirement => ({ hint, destination, opening: crypto.randomUUID() });
const validateOpening = (held: any, key: string, url: URL): ArrivalRequirement => {
    if (!held || typeof held.hint !== 'string' || typeof held.destination !== 'string'
        || new URL(held.destination).origin !== url.origin || mountKey(held.destination) !== key) throw new Error('Unreadable arrival');
    // Keep pre-upgrade unresolved entries unresolved, with ownership assigned before any check.
    if (typeof held.opening !== 'string' || !held.opening) held.opening = crypto.randomUUID();
    return held;
};
const readOpening = (key: string, url: URL): ArrivalRequirement | undefined => {
    const raw = sessionStorage.getItem(key);
    return raw === null ? undefined : validateOpening(JSON.parse(raw), key, url);
};
const historyOpening = (key: string, url: URL): ArrivalRequirement | undefined => {
    const held = window.history.state?.[HISTORY_KEY];
    return held === undefined ? undefined : validateOpening(held, key, url);
};
const historyState = (requirement?: ArrivalRequirement) => {
    const state = { ...window.history.state };
    delete state[HISTORY_KEY];
    if (requirement) state[HISTORY_KEY] = requirement;
    return state;
};
/** Preserve tab custody when the router replaces its own history state or removes the marker.
 * History survives a reload even when sessionStorage rejects writes. It is never account proof.
 */
export function installPortalArrivalHistoryCustody(): () => void {
    const originalPush = window.history.pushState, originalReplace = window.history.replaceState;
    const guard = (write: History['pushState']): History['pushState'] => function(state, unused, target) {
        const held = openings.get(mountKey());
        const destination = new URL(target ?? window.location.href, window.location.href);
        const next = held && mountKey(destination.href) === mountKey()
            ? { ...state, [HISTORY_KEY]: held } : state;
        write.call(window.history, next, unused, target);
    };
    const push = guard(originalPush), replace = guard(originalReplace);
    window.history.pushState = push; window.history.replaceState = replace;
    return () => {
        if (window.history.pushState === push) window.history.pushState = originalPush;
        if (window.history.replaceState === replace) window.history.replaceState = originalReplace;
    };
}
const holdOpening = (key: string, requirement: ArrivalRequirement): ArrivalRequirement => {
    openings.set(key, requirement);
    try {
        const raw = JSON.stringify(requirement);
        sessionStorage.setItem(key, raw);
        if (sessionStorage.getItem(key) !== raw) throw new Error('Arrival not retained');
    } catch {
        requirement = { ...requirement, unavailable: true };
        openings.set(key, requirement);
    }
    try { if (key === mountKey()) window.history.replaceState(historyState(requirement), '', window.location.href); }
    catch { requirement = { ...requirement, unavailable: true }; openings.set(key, requirement); }
    return requirement;
};
/** Same-browser provider returns need deliberate sign-in, not a server-minted identity hint. */
export function retainUnresolvedPortalReturn(destination = window.location.href): void {
    const url = new URL(destination);
    if (url.origin !== window.location.origin || isCapabilityEntry(url)) throw new Error('Invalid protected return');
    const requirement = holdOpening(mountKey(url.href), newOpening('resolve', withoutArrival(url.href)));
    if (requirement.unavailable) throw new Error('Unable to retain protected return');
}
/** Capture before routing. Losing a marker is never proof that an opening was admitted. */
export function capturePortalArrival(): ArrivalRequirement | undefined {
    const url = new URL(window.location.href), key = mountKey(url.href);
    const params = new URLSearchParams(url.hash.slice(1).split(/\?(.*)/s, 2)[1] ?? '');
    let held: ArrivalRequirement | undefined, historical: ArrivalRequirement | undefined;
    let unreadable = false;
    try { held = readOpening(key, url); } catch { unreadable = true; }
    try { historical = historyOpening(key, url); } catch { unreadable = true; }
    held ??= historical ?? openings.get(key);
    let incoming: { hint: string; destination: string } | undefined;
    if (params.has(PARAM)) incoming = { hint: params.getAll(PARAM).length === 1 ? params.get(PARAM)! : 'invalid', destination: withoutArrival(url.href) };
    else if (!held && /^#(?:signup-email|helper-invite)=/.test(url.hash)) {
        const target = new URL(url.href);
        target.hash = url.hash.startsWith('#helper-invite=') ? '/dashboard/related-persons' : '/dashboard/home';
        incoming = { hint: 'resolve', destination: target.href };
    }
    else if (isProviderReturn(url)) incoming = { hint: 'resolve', destination: withoutArrival(url.href) };
    const requirement = incoming
        ? historical?.hint === incoming.hint && historical.destination === incoming.destination ? historical : newOpening(incoming.hint, incoming.destination)
        : held;
    if (unreadable) {
        const refused = { ...(requirement ?? newOpening('invalid', withoutArrival(url.href))), unavailable: true as const };
        return holdOpening(key, refused);
    }
    if (!requirement) return undefined;
    const { unavailable: _refused, ...retryable } = requirement;
    return holdOpening(key, retryable);
}
/** A delayed result may retire only the exact opening that is current on this physical mount. */
export function finishPortalArrival(requirement: ArrivalRequirement): boolean {
    if (requirement.unavailable || mountKey(requirement.destination) !== mountKey()) return false;
    const current = capturePortalArrival();
    if (!current || current.unavailable || current.opening !== requirement.opening) return false;
    try {
        const held = readOpening(mountKey(), new URL(window.location.href));
        if (held?.opening !== requirement.opening) return false;
        sessionStorage.removeItem(mountKey());
        if (sessionStorage.getItem(mountKey()) !== null) return false;
        openings.delete(mountKey());
        window.history.replaceState(historyState(), '', withoutArrival(window.location.href));
        return true;
    } catch {
        openings.set(mountKey(), requirement);
        try { sessionStorage.setItem(mountKey(), JSON.stringify(requirement)); } catch { /* Keep neutral memory custody. */ }
        return false;
    }
}

/** Explicit abandonment lands outside authenticated bootstrap; Back/marker loss never calls this. */
export function abandonPortalArrival(requirement: ArrivalRequirement): string | undefined {
    if (!finishPortalArrival(requirement)) return undefined;
    const url = new URL(requirement.destination);
    for (const param of returnParams) url.searchParams.delete(param);
    url.hash = '/arrival-abandoned';
    return url.href;
}
export const isPortalArrivalAbandoned = () => window.location.hash === '#/arrival-abandoned';

/** External entries are first opened on a neutral preparation page on this origin, including copied/new-tab links. */
export function portalDepartureUrl(destination: string, audience: ArrivalAudience, owner: string): string {
    const url = new URL(window.location.href);
    arrivalDestination(destination);
    const params = new URLSearchParams({ destination: withoutArrival(destination), audience, owner });
    url.hash = '/portal-departure?' + params.toString(); return url.href;
}
