import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, FileClock, ListFilter, Search, X } from "lucide-react";

import { usePatientRecordStream } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { groupEventsByMonth, type RecordEvent, type RecordMonth } from "../../../../../utils/patientRecordStream";
import {
    activeFilterCount,
    appliedChips,
    applyRecordFilters,
    deriveFacets,
    eventMatchesSearch,
    withoutFacet,
    type RecordFilters,
} from "../../../../../utils/patientRecordFacets";
import RecordEventRow from "./RecordEventRow";
import ConditionHeader from "./ConditionHeader";
import HealthSummary from "./HealthSummary";
import RecordFilterSheet from "./RecordFilterSheet";
import RecordDetailOverlay, { opensInPane, useRecordDetailOpen, useTwoPanes } from "./RecordDetailOverlay";
import PatientRecordNav from "../PatientRecordNav";
import { PATIENT_RECORD_DESTINATIONS } from "../../../patientRecordNav";
import { RecordPracticeNote, useGovernedPage, useRecordPractice, useRetireOnPracticeChange, viewForPractice } from "../../../../../contexts/RecordPracticeContext";
import "./RecordStream.css";

const READINGS_PATH = PATIENT_RECORD_DESTINATIONS.find((destination) => destination.id === "personal-readings")?.to;

/**
 * MY VISITS & RESULTS - the stream, the two lenses over it, and the facets., steps 2 and 3.
 *
 * THE ORGANISING RULE: a record holds two kinds of thing and they want opposite treatments. **EVENTS
 * happened**, so each opens onto what it produced, newest first. **STATE is true now**, so it belongs on
 * one page with no dates to navigate. `History` is the event lens; `Now` is the state lens.
 *
 * WHAT IT REPLACES: thirteen flat lists a patient has to know the names of. A patient looking for
 * "the appointment where he ordered the blood test" cannot find it under *Clinical Impressions*.
 *
 * Every measurement is the deck's own, in RecordStream.css. With room for two panes the list keeps a
 * 360px column and whatever is open sits beside it; on a phone the open visit is the page.
 */

type Lens = "now" | "history";

const medicineKey = (event: RecordEvent) =>
    event.kind === "imported-medication" ? event.medicineName?.toLowerCase() : undefined;

const groupHistoryRows = (months: readonly RecordMonth[]) => {
    const medicines = new Map<string, RecordEvent[]>();
    for (const { events } of months) {
        for (const event of events) {
            const key = medicineKey(event);
            if (!key) continue;
            const orders = medicines.get(key);
            if (orders) orders.push(event);
            else medicines.set(key, [event]);
        }
    }
    // A group sits at its newest matching order. The disclosure keeps each order's original date.
    const earlierOrders = new Set<RecordEvent>();
    const groups = new Map<RecordEvent, RecordEvent[]>();
    for (const orders of medicines.values()) {
        if (orders.length < 2) continue;
        groups.set(orders[0], orders);
        for (const earlier of orders.slice(1)) earlierOrders.add(earlier);
    }
    return {
        groups,
        months: months.map((month) => ({
            ...month,
            events: month.events.filter((event) => !earlierOrders.has(event)),
        })).filter((month) => month.events.length > 0),
    };
};

/** Read ONCE per render rather than inside the date rules, which are all tested against a passed-in day. */
const todayKeyOf = (): string => {
    const at = new Date();
    return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
};

export const RecordStream = () => {
    const { events, showPractice, loading, error, partialError, measurementCount, failedParts, incompleteParts } = usePatientRecordStream();
    const [searchParams, setSearchParams] = useSearchParams();

    // Back from a page History opened returns its filters and search, which this entry kept when the page opened.
    const returned = (useLocation().state as { history?: { filters: RecordFilters; query: string } } | null)?.history;
    const [ownFilters, setFilters] = useState<RecordFilters>(() => returned?.filters ?? {});
    // Page 1 is the headings. The dated list shows only "everything about one condition", so clearing
    // that condition returns to the headings.
    const lens: Lens = ownFilters.about ? "history" : "now";
    // Under a record shell, Where IS the shell's practice: one choice, never two that can disagree. Every Where the
    // sheet offers goes to the shell, a practice from the record that is no longer one of the patient's included.
    const { governed, practice, choose } = useRecordPractice();
    const filters = useMemo<RecordFilters>(
        () => (governed ? { ...ownFilters, where: practice?.id, whereLabel: practice?.name } : ownFilters),
        [governed, practice, ownFilters],
    );
    const applyFilters = useCallback((next: RecordFilters) => {
        if (!governed) {
            setFilters(next);
            return;
        }
        const named = next.where ? events.find((event) => event.organizationId === next.where)?.organizationName : undefined;
        choose(next.where ? { id: next.where, name: named ?? "A practice" } : undefined);
        setFilters({ ...next, where: undefined, whereLabel: undefined });
    }, [governed, choose, events]);
    const [query, setQuery] = useState(() => returned?.query ?? "");
    const [filtersOpen, setFiltersOpen] = useState(false);
    const navigate = useNavigate();
    const location = useLocation();
    const detailOpen = useRecordDetailOpen();
    // Only the History lens lists by practice; the Now summary is the whole record, so it carries no practice claim.
    useGovernedPage(lens === "history");
    const twoPanes = useTwoPanes();

    /**
 * ARRIVING WITH A CONDITION ALREADY CHOSEN - what the health summary's condition rows open
 * onto, and the deck's *"Everything about one condition"* screen.
 *
 * The parameter is CONSUMED, not left in the address bar. Left there it survives every later
 * change the reader makes - clear the chip, and a reload silently puts it back, so the record
 * appears to refuse to unfilter. Seed once, then remove it.
 */
    useEffect(() => {
        if (!searchParams.has("lens")) return;
        const next = new URLSearchParams(searchParams);
        next.delete("lens");
        setSearchParams(next, { replace: true });
    }, [searchParams, setSearchParams]);


    const about = searchParams.get("about");
    useEffect(() => {
        if (!about) return;
        setFilters({ about, aboutLabel: searchParams.get("name") ?? undefined });
        const next = new URLSearchParams(searchParams);
        next.delete("about");
        next.delete("name");
        setSearchParams(next, { replace: true });
    }, [about, searchParams, setSearchParams]);

    const shown = useMemo(
        () => applyRecordFilters(events, filters).filter((event) => eventMatchesSearch(event, query)),
        [events, filters, query],
    );
    const months = useMemo(() => groupEventsByMonth(shown), [shown]);
    const history = useMemo(() => groupHistoryRows(months), [months]);
    const practiceView = useMemo(() => viewForPractice(events, practice, (event) => event.organizationId), [events, practice]);
    // A visit or result left open from before the practice, patient or viewer changed is not shown under the new one.
    useRetireOnPracticeChange(() => {
        if (detailOpen) navigate(location.pathname.replace(/\/(visit|result)\/[^/]+\/?$/, ""), { replace: true });
    });
    const facets = useMemo(() => deriveFacets(events, filters), [events, filters]);
    const openRow = useCallback((to: string) => {
        const kept = { filters: ownFilters, query };
        navigate(location.pathname + location.search, { replace: true, state: { ...(location.state as object | null), history: kept } });
        // The opened page carries them too, so its breadcrumb back to History can return them.
        navigate(to, { state: { historyReturn: kept } });
    }, [navigate, location, ownFilters, query]);
    // History stays mounted across a condition view on this same page, so Back to a kept entry restores it here too.
    useEffect(() => {
        if (!returned) return;
        setFilters(returned.filters);
        setQuery(returned.query);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.key]);
    const chips = useMemo(() => appliedChips(facets, filters), [facets, filters]);
    const setCount = activeFilterCount(filters);
    // The name the About chip is showing - derived once rather than looked up twice, so the header
    // and the chip can never disagree about what the record is filtered to.
    const aboutName = chips.find((chip) => chip.key === "about")?.label;
    const narrowed = setCount > 0 || query.trim().length > 0;

    /**
     * WITH TWO PANES, THE NEWEST THING IS ALREADY OPEN - the deck's laptop and tablet frames arrive with
     * the top row open beside the list, and an empty second pane would be a column of nothing. Replaced
     * rather than pushed, so Back does not step through a page the patient never chose.
     */
    // Only a row that opens in the pane: a page of its own would carry the reader away from the record unasked.
    const firstOpenable = months.flatMap((month) => month.events).find((event) => event.to && opensInPane(event.to))?.to;
    useEffect(() => {
        if (!twoPanes || lens !== "history" || !filters.about || detailOpen || loading || !firstOpenable) return;
        if (searchParams.has("lens")) return;
        navigate(firstOpenable, { replace: true });
    }, [twoPanes, lens, filters.about, detailOpen, loading, firstOpenable, navigate, searchParams]);
    // Leaving one condition's records returns to the headings, with the condition chip cleared.
    const backToHeadings = useCallback(() => {
        setFilters({});
        setQuery("");
    }, []);
    // A visit or result opens beside whichever list is showing, or in its place on a phone.
    const paneMode = detailOpen || (lens === "history" && twoPanes);

    return (
        <div className={detailOpen ? "ahr-rs ahr-rs--open" : "ahr-rs"}>
            {/* 🔻 NO HEADING HERE, AND THAT IS THE FIX RATHER THAN AN OMISSION.
                🔴 Seen in a browser 2026-08-26: the page carried the title TWICE, stacked — the shell’s
                own `h2` in `PatientPage.tsx:734`, then this one directly under it. Every source test
                passed, because each half is correct on its own and nothing renders the two together.
                ⚠️ It is the same defect card 742 fixed on the tasks page — *"stops naming itself twice
                one line apart"* — arriving on the record from the other direction.
                ⭐ THE SHELL OWNS THE TITLE. This surface is mounted inside it and must not add one. */}
            {/* 🗂️ TWO EQUAL HALVES on a sunken ground — the deck's `.tabs`, and the same shape the
                task list uses. ⛔ Not a row of chips: there are exactly two lenses and there will not
                be a third, so a control that can grow is the wrong promise. */}
            {/* The shared segmented control draws it; the page keeps only the two equal columns. */}
            <div
                className={`${paneMode ? "ahr-rs-panes ahr-rs-panes--two" : "ahr-rs-panes"}${
                    detailOpen ? " ahr-rs-panes--open" : ""
                }`}
            >
            <div className="ahr-rs-list">
            {lens === "history" && (
                <>
                    <button type="button" onClick={backToHeadings} className="ak-link ahr-rs-tohead">
                        Back to My Visits &amp; Results
                    </button>
                    {/* 🔎 ONE BAR: a box that searches, and one control that opens every facet.
                        🚨 Spencer: *"all of these selects in a row won't work in the real world, they
                        already run off the screen."* ⇒ The facet count is fixed and the width is not, so
                        a permanent row of selects cannot be made to fit at any size. */}
                    <div className="ahr-rs-fbar">
                        <label className="ahr-rs-search">
                            <Search aria-hidden="true" />
                            {/* 🚨 AND IT SEARCHES CONTENTS. The record's other box matches SECTION NAMES
                                and says so in its own empty state — a patient typing `metformin` is told
                                nothing matches while the medicine sits one tap away. ⛔ A rebuild that
                                kept that behaviour would have rebuilt the lie. */}
                            <input
                                value={query}
                                onChange={(changed) => setQuery(changed.target.value)}
                                placeholder="Search or filter your record"
                                aria-label="Search your record"
                                className={`ak-field ak-field--search${query ? " ak-field--trailing" : ""}`}
                            />
                            {query && (
                                <button
                                    type="button"
                                    onClick={() => setQuery("")}
                                    aria-label="Clear your search"
                                    className="ahr-rs-search-clear"
                                >
                                    <X className="size-[14px]" aria-hidden="true" />
                                </button>
                            )}
                        </label>
                        <button
                            type="button"
                            onClick={() => setFiltersOpen(true)}
                            className="btn btn-blue-ghost ahr-rs-fbtn"
                        >
                            <ListFilter aria-hidden="true" />
                            Filters
                            {setCount > 0 && (
                                <b className="ahr-count-badge">{setCount}</b>
                            )}
                        </button>
                    </div>

                    {/* 🏷️ WHAT THE READER CHOSE, AND NOTHING ELSE.
                        ⚖️ Quieter than the control that made it: the chips take the same tint the Filters
                        button wears when it is active, so the two read as one state rather than competing.
                        ⭐ The bar is EMPTY until something is filtered, which is the trade that let one
                        control replace a row of selects. */}
                    {chips.length > 0 && (
                        <div className="ahr-rs-chips">
                            {chips.map((chip) => (
                                <button
                                    key={chip.key}
                                    type="button"
                                    onClick={() => applyFilters(withoutFacet(filters, chip.key))}
                                    className="ak-pill ak-pill--info"
                                >
                                    {chip.label}
                                    <X aria-hidden="true" />
                                    <span className="sr-only">Remove this filter</span>
                                </button>
                            ))}
                            <button
                                type="button"
                                onClick={() => applyFilters({})}
                                className="ak-link"
                            >
                                Clear
                            </button>
                        </div>
                    )}
                    <RecordPracticeNote view={practiceView} />
                </>
            )}

            {lens === "now" ? (
                <HealthSummary stream={{ events, loading, failedParts, incompleteParts }} />
            ) : loading ? (
                /* A LOADING RECORD IS NOT AN EMPTY ONE, and on a health record the difference is
 between a slow page and a frightening one. */
                <div className="mt-4 space-y-1">
                    {[0, 1, 2].map((row) => (
                        <Skeleton key={row} className="h-[91px] w-full rounded-none" />
                    ))}
                </div>
            ) : error ? (
                <p className="ak-notice ak-notice--error mt-6" role="alert">
                    We could not load your record just now. Please try again.
                </p>
            ) : partialError && shown.length === 0 && !narrowed ? (
                <p className="ak-notice ak-notice--error mt-6" role="alert">{partialError} Please try again.</p>
            ) : shown.length === 0 ? (
                /* A FILTERED-EMPTY RECORD IS NOT AN EMPTY RECORD, and telling a patient their record
 is empty when they have merely over-narrowed it is the most alarming sentence this
 screen can produce. Two different states, and the narrowed one offers the way out. */
                narrowed ? (
                    <>
                    {/* A row that could not be read could still match, so a filter never hides that, and "nothing
                        matches" speaks only for what was read. */}
                    {partialError && <p className="ak-notice ak-notice--error mt-6" role="alert">{partialError}</p>}
                    <EmptyState
                        icon={Search}
                        title={partialError ? "Nothing that could be read matches what you asked for" : "Nothing matches what you asked for"}
                        description="Try removing a filter, or search for something else."
                        action={
                            <button
                                type="button"
                                onClick={() => {
                                    applyFilters({});
                                    setQuery("");
                                }}
                                className="btn btn-blue-ghost-sm"
                            >
                                Clear everything
                            </button>
                        }
                    />
                    </>
                ) : (
                    // History lists events only, so conditions and allergies (including brought-in ones) may exist under Now.
                    <EmptyState
                        icon={FileClock}
                        title="No visits or results yet"
                        description={(measurementCount > 0 && READINGS_PATH
                            ? "Your readings and measurements are on their own page. "
                            : "") + "Visits, results, prescriptions, conditions and readings appear here as they happen, from every practice you see."}
                        action={
                            <div className="flex flex-wrap justify-center gap-2">
                                {/* Readings that belong to no visit or result are not History events, and Now does not list them. */}
                                {measurementCount > 0 && READINGS_PATH && (
                                    <button type="button" onClick={() => navigate(READINGS_PATH)} className="btn btn-blue-ghost-sm">
                                        Show readings
                                    </button>
                                )}
                                <button type="button" onClick={backToHeadings} className="btn btn-blue-ghost-sm">
                                    Back to My Visits &amp; Results
                                </button>
                            </div>
                        }
                    />
                )
            ) : (
                <>
                    {/* Rows from an earlier read stay, but a part that failed to load is named above them:
                        they may be out of date or incomplete. */}
                    {partialError && (
                        <p className="ak-notice ak-notice--error mb-4" role="alert">{partialError} Please try again.</p>
                    )}
                    {/* 🔎 EVERYTHING ABOUT ONE CONDITION. ⛔ Only when a condition IS the filter: over an
                        unfiltered stream this would summarise nothing, and over a Where or When filter it
                        would summarise the wrong thing. */}
                    {filters.about && aboutName && (
                        <ConditionHeader
                            conditionId={filters.about}
                            name={aboutName}
                            events={shown}
                        />
                    )}
                    {history.months.map((month) => (
                        <section key={month.key} aria-label={month.label}>
                            <p className="ahr-rs-month">{month.label}</p>
                            {month.events.map((event) => {
                                const orders = history.groups.get(event);
                                if (!orders) return <RecordEventRow
                                    key={event.id}
                                    event={event}
                                    showPractice={showPractice}
                                    selected={paneMode && event.to === location.pathname}
                                    onOpen={openRow}
                                />;
                                return (
                                    <details key={event.id} className="group">
                                        <summary className="ak-card ahr-rs-ev cursor-pointer">
                                            <span className="ahr-rs-body">
                                                <b className="ahr-rs-title">{event.title}</b>
                                                <span className="ahr-rs-sub">{orders.length} prescription records</span>
                                            </span>
                                            <ChevronDown className="ahr-rs-go group-open:rotate-180" aria-hidden="true" />
                                        </summary>
                                        <div className="pl-4">
                                            {groupEventsByMonth(orders).map((orderMonth) => (
                                                <div key={orderMonth.key}>
                                                    <p className="ahr-rs-month">{orderMonth.label}</p>
                                                    {orderMonth.events.map((order) => (
                                                        <RecordEventRow key={order.id} event={order} showPractice={showPractice} onOpen={openRow} />
                                                    ))}
                                                </div>
                                            ))}
                                        </div>
                                    </details>
                                );
                            })}
                        </section>
                    ))}
                </>
            )}

            <RecordFilterSheet
                open={filtersOpen}
                onOpenChange={setFiltersOpen}
                events={events}
                filters={filters}
                onApply={applyFilters}
                todayKey={todayKeyOf()}
            />

            {/* 🗂️ THE CATEGORIES SURVIVE AS THE SECOND WAY IN.
                ⭐ And its search box stays exactly as built — Spencer, 2026-08-25, ruling against the
                deck's own browse-by-kind drawing. ⇒ `2026-08-25-my-records-keeps-its-search.md` */}
            <div className="mt-6">
                <PatientRecordNav variant="index" />
            </div>
            </div>

            {/* A visit or a result opens BESIDE this, or in its place on a phone, and this keeps
                rendering either way. Everything the patient narrowed the record with - the chips, the
                search term - is local state in this component, so the only thing that protects it is
                not unmounting. */}
            <RecordDetailOverlay />
            </div>
        </div>
    );
};

export default RecordStream;
