import type { Immunization, Procedure } from "fhir/r4";

import { byNewestFirst, type RecordEvent } from "./patientRecordStream";
import { visitRowTimes } from "./visitTimeOf";
import { testResultEvents } from './readingDay';
import type { SummaryRow } from "./patientHealthSummary";

/**
 * The rows for the headings on My Visits & Results that the health summary does not already build:
 * Visits, Test results and Procedures. Pure, so each rule is tested against a passed-in day.
 */

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const dayWords = (iso?: string): string | undefined => {
    if (!iso) return undefined;
    // A date with no time is that day where the patient is, not midnight UTC.
    const at = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00`) : new Date(iso);
    return Number.isNaN(at.getTime())
        ? undefined
        : at.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
};

const newestFirst = (a?: string, b?: string): number => (b ?? "").localeCompare(a ?? "");

/** Whether a date is in the 12 months before now. A missing or unreadable date never is. */
export const inLastYear = (iso: string | undefined, now: number): boolean => {
    const at = iso ? Date.parse(iso) : Number.NaN;
    // Anything today is recent, even a visit booked for later today and already checked in.
    const endOfToday = new Date(now).setHours(23, 59, 59, 999);
    return !Number.isNaN(at) && at <= endOfToday && now - at <= YEAR_MS;
};

/**
 * Visits in the last 12 months, and how many are older. A visit with no date is never "recent":
 * it is counted with the older ones, which is where the Visits history shows it.
 */
export const recentVisits = (events: readonly RecordEvent[], now: number): { recent: RecordEvent[]; older: number } => {
    const visits = events.filter((event) => event.kind === "visit");
    const recent = visits
        .filter((event) => {
            if (event.visitStatus === "Checked in" || event.visitStatus === "In progress") return inLastYear(event.when, now);
            const at = event.when ? Date.parse(event.when) : Number.NaN;
            return !Number.isNaN(at) && now - at <= YEAR_MS && at <= now;
        })
        .sort(byNewestFirst);
    return { recent, older: visits.length - recent.length };
};

export const visitRows = (visits: readonly RecordEvent[]): SummaryRow[] =>
    visits.map((event) => {
        const { time, otherDayBooking } = visitRowTimes(event);
        return {
            id: event.id,
            title: event.title ? `Visit with ${event.title}` : "Visit",
            detail: [dayWords(event.when), time, event.visitStatus, event.organizationName, event.detail, otherDayBooking].filter(Boolean).join(" · ") || undefined,
            to: event.to,
        };
    });

/** Said only after the visits read answered in full. */
export const visitsEmptyTitle = (older: number): string => (older > 0 ? "No recent visits" : "No recorded visits");
export const recordedVisitsEmptyDescription = "A visit appears here after you check in or your care team records the visit. See Appointments for bookings and cancellations.";

/** A result named with the place it was taken, as "X-ray, left knee", when the record says where. */
export const withBodySite = (event: RecordEvent): RecordEvent =>
    event.bodySite && event.lead ? { ...event, lead: `${event.lead}, ${event.bodySite}` } : event;

/**
 * Test results in the last 12 months, and the older ones (with any that have no date), newest first.
 * Reports and laboratory reading days, including those linked to a visit.
 */
export const recentResults = (events: readonly RecordEvent[], now: number): { recent: RecordEvent[]; older: RecordEvent[] } => {
    const results = testResultEvents(events)
        .sort((a, b) => newestFirst(a.when, b.when));
    const recent = results.filter((event) => inLastYear(event.when, now));
    return { recent, older: results.filter((event) => !recent.includes(event)) };
};

/** Reports and laboratory reading days, newest first. */
export const resultRows = (events: readonly RecordEvent[]): SummaryRow[] =>
    testResultEvents(events)
        .sort((a, b) => newestFirst(a.when, b.when))
        .map((event) => ({
            id: event.id,
            title: [withBodySite(event).lead, event.title].filter(Boolean).join(" - ") || "Test result",
            detail: [dayWords(event.when), event.detail].filter(Boolean).join(" · ") || undefined,
            to: event.to,
        }));

export const procedureDate = (procedure: Procedure): string | undefined =>
    procedure.performedDateTime ?? procedure.performedPeriod?.start ?? procedure.performedPeriod?.end;

/** Procedures in the last 12 months that the Procedures heading lists, and how many others the record holds. */
export const recentProcedures = (procedures: readonly Procedure[], now: number): { recent: Procedure[]; older: number } => {
    const recent = procedures.filter((procedure) => procedure.status !== "entered-in-error" && inLastYear(procedureDate(procedure), now));
    return { recent, older: procedures.length - recent.length };
};

export const procedureRows = (procedures: readonly Procedure[]): SummaryRow[] =>
    [...procedures]
        .filter((procedure) => procedure.status !== "entered-in-error")
        .sort((a, b) => newestFirst(procedureDate(a), procedureDate(b)))
        .map((procedure) => ({
            id: procedure.id ?? "",
            title: procedure.code?.text?.trim() || procedure.code?.coding?.[0]?.display?.trim() || "Procedure",
            detail: dayWords(procedureDate(procedure)),
        }));

/**
 * Older visits by year, newest year first, and the visits with no date last under "Date unknown":
 * a record the source sent is never dropped for lacking a date.
 */
export const visitsByYear = (events: readonly RecordEvent[]): { label: string; events: RecordEvent[] }[] => {
    const years = new Map<string, RecordEvent[]>();
    const undated: RecordEvent[] = [];
    for (const event of [...events].sort(byNewestFirst)) {
        const at = event.when ? new Date(event.when) : undefined;
        if (!at || Number.isNaN(at.getTime())) {
            undated.push(event);
            continue;
        }
        const year = String(at.getFullYear());
        years.set(year, [...(years.get(year) ?? []), event]);
    }
    return [
        ...[...years.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([label, list]) => ({ label, events: list })),
        ...(undated.length > 0 ? [{ label: "Date unknown", events: undated }] : []),
    ];
};

/** Doses given in the last 12 months that the Vaccines heading lists, and how many others the record holds. */
export const recentVaccines = (immunizations: readonly Immunization[], now: number): { recent: Immunization[]; older: number } => {
    const recent = immunizations.filter((immunization) => immunization.status === "completed" && inLastYear(immunization.occurrenceDateTime, now));
    return { recent, older: immunizations.length - recent.length };
};

/** Said only after the read answered in full: none lately, or none at all. */
export const recentEmptyTitle = (older: number, thing: string): string => (older > 0 ? `No ${thing} in the last 12 months` : `No ${thing} recorded`);

/**
 * What an empty Allergies heading says. "No known allergies" only when the patient told us so and the
 * record holds no allergy at all; otherwise it says only that none is recorded.
 */
export const allergiesEmptyTitle = (patientSaidNone: boolean, allergiesHeld: number): string =>
    patientSaidNone && allergiesHeld === 0 ? "No known allergies" : "No allergies recorded";
