import type { HistoryRow } from './collapseHistory';

// - tab filters over ONE collapsed stream, not three separate feeds.
//
// WHY "ALL" IS THE DEFAULT AND THE TABS ONLY NARROW. The strongest anomaly signal in this feed is a
// SEQUENCE: "Emily accessed at 2:14 changed a medication at 2:22" reads as one story, and that story
// is the whole reason a patient can spot something wrong. Splitting the feed into separate lists
// destroys that adjacency and makes them reconcile timestamps by hand. The tabs exist to answer ONE
// question at a time when someone wants to; they must not become the only way to read the feed.
//
// They also filter the SAME collapsed rows the default view renders, so there is no second definition
// of "what counts as access" that could drift from the first - the failure mode that made
// practitionerBookingReadiness disagree with the booking flow.
export type HistoryTabId = 'all' | 'access' | 'changes' | 'visits';

export interface HistoryTab {
    id: HistoryTabId;
    label: string;
}

export const HISTORY_TABS: readonly HistoryTab[] = [
    { id: 'all', label: 'All' },
    // Short patient words, not log vocabulary ("Access" / "Audit").
    { id: 'access', label: 'Viewed' },
    { id: 'changes', label: 'Changes' },
    { id: 'visits', label: 'Visits' },
];

// Which row kinds each tab shows.
//
// Sessions sit under ACCESS rather than in a tab of their own: signing in IS access to the account,
// and the directional icons already keep the two visually distinct. If a patient's own sign-ins ever
// start drowning out access by other people, the answer is to collapse them ("You signed in 3 times
// today"), not to hide them behind a fifth tab.
//
// Every kind must appear in at least one non-"all" tab. A tab set that silently drops a kind would
// hide activity while looking complete, which is the exact failure this feature exists to prevent - a
// test asserts it rather than leaving it to review.
const TAB_KINDS: Readonly<Record<Exclude<HistoryTabId, 'all'>, ReadonlySet<HistoryRow['kind']>>> = {
    access: new Set<HistoryRow['kind']>(['access', 'session', 'proxySession']),
    changes: new Set<HistoryRow['kind']>(['change']),
    visits: new Set<HistoryRow['kind']>(['visit', 'conference', 'reminder', 'joinAttempt']),
};

export function filterRowsForTab(rows: HistoryRow[], tab: HistoryTabId): HistoryRow[] {
    // An unrecognised tab shows everything rather than nothing. Failing toward MORE of the record is
    // the standing direction for this feed (design §6): an empty screen reads as "nobody touched your
    // record", and that is the one thing it must never say by accident.
    const kinds = TAB_KINDS[tab as Exclude<HistoryTabId, 'all'>];
    if (!kinds) return rows;

    return rows.filter((row) => kinds.has(row.kind));
}
