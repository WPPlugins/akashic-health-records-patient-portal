import { authSessionId, credentials } from '../services/authStorage';
import { RETRIEVABLE_TYPES, type ImportRestart, type RecordsConnection, type RetrievableType } from '../services/RecordsConnectionsService';
import { environment } from '../environments/environment';
import { onViewerChange, writeThroughViewer } from './writeThroughHold';

// The one-time claim and attempt id the server's callback adds when it sends the browser back to the practice's
// return route. The app is a HashRouter SPA, so both sit in the fragment's query
// (`#/dashboard/records/connections/return?claim=...&attempt=...`); they are read from the whole address, as
// utils/proofingFlow.ts reads its marker, and taken out before any sign-in redirect can drop the fragment.
const CLAIM = /([?&])claim=([^&#]*)/;
const ATTEMPT = /([?&])attempt=([^&#]*)/;

const param = (pattern: RegExp, href: string): string | undefined => {
    const found = pattern.exec(href ?? '');
    if (!found || !found[2]) return undefined;
    try {
        return decodeURIComponent(found[2]);
    } catch {
        return undefined;
    }
};

export const claimFrom = (href: string): string | undefined => param(CLAIM, href);

export const attemptFrom = (href: string): string | undefined => param(ATTEMPT, href);

/** The address without its claim or attempt, so a reload, the history or a shared link never carries them again. */
export const withoutClaim = (href: string): string => {
    let out = (href ?? '').replace(new RegExp(CLAIM.source, 'g'), '$1').replace(new RegExp(ATTEMPT.source, 'g'), '$1');
    out = out.replace(/([?&])&+/g, '$1');
    out = out.replace(/[?&]$/g, '');
    return out;
};

/** What this tab knew when it left for the other system: the attempt, and the session and opening it belongs to. */
export interface PracticeConnectionStart {
    schema: 1;
    attemptId: string;
    /** The committed local session epoch; a fresh sign-in, even by the same person, has another. */
    epoch: string;
    /** The server session origin (origin_jti) the attempt was started under, as the token carried it. */
    sessionOrigin?: string;
    actor: string;
    practice: string;
    portal: string;
    clientId: string;
    returnPath: string;
    opening: string;
    expiresAt: number;
}

export interface PersonalConnectionStart {
    schema: 2;
    scope: { kind: 'personal'; patientId: string };
    attemptId: string;
    epoch: string;
    sessionOrigin: string;
    actor: string;
    practice?: string;
    portal: string;
    clientId: string;
    returnOrigin: string;
    returnPath: string;
    opening: string;
    expiresAt: number;
    issuer?: PersonalConnectionIssuer;
    replacesConnectionId?: string;
}
export interface PersonalConnectionIssuer {
    issuerId: string;
    vendorDisplay?: string;
    environmentLabel?: string;
    issuerDisplay?: string;
    editionId?: string;
}
export const personalConnectionIssuer = (value: unknown): PersonalConnectionIssuer | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const issuer = value as PersonalConnectionIssuer;
    if (typeof issuer.issuerId !== 'string' || !issuer.issuerId
        || [issuer.vendorDisplay, issuer.environmentLabel, issuer.issuerDisplay, issuer.editionId].some(part => part !== undefined && typeof part !== 'string')) return undefined;
    return { issuerId: issuer.issuerId,
        ...(issuer.vendorDisplay !== undefined ? { vendorDisplay: issuer.vendorDisplay } : {}),
        ...(issuer.environmentLabel !== undefined ? { environmentLabel: issuer.environmentLabel } : {}),
        ...(issuer.issuerDisplay !== undefined ? { issuerDisplay: issuer.issuerDisplay } : {}),
        ...(issuer.editionId !== undefined ? { editionId: issuer.editionId } : {}),
    };
};
export type ConnectionStart = PracticeConnectionStart | PersonalConnectionStart;
const validConnectionId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(id);
const importRestartOf = (retry: ImportRestart | undefined): ImportRestart | undefined =>
    retry && validConnectionId(retry.connectionId)
        && Array.isArray(retry.types) && retry.types.length > 0 && retry.types.length <= RETRIEVABLE_TYPES.length
        && retry.types.every(type => RETRIEVABLE_TYPES.includes(type)) && new Set(retry.types).size === retry.types.length
        ? { connectionId: retry.connectionId, types: [...retry.types] } : undefined;

const sanitizedPersonalStart = (value: PersonalConnectionStart): PersonalConnectionStart | undefined => {
    if (value?.schema !== 2 || value.scope?.kind !== 'personal' || !value.scope.patientId || value.actor !== 'Patient/' + value.scope.patientId
        || !/^[A-Za-z0-9_-]{16,80}$/.test(value.attemptId) || !Number.isFinite(value.expiresAt)
        || [value.epoch, value.sessionOrigin, value.portal, value.clientId, value.returnOrigin, value.returnPath, value.opening].some(part => typeof part !== 'string' || !part)
        || (value.practice !== undefined && !/^[A-Za-z0-9.-]{1,64}$/.test(value.practice))
        || !/^https:\/\//.test(value.returnOrigin)) return undefined;
    const issuer = personalConnectionIssuer(value.issuer);
    return { schema: 2, scope: { kind: 'personal', patientId: value.scope.patientId }, actor: value.actor, attemptId: value.attemptId,
        epoch: value.epoch, sessionOrigin: value.sessionOrigin, portal: value.portal, clientId: value.clientId,
        returnOrigin: value.returnOrigin, returnPath: value.returnPath, opening: value.opening, expiresAt: value.expiresAt,
        ...(value.practice ? { practice: value.practice } : {}), ...(issuer ? { issuer } : {}),
        ...(validConnectionId(value.replacesConnectionId) ? { replacesConnectionId: value.replacesConnectionId } : {}) };
};


/** A return captured before any guard ran: its claim only when it matches a live start made in this tab. */
export interface CapturedReturn {
    attemptId?: string;
    claim?: string;
    start?: ConnectionStart;
    expired?: boolean;
    capturedAt: number;
    claimLost?: boolean;
}

const STARTS = 'akashic_connection_starts';
const RETURNED = 'akashic_connection_return';
let personalReturn: CapturedReturn | undefined;
let personalCaptureViewer: string | null | undefined;
let reconnectedImport: { start: PersonalConnectionStart; connectionId: string; types: RetrievableType[] } | undefined;
onViewerChange(() => {
    reconnectedImport = undefined;
    const start = personalReturn?.start;
    if (start?.schema !== 2) return;
    // A cold return may hydrate its committed viewer once; later changes retire it.
    const view = credentials().current();
    const viewer = writeThroughViewer();
    const patient = start.scope.patientId + '||';
    if (personalCaptureViewer === null && authSessionId() === start.epoch && view.state === 'signed-in'
        && view.session.tuple.clientId === start.clientId && sessionOriginOf(view.session.tuple.accessToken) === start.sessionOrigin) {
        if (viewer === patient + (start.practice ?? '')) { personalCaptureViewer = viewer; return; }
        // Patient and portal can hydrate separately on the first render after the vendor returns.
        if (start.practice && viewer === patient) return;
    }
    personalReturn = undefined;
});

// After the return is proved, keep the request only in this page load. A reload or a later sign-in cannot start it.
export const keepReconnectedImport = (start: PersonalConnectionStart, connection: RecordsConnection, saved?: ImportRestart): boolean => {
    const retry = importRestartOf(saved);
    if (!retry || retry.connectionId !== start.replacesConnectionId || start.expiresAt <= Date.now() || connection.status !== 'connected'
        || connection.replaces !== retry.connectionId || !connection.connectionId || connection.connectionId === retry.connectionId
        || connection.owner !== start.actor || connection.localPatient !== start.scope.patientId || connection.audience !== 'patient'
        || !start.issuer || connection.issuerId !== start.issuer.issuerId) return false;
    reconnectedImport = { start, connectionId: connection.connectionId, types: retry.types };
    return true;
};

export const takeReconnectedImport = (attemptId: string, actor: string, practice?: string) => {
    const next = reconnectedImport;
    if (!next || next.start.attemptId !== attemptId) return undefined;
    reconnectedImport = undefined;
    const { start, connectionId, types } = next;
    const view = credentials().current();
    if (start.expiresAt <= Date.now() || start.actor !== actor || start.practice !== practice || start.epoch !== authSessionId() || start.portal !== environment.sessionPortal
        || start.returnOrigin !== window.location.origin || view.state !== 'signed-in' || view.session.tuple.expiresAt <= Date.now()
        || view.session.tuple.clientId !== start.clientId || sessionOriginOf(view.session.tuple.accessToken) !== start.sessionOrigin) return undefined;
    return { connectionId, types };
};
const MAX_STARTS = 5;
// This lifetime gates callback capabilities; personal status identities outlive it until settlement.
export const CONNECTION_START_LIFETIME_MS = 15 * 60 * 1000;

const tab = (): Storage | undefined => {
    try {
        return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
    } catch {
        return undefined;
    }
};

const readStarts = (store: Storage | undefined): Record<string, ConnectionStart> => {
    try {
        const parsed = JSON.parse(store?.getItem(STARTS) ?? '{}');
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

/** Personal recovery identities stay until settlement; admission never evicts one to make room. */
export const rememberConnectionStart = (start: ConnectionStart, now = Date.now(), store = tab()): boolean => {
    if (!store) return false;
    if (start.schema === 2) { const sanitized = sanitizedPersonalStart(start); if (!sanitized) return false; start = sanitized; }
    if (start.schema === 2 && (!start.sessionOrigin || !start.scope.patientId || start.actor !== 'Patient/' + start.scope.patientId
        || !start.epoch || !start.clientId || !/^https:\/\//.test(start.returnOrigin))) return false;
    const existing = Object.values(readStarts(store));
    const prior = existing.find(held => held.attemptId === start.attemptId);
    if (prior?.schema === 2 && JSON.stringify(sanitizedPersonalStart(prior)) !== JSON.stringify(start)) return false;
    const personal = existing.filter(held => held.schema === 2 && held.attemptId !== start.attemptId);
    const returned = capturedConnectionReturn(store)?.start;
    if (start.schema === 2 && returned?.schema === 2) return false;
    const retained = existing.filter(held => held.schema !== 2 && held.attemptId !== start.attemptId && held.expiresAt > now)
        .sort((a, b) => b.expiresAt - a.expiresAt);
    if (personal.length + 1 > MAX_STARTS) return false;
    const starts = [...personal, ...retained.slice(0, MAX_STARTS - personal.length - 1)];
    try {
        store.setItem(STARTS, JSON.stringify(Object.fromEntries([start, ...starts].map((held) => [held.attemptId, held]))));
        return true;
    } catch {
        return false;
    }
};

/**
 * Takes the claim and attempt out of the address at once, before any route or sign-in guard runs, and keeps them
 * only against the start this tab made for that attempt. A claim with no matching live start is never kept.
 */
export const captureConnectionReturn = (
    href: string = typeof window === 'undefined' ? '' : window.location.href,
    replace: (url: string) => void = (url) => window.history.replaceState(null, '', url),
    now = Date.now(),
    store = tab(),
): CapturedReturn | undefined => {
    const claim = claimFrom(href);
    const attemptId = attemptFrom(href);
    if (!claim && !attemptId) return undefined;
    try {
        replace(withoutClaim(href));
    } catch {
        // An embedded frame may refuse replaceState; the claim is spent on first use either way.
    }
    const starts = readStarts(store);
    const stored = attemptId ? starts[attemptId] : undefined;
    const start = stored?.schema === 2 ? sanitizedPersonalStart(stored) : stored;
    // An unresolved personal return is kept until exact settlement or its owner retires it; no later callback,
    // matched, consumed, unmatched or practice-shaped, may replace it, spend a claim or move a start.
    if (capturedConnectionReturn(store)?.start?.schema === 2) return { ...(attemptId ? { attemptId } : {}), ...(start ? { start } : {}), capturedAt: now, claimLost: true };
    if (attemptId && start) {
        delete starts[attemptId];
        try {
            store?.setItem(STARTS, JSON.stringify(starts));
        } catch {
            // The start is matched once here either way; a copy left behind is matched by nothing.
        }
    }
    let live = Boolean(start && start.expiresAt > now);
    if (live && start?.schema === 2) {
        try {
            const address = new URL(href);
            live = address.origin === start.returnOrigin && address.hash.split('?')[0] === '#' + start.returnPath;
        } catch { live = false; }
    }
    const captured: CapturedReturn = {
        ...(attemptId ? { attemptId } : {}),
        ...(start ? { start } : {}),
        ...(start && !live ? { expired: true } : {}),
        ...(claim && live ? { claim } : {}),
        capturedAt: now,
    };
    personalReturn = start?.schema === 2 ? captured : undefined;
    personalCaptureViewer = start?.schema === 2 ? writeThroughViewer() : undefined;
    const persisted = start?.schema === 2 ? { ...captured, claim: undefined, claimLost: true } : captured;
    try {
        store?.setItem(RETURNED, JSON.stringify(persisted));
    } catch {
        // Unkept, the return screen says the attempt could not be finished here rather than nothing at all.
    }
    return captured;
};

/** The return captured in this tab, if any; it stays until the return screen hands it over or refuses it. */
export const capturedConnectionReturn = (store = tab()): CapturedReturn | undefined => {
    if (personalReturn) return personalReturn;
    try {
        const parsed = JSON.parse(store?.getItem(RETURNED) ?? 'null');
        if (!parsed || typeof parsed !== 'object' || typeof parsed.capturedAt !== 'number') return undefined;
        if (parsed.start?.schema === 2) {
            const start = sanitizedPersonalStart(parsed.start);
            return start ? { attemptId: parsed.attemptId, start, capturedAt: parsed.capturedAt, ...(parsed.expired ? { expired: true } : {}), claimLost: true } : undefined;
        }
        return parsed;
    } catch {
        return undefined;
    }
};

/** Forgets the captured return, so its one-time claim is never handed over twice. */
export const forgetConnectionReturn = (store = tab()): void => {
    personalReturn = undefined;
    personalCaptureViewer = undefined;
    try {
        store?.removeItem(RETURNED);
    } catch {
        // Nothing kept, nothing to forget.
    }
};

/** The server session origin a token names, read for comparison only; it grants nothing in the browser. */
export const sessionOriginOf = (accessToken: string | undefined): string | undefined => {
    try {
        const payload = accessToken?.split('.')[1];
        if (!payload) return undefined;
        const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
        return typeof json?.origin_jti === 'string' ? json.origin_jti : undefined;
    } catch {
        return undefined;
    }
};

export type PersonalConnectionBinding = Pick<PersonalConnectionStart, 'actor' | 'scope' | 'practice' | 'epoch' | 'sessionOrigin' | 'portal' | 'clientId' | 'returnOrigin' | 'returnPath'>;
const samePersonalBinding = (start: ConnectionStart, binding: PersonalConnectionBinding): start is PersonalConnectionStart => start?.schema === 2
    && start.actor === binding.actor && start.scope?.kind === 'personal' && start.scope.patientId === binding.scope.patientId
    && start.actor === 'Patient/' + start.scope.patientId && start.epoch === binding.epoch && Boolean(start.epoch)
    && start.sessionOrigin === binding.sessionOrigin && Boolean(start.sessionOrigin) && start.portal === binding.portal
    && start.clientId === binding.clientId && Boolean(start.clientId) && start.returnOrigin === binding.returnOrigin
    && start.returnPath === binding.returnPath && start.practice === binding.practice && typeof start.opening === 'string' && Boolean(start.opening)
    && typeof start.attemptId === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(start.attemptId);
export const personalConnectionAttempts = (binding: PersonalConnectionBinding, _now = Date.now(), store = tab()): PersonalConnectionStart[] => {
    const returned = capturedConnectionReturn(store)?.start;
    const values = [...Object.values(readStarts(store)), ...(returned ? [returned] : [])];
    const found = new Map<string, PersonalConnectionStart>();
    for (const value of values) {
        if (value?.schema !== 2) continue;
        const start = sanitizedPersonalStart(value);
        if (start && samePersonalBinding(start, binding)) found.set(start.attemptId, start);
    }
    return [...found.values()].sort((a, b) => b.expiresAt - a.expiresAt);
};
export const retirePersonalConnectionAttempt = (expected: PersonalConnectionStart, store = tab()): void => {
    const same = (start: ConnectionStart | undefined) => Boolean(start && samePersonalBinding(start, expected)
        && start.attemptId === expected.attemptId && start.opening === expected.opening && start.expiresAt === expected.expiresAt);
    try {
        const starts = readStarts(store);
        if (same(starts[expected.attemptId])) { delete starts[expected.attemptId]; store?.setItem(STARTS, JSON.stringify(starts)); }
        const returned = JSON.parse(store?.getItem(RETURNED) ?? 'null') as CapturedReturn | null;
        if (same(returned?.start)) store?.removeItem(RETURNED);
        if (same(personalReturn?.start)) { personalReturn = undefined; personalCaptureViewer = undefined; }
    } catch { /* Unretired metadata permits only another status read. */ }
};
export const consumePersonalConnectionClaim = (attemptId: string, claim: string, store = tab()): boolean => {
    if (personalReturn?.start?.schema !== 2 || personalReturn.attemptId !== attemptId || personalReturn.claim !== claim) return false;
    personalReturn = { ...personalReturn, claim: undefined, claimLost: true };
    try {
        if (!store) return false;
        const serialized = JSON.stringify(personalReturn);
        store.setItem(RETURNED, serialized);
        return store.getItem(RETURNED) === serialized;
    } catch { return false; }
};
