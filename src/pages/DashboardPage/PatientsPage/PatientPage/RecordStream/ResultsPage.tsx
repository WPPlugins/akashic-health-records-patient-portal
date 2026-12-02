import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { usePatientRecordStream } from "../../../../../hooks/usePatientRecordStream";
import { useKeptScroll, useKeptTab } from "../../../../../hooks/useKeptPlace";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { RecordNameFilter, matchesRecordName } from "../../../../../components/RecordNameFilter/RecordNameFilter";
import { recentEmptyTitle, recentResults, withBodySite } from "../../../../../utils/recordHeadings";
import { groupEventsByMonth } from "../../../../../utils/patientRecordStream";
import { PATIENT_RECORD_DESTINATIONS } from "../../../patientRecordNav";
import RecordEventRow from "./RecordEventRow";
import RecordTabs, { type RecordTab } from "./RecordTabs";
import "./RecordStream.css";

/** The pages that hold the rest of what a result is made of, each reachable from here. */
const MORE = ["personal-readings", "imaging-studies", "media"]
    .map((id) => PATIENT_RECORD_DESTINATIONS.find((destination) => destination.id === id))
    .filter((destination): destination is NonNullable<typeof destination> => Boolean(destination));

/** The reads Test results is made of: reports and readings. Either missing leaves the page unknown in part. */
const PARTS = ["test results", "measurements"];
const TABS: readonly RecordTab[] = ["current", "history"];

/**
 * TEST RESULTS, page 2 of My Visits & Results.
 *
 * Reports and laboratory readings, as the Test results heading counts them.
 * The last 12 months show first; older results, and any with no date, are under History.
 */
export const ResultsPage = () => {
    const stream = usePatientRecordStream();
    // Back from a result returns to the same tab and place.
    const [tab, setTab] = useKeptTab("ahr-record-results", TABS);
    const [nameQuery, setNameQuery] = useState("");
    const searching = Boolean(nameQuery.trim());
    const { recent, older } = useMemo(() => recentResults(stream.events, Date.now()), [stream.events]);
    // Under month headings in both tabs: a row shows only its day, so the heading carries the month and year.
    const recentMonths = useMemo(() => groupEventsByMonth(recent), [recent]);
    const years = useMemo(() => groupEventsByMonth(older), [older]);
    const matches = searching ? groupEventsByMonth([...recent, ...older]
        .filter(event => matchesRecordName(nameQuery, event.lead, event.title))) : [];

    const failed = Boolean(stream.failedParts?.some((part) => PARTS.includes(part)));
    const incomplete = stream.incompleteParts.some((part) => PARTS.includes(part));
    // An empty message is said only after both reads answered in full.
    const answeredInFull = !stream.loading && !failed && !incomplete;
    useKeptScroll("ahr-record-results", !stream.loading);

    return (
        <div className="ahr-rs">
            {stream.loading ? (
                <div className="mt-4 space-y-1">
                    {[0, 1, 2].map((row) => (
                        <Skeleton key={row} className="h-[91px] w-full rounded-none" />
                    ))}
                </div>
            ) : (
                <>
                    {recent.length + older.length > 0 && (
                        <RecordNameFilter label="Filter test results by name" value={nameQuery} onChange={setNameQuery} />
                    )}
                    {!searching && <RecordTabs
                        tab={tab}
                        onChange={setTab}
                        label="Which test results to show"
                        currentLabel="Last 12 months"
                        currentCount={recent.length}
                        historyCount={older.length}
                    />}
                    {(failed || incomplete) && (
                        <p className="ak-notice ak-notice--sm" role="status">We could not load all of your test results, so some may be missing.</p>
                    )}
                    {searching ? (
                        matches.length ? matches.map(month => (
                            <section key={month.key} aria-label={month.label}>
                                <p className="ahr-rs-month">{month.label}</p>
                                {month.events.map(event => <RecordEventRow key={event.id} event={withBodySite(event)} showPractice={stream.showPractice} />)}
                            </section>
                        )) : answeredInFull && <p className="text-sm text-secondary" role="status">No test results match that name.</p>
                    ) : tab === "current" ? (
                        recent.length > 0 ? (
                            recentMonths.map((month) => (
                                <section key={month.key} aria-label={month.label}>
                                    <p className="ahr-rs-month">{month.label}</p>
                                    {month.events.map((event) => <RecordEventRow key={event.id} event={withBodySite(event)} showPractice={stream.showPractice} />)}
                                </section>
                            ))
                        ) : answeredInFull ? (
                            <EmptyState size="compact" className="ak-card ahr-rs-none" title={recentEmptyTitle(older.length, "test results")} />
                        ) : null
                    ) : years.length > 0 ? (
                        years.map((year) => (
                            <section key={year.key} aria-label={year.label}>
                                <p className="ahr-rs-month">{year.label}</p>
                                {year.events.map((event) => <RecordEventRow key={event.id} event={withBodySite(event)} showPractice={stream.showPractice} />)}
                            </section>
                        ))
                    ) : answeredInFull ? (
                        <EmptyState size="compact" className="ak-card ahr-rs-none" title="No older test results recorded" />
                    ) : null}
                </>
            )}

            {MORE.map((destination) => (
                <Link key={destination.id} to={destination.to} className="ak-link ahr-rs-head-open">
                    {destination.label}
                    <ChevronRight aria-hidden="true" />
                </Link>
            ))}
        </div>
    );
};

export default ResultsPage;
