import { environment } from '../environments/environment';

// Held writes, kept so a save can be finished after a reload, belong to the stack they were made on.
// Live and Sandbox share this origin and its storage, and entering or leaving Sandbox reloads the page:
// a hold read on the other side would resend a Sandbox write into the live practice, or the reverse.
// Each key is stored as `<key>@<stack>`. Callers keep their own key names, and listing (key/length)
// only sees this stack's keys, so prefix scans still work. Sweeps that match on a key's start still match.
const suffix = () => '@' + environment.stackStoragePrefix;

/** The caller's key for a raw storage key written on this stack, else null (a StorageEvent key, say). */
export const ownStackKey = (raw: string | null | undefined): string | null =>
    raw && raw.endsWith(suffix()) ? raw.slice(0, -suffix().length) : null;

/** A Storage that reads and writes only this stack's entries in the given area. */
export const stackScopedStorage = (area: () => Storage | null | undefined): Storage => {
    const store = (): Storage => {
        const found = area();
        if (!found) throw new Error('Storage is unavailable.');
        return found;
    };
    const own = (): string[] => {
        const target = store();
        const keys: string[] = [];
        for (let index = 0; index < target.length; index += 1) {
            const key = ownStackKey(target.key(index));
            if (key !== null) keys.push(key);
        }
        return keys;
    };
    return {
        getItem: (key) => store().getItem(key + suffix()),
        setItem: (key, value) => store().setItem(key + suffix(), value),
        removeItem: (key) => store().removeItem(key + suffix()),
        clear: () => { const target = store(); own().forEach((key) => target.removeItem(key + suffix())); },
        key: (index) => own()[index] ?? null,
        get length() { return own().length; },
    };
};

const named = (name: 'localStorage' | 'sessionStorage') => (): Storage | undefined =>
    typeof window !== 'undefined' ? window[name] : (globalThis as Record<string, unknown>)[name] as Storage | undefined;

export const stackLocalStorage: Storage = stackScopedStorage(named('localStorage'));
export const stackSessionStorage: Storage = stackScopedStorage(named('sessionStorage'));

// A hold kept before holds were stored per stack sits under the bare key. It cannot say which stack it was made on, so
// it is only ever read: the guard it belongs to refuses the one save it matches, and nothing resends, resumes or clears it.
const STACK_SUFFIX = /@akashic_[^@]*$/;
type Area = () => Storage | null | undefined;

// Absent and unreadable are different answers: a hold that is there but cannot be read may still be pending, so it holds.
type Raw = { kind: 'absent' } | { kind: 'unreadable' } | { kind: 'present'; value: unknown };
const rawIn = (area: Area, key: string): Raw => {
    if (STACK_SUFFIX.test(key)) return { kind: 'absent' };
    let raw: string | null | undefined;
    try {
        raw = area()?.getItem(key);
    } catch {
        return { kind: 'unreadable' };
    }
    if (raw == null) return { kind: 'absent' };
    try {
        return { kind: 'present', value: JSON.parse(raw) };
    } catch {
        return { kind: 'unreadable' };
    }
};

// A stored shape is offered whole (with no entry key), and by entry: each item of a list, each [key, value] pair of a
// list, and each property of an object keyed by holder (with its key). A matcher for a whole record checks the key is absent.
const candidates = (value: unknown): [unknown, string | undefined][] => {
    if (Array.isArray(value)) {
        return value.map((item): [unknown, string | undefined] =>
            Array.isArray(item) && item.length === 2 && typeof item[0] === 'string' ? [item[1], item[0]] : [item, undefined]);
    }
    if (value && typeof value === 'object') {
        return [[value, undefined], ...Object.entries(value).map(([entryKey, entry]): [unknown, string | undefined] => [entry, entryKey])];
    }
    return [];
};

/** Whether a pre-release hold under this exact key matches the save about to start; one that cannot be read holds. */
export const legacyHoldMatches = (area: Area, key: string, matches: (entry: any, entryKey?: string) => boolean): boolean => {
    const found = rawIn(area, key);
    if (found.kind === 'unreadable') return true;
    if (found.kind === 'absent') return false;
    return candidates(found.value).some(([entry, entryKey]) => {
        try {
            return Boolean(entry) && typeof entry === 'object' && matches(entry, entryKey);
        } catch {
            return false;
        }
    });
};

/**
 * Whether a pre-release hold sits under a key that names one save. Whatever is there holds, a shape it cannot read
 * included, unless the whole record proves that save settled.
 */
export const legacyExactHold = (area: Area, key: string, settled: (value: any) => boolean = () => false): boolean => {
    const found = rawIn(area, key);
    if (found.kind === 'absent') return false;
    if (found.kind === 'unreadable') return true;
    try {
        return !settled(found.value);
    } catch {
        return true;
    }
};

/** Whether any pre-release value sits under this exact key, read or not. */
export const legacyHoldPresent = (area: Area, key: string): boolean => rawIn(area, key).kind !== 'absent';

/** The bare keys a pre-release hold could sit under that start with this prefix; 'unreadable' when they cannot be listed. */
export const legacyHoldKeys = (area: Area, prefix: string): string[] | 'unreadable' => {
    const keys: string[] = [];
    try {
        const target = area();
        for (let index = 0; index < (target?.length ?? 0); index += 1) {
            const key = target?.key(index);
            if (key && key.startsWith(prefix) && !STACK_SUFFIX.test(key)) keys.push(key);
        }
    } catch {
        return 'unreadable';
    }
    return keys;
};

export const legacyLocal: Area = named('localStorage');
export const legacySession: Area = named('sessionStorage');

/** Whether a pre-release session hold kept as [holder, value] entries under this key names this holder. */
export const legacySessionHolder = (key: string, holder: string): boolean =>
    legacyHoldMatches(legacySession, key, (_value, entryKey) => entryKey === holder);

/** Said when a pre-release hold blocks a save: it may still finish, and it cannot be checked from this stack. */
export const LEGACY_HOLD_MESSAGE = "We couldn't confirm your earlier save. Check whether it went through. If you're unsure, contact Akashic support.";

/** Refuses a save that a matching pre-release hold may already have made. */
export class LegacyHoldError extends Error {
    constructor() {
        super(LEGACY_HOLD_MESSAGE);
        this.name = 'LegacyHoldError';
    }
}

/** A name (an IndexedDB database, say) kept apart per stack. */
export const stackScopedName = (name: string): string => name + suffix();
