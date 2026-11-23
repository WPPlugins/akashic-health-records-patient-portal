import { authSessionId } from '../services/authStorage';
import { capturePortalArrival, retainUnresolvedPortalReturn, type ArrivalRequirement } from './portalArrival';

const PREFIX = 'akashic.payment-return.v1:';
type ReturnSession = { version: 1; epoch: string; subject: string; destination: string; opening?: string };

// Provider parameters are not identity proof. Keep the exact portal mount, route and invoice instead.
const PROVIDER_PARAMS = ['session_id', 'ak_arrival', 'portal_return', 'proofing_return', 'autopayOperation', 'autopayContractor'];
const destinationOf = (value: string): string => {
    const url = new URL(value);
    if (url.origin !== window.location.origin || url.username || url.password) throw new Error('Invalid payment return');
    const [route, query = ''] = url.hash.slice(1).split(/\?(.*)/s, 2);
    const fragment = new URLSearchParams(query);
    for (const params of [url.searchParams, fragment]) {
        for (const name of PROVIDER_PARAMS) params.delete(name);
        if (params.get('pay') === 'cancelled') params.delete('pay');
    }
    url.hash = (route || '/') + (fragment.size ? '?' + fragment.toString() : '');
    return url.href;
};
const keyOf = (destination: string) => PREFIX + destination;
const read = (destination: string): ReturnSession | undefined => {
    const raw = sessionStorage.getItem(keyOf(destination));
    if (raw === null) return undefined;
    const held = JSON.parse(raw) as ReturnSession;
    if (!held || held.version !== 1 || typeof held.epoch !== 'string' || !held.epoch
        || typeof held.subject !== 'string' || held.destination !== destination
        || (held.opening !== undefined && (typeof held.opening !== 'string' || !held.opening))) {
        throw new Error('Unreadable payment return');
    }
    return held;
};
const write = (held: ReturnSession): void => {
    const raw = JSON.stringify(held), key = keyOf(held.destination);
    sessionStorage.setItem(key, raw);
    if (sessionStorage.getItem(key) !== raw) throw new Error('Payment return was not retained');
};
export const paymentReturnSubject = (relatedPersonId?: string | null): string => relatedPersonId ? `RelatedPerson/${relatedPersonId}` : 'self';

/** Called only by the authenticated checkout opening, with its captured credential epoch. No URL hint. */
export function retainPaymentReturn(destination: string, epoch: string | null | undefined, subject: string): void {
    if (!epoch || authSessionId() !== epoch) throw new Error('Payment session changed');
    const target = destinationOf(destination);
    retainUnresolvedPortalReturn(destination);
    write({ version: 1, epoch, subject, destination: target });
}

/** A restored session may resume only its own tab-held checkout and this exact arrival opening. */
export function claimPaymentReturn(arriving: ArrivalRequirement, epoch: string | null, subject: string): boolean {
    if (arriving.hint !== 'resolve' || arriving.unavailable || !epoch || authSessionId() !== epoch) return false;
    const target = destinationOf(arriving.destination), held = read(target);
    if (!held || held.epoch !== epoch || held.subject !== subject
        || (held.opening !== undefined && held.opening !== arriving.opening)) return false;
    if (capturePortalArrival()?.opening !== arriving.opening) return false;
    if (!held.opening) write({ ...held, opening: arriving.opening });
    return true;
}

/** A late result cannot consume another checkout's continuation. Claimed leftovers cannot admit a new opening. */
export function finishPaymentReturn(arriving: ArrivalRequirement, epoch: string | null, subject: string): void {
    try {
        const target = destinationOf(arriving.destination), held = read(target);
        if (held?.opening === arriving.opening && held.epoch === epoch && held.subject === subject) sessionStorage.removeItem(keyOf(target));
    } catch { /* A claimed record left by unavailable storage never admits a different opening. */ }
}
