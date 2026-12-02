import { useEffect, useMemo, useState } from "react";
import { RecordNameFilter, matchesRecordName } from "../../../../../components/RecordNameFilter/RecordNameFilter";
import { Link, useNavigate } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import type { Appointment, EpisodeOfCare } from "fhir/r4";

import { useFhirAppointments, useFhirEncounters, useFhirEpisodesOfCare } from "../../../../../hooks";

import { appointmentVisitRead, ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { useKeptScroll, useKeptTab } from "../../../../../hooks/useKeptPlace";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { ResourceListStatus } from "../../../../../components/ui/resource-list-status";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { careEvent, careHappened, groupEventsByMonth, patientVisitEvents } from "../../../../../utils/patientRecordStream";
import { categorizePatientAppointments } from "../../../../../utils/patientAppointmentCategorization";
import { recentVisits, recordedVisitsEmptyDescription, visitsEmptyTitle } from "../../../../../utils/recordHeadings";

import { PATIENT_RECORD_DESTINATIONS } from "../../../patientRecordNav";
import { useOptionalAuthServiceContext } from "../../../../../services/AuthService";
import { patientAccountLabel } from "../../../../../utils/patientAccountLabel";
import RecordEventRow from "./RecordEventRow";
import { FhirEpisodeOfCareDisplay } from "../../../../../components/FhirEpisodeOfCareDisplay/FhirEpisodeOfCareDisplay";
import "./RecordStream.css";

const TABS = ["recent", "history"] as const;

const NOTES_DESTINATION = PATIENT_RECORD_DESTINATIONS.find((destination) => destination.id === "clinical-impressions");

const nextAppointmentWords = (appointment: Appointment): string => {
    const at = appointment.start ? new Date(appointment.start) : undefined;
    const when = at && !Number.isNaN(at.getTime())
        ? at.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
        : "Date to be set";
    const who = appointment.participant
        ?.map((participant) => participant.actor)
        .find((actor) => actor?.reference?.startsWith("Practitioner/"))?.display?.trim();
    return [when, who].filter(Boolean).join(", ");
};

/**
 * VISITS, page 2 of My Visits & Results.
 *
 * Visits are the ones that happened. The last 12 months show first; older visits, and any visit the record
 * holds with no date, are under History. A booked visit is an appointment, so it is not listed here: one
 * line says when the next one is and opens Appointments.
 */
export const VisitsPage = () => {
    const navigate = useNavigate();
    const actingAs = useOptionalAuthServiceContext()?.actingAs;
    const encounters = useFhirEncounters();
    const episodes = useFhirEpisodesOfCare();
    const appointments = useFhirAppointments({ refreshOnEntry: true });
    const visitsRead = ownedRead(encounters, encounters.encountersList);
    const coursesRead = ownedRead(episodes, episodes.episodesOfCareList);
    // Back from a visit returns to the same tab and place.
    const [tab, setTab] = useKeptTab("ahr-record-visits", TABS);
    const [nameQuery, setNameQuery] = useState("");
    const searching = Boolean(nameQuery.trim());

    const bookingRead = appointmentVisitRead(appointments);
    const events = useMemo(() => patientVisitEvents(visitsRead.list, bookingRead.list), [visitsRead.list, bookingRead.list]);
    const { recent, older } = useMemo(() => recentVisits(events, Date.now()), [events]);
    const recentIds = useMemo(() => new Set(recent.map((event) => event.id)), [recent]);
    // Under month headings in both tabs: a row shows only its day, so the heading carries the month and year.
    const recentMonths = useMemo(() => groupEventsByMonth(recent), [recent]);
    const years = useMemo(() => groupEventsByMonth(events.filter((event) => !recentIds.has(event.id))), [events, recentIds]);
    // A course of care opens its own record over this page, as the list it replaced did.
    const courses = useMemo(
        () => coursesRead.list.filter(careHappened).map((episode) => ({ ...careEvent(episode), to: `course:${episode.id}` })),
        [coursesRead.list],
    );
    const matches = searching ? groupEventsByMonth([...events, ...courses]
        .filter(event => matchesRecordName(nameQuery, event.lead, event.title, event.detail))) : [];
    // Only which course is open is kept. The record shown is always the current allowed read's copy, so a
    // lost or refused read, or another patient's list, closes it, and a newer edition replaces it.
    const [openCourseId, setOpenCourseId] = useState<string | undefined>();
    const openCourse: EpisodeOfCare | undefined = openCourseId && !coursesRead.loading && !coursesRead.error
        ? coursesRead.list.find((episode) => episode.id === openCourseId)
        : undefined;
    useEffect(() => {
        if (openCourseId && !openCourse) setOpenCourseId(undefined);
    }, [openCourseId, openCourse]);
    const showCourse = (to: string) => setOpenCourseId(to.startsWith("course:") ? to.slice("course:".length) : undefined);
    const next = useMemo(
        () => (appointments.listIsThisPatients ? categorizePatientAppointments(appointments.appointmentsList ?? []).upcoming[0] : undefined),
        [appointments.listIsThisPatients, appointments.appointmentsList],
    );

    const loading = visitsRead.loading || coursesRead.loading || bookingRead.loading;
    const failed = visitsRead.error || coursesRead.error;
    const incomplete = visitsRead.incomplete || coursesRead.incomplete || bookingRead.incomplete;
    const answeredInFull = !loading && !failed && !incomplete;
    useKeptScroll("ahr-record-visits", !loading);
    const open = (to: string) => navigate(to);

    return (
        <div className="ahr-rs">
            {next && (
                <Link to="/dashboard/my-appointments" className="ak-card ahr-rs-st ahr-rs-lnk ahr-link-panel ahr-visits-next">
                    <span>
                        <b>Next appointment</b>
                        <span className="ahr-rs-sub">{nextAppointmentWords(next)}</span>
                    </span>
                    <ChevronRight className="ahr-rs-go" aria-hidden="true" />
                </Link>
            )}

            <div role="tablist" aria-label="Which visits to show" className="ak-tabs ak-tabs--segmented ahr-rs-tabs">
                {(["recent", "history"] as const).map((value) => (
                    <button
                        key={value}
                        type="button"
                        role="tab"
                        aria-selected={tab === value}
                        data-state={tab === value ? "active" : "inactive"}
                        onClick={() => setTab(value)}
                        className="ak-tab"
                    >
                        {/* No count until the reads answer: a zero before then is a claim about the record. */}
                        {value === "recent"
                            ? `Last 12 months${loading ? "" : ` · ${recent.length}`}`
                            : `History${loading ? "" : ` · ${older + courses.length}`}`}
                    </button>
                ))}
            </div>

            {!loading && events.length + courses.length > 0 && (
                <RecordNameFilter label="Filter visits by name" value={nameQuery} onChange={setNameQuery} />
            )}
            <ResourceListStatus
                loading={false}
                error={visitsRead.error ?? coursesRead.error}
                attempted={encounters.attempted && episodes.attempted}
                isEmpty={events.length + courses.length === 0}
                resourceLabel="visits"
            />
            {incomplete && !failed && (
                <p className="ak-notice ak-notice--sm" role="status">
                    {actingAs ? "Some of the patient’s visits could not be loaded." : "We could not load all of your visits, so some may be missing."}
                </p>
            )}

            {loading ? (
                <div className="mt-4 space-y-1">
                    {[0, 1, 2].map((row) => (
                        <Skeleton key={row} className="h-[91px] w-full rounded-none" />
                    ))}
                </div>
            ) : searching ? (
                matches.length ? matches.map(month => (
                    <section key={month.key} aria-label={month.label}>
                        <p className="ahr-rs-month">{month.label}</p>
                        {month.events.map(event => <RecordEventRow key={event.id} event={event} showPractice onOpen={event.kind === "care" ? showCourse : open} />)}
                    </section>
                )) : answeredInFull && <p className="text-sm text-secondary" role="status">No visits match that name.</p>
            ) : tab === "recent" ? (
                recent.length > 0 ? (
                    recentMonths.map((month) => (
                        <section key={month.key} aria-label={month.label}>
                            <p className="ahr-rs-month">{month.label}</p>
                            {month.events.map((event) => <RecordEventRow key={event.id} event={event} showPractice onOpen={open} />)}
                        </section>
                    ))
                ) : answeredInFull ? (
                    <EmptyState
                        size="compact"
                        className="ak-card ahr-rs-none"
                        title={visitsEmptyTitle(older)}
                        description={older === 0 ? recordedVisitsEmptyDescription : undefined}
                    />
                ) : null
            ) : (
                <>
                    {years.map((year) => (
                        <section key={year.key} aria-label={year.label}>
                            <p className="ahr-rs-month">{year.label}</p>
                            {year.events.map((event) => <RecordEventRow key={event.id} event={event} showPractice onOpen={open} />)}
                        </section>
                    ))}
                    {courses.length > 0 && (
                        <section aria-label="Courses of care">
                            <p className="ahr-rs-month">Courses of care</p>
                            {courses.map((event) => <RecordEventRow key={event.id} event={event} showPractice onOpen={showCourse} />)}
                        </section>
                    )}
                    {years.length === 0 && courses.length === 0 && answeredInFull && (
                        <EmptyState size="compact" className="ak-card ahr-rs-none" title="No older visits recorded" />
                    )}
                </>
            )}

            {openCourse && (
                <FhirEpisodeOfCareDisplay
                    episodeOfCare={openCourse}
                    isOpen
                    title="Course of care"
                    onClose={() => setOpenCourseId(undefined)}
                />
            )}

            {NOTES_DESTINATION && (
                <Link to={NOTES_DESTINATION.to} className="ak-link ahr-rs-head-open">
                    {patientAccountLabel(NOTES_DESTINATION.label, actingAs)}
                    <ChevronRight aria-hidden="true" />
                </Link>
            )}
        </div>
    );
};

export default VisitsPage;
