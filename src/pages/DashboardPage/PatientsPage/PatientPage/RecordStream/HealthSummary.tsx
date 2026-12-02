import { availableRecordEmpty, useChartRecordStanding, type RecordFreshness } from "../../../../../hooks/useRecordAccessStanding";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { useFhirAllergyIntolerances } from "../../../../../hooks/useFhirAllergyIntolerances";
import { mayMissRecentWrite } from "../../../../../utils/recentWritesUnresolved";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirClinicalLists } from "../../../../../hooks/useFhirClinicalLists";
import { useFhirDevices } from "../../../../../hooks/useFhirDevices";
import { useFhirImmunizationRecommendations } from "../../../../../hooks/useFhirImmunizationRecommendations";
import { useFhirImmunizations } from "../../../../../hooks/useFhirImmunizations";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { useFhirMedicationStatements } from "../../../../../hooks/useFhirMedicationStatements";
import { useFhirProcedures } from "../../../../../hooks/useFhirProcedures";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { ResourceListStatus } from "../../../../../components/ui/resource-list-status";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { healthSummary, immunizationRows, medicinesNotCurrent, type SummaryRow } from "../../../../../utils/patientHealthSummary";
import { ConditionRecordLinks } from "../../../../../components/ConditionRecordLinks/ConditionRecordLinks";
import { withPlainTestNames } from "../../../../../utils/plainTestName";
import { allergiesEmptyTitle, procedureRows, recentEmptyTitle, recentProcedures, recentResults, recentVaccines, recentVisits, recordedVisitsEmptyDescription, resultRows, visitRows, visitsEmptyTitle } from "../../../../../utils/recordHeadings";
import { READINGS_DAY_PATH, type RecordEvent } from "../../../../../utils/patientRecordStream";
import { PATIENT_RECORD_DESTINATIONS } from "../../../patientRecordNav";

/**
 * THE `Now` LENS - *"If a doctor asked you today, this is your answer."*, step 5.
 *
 * STATE IS A LIST, so it is ONE page with no dates to navigate - the opposite treatment from the
 * event stream next to it, and the reason the two are lenses rather than filters.
 *
 * WHAT IS DELIBERATELY NOT HERE, and the reason is the same one that governs the whole card.
 * - **"Vaccinations - up to date"** - the deck draws that phrase. We hold no immunisation schedule and
 * no recommendation for most patients, so it is a clinical judgement we cannot support. The heading
 * carries a COUNT of what is recorded, which is true.
 * - **"Share this summary"** - a one-page PDF, or a link that expires. Neither exists on the server
 * (no patient summary document, no expiring share link), and a control that does nothing on the page a
 * patient would reach for in an emergency is worse than its absence. Raised for Spencer rather than stubbed.
 *
 * DEVICES are here, read from the patient's own Device records, and shown only for a record that has
 * one - or whose read failed, so the failure is said in place.
 *
 * Measurements are the deck's own, in RecordStream.css: the lede on the sunken ground, uppercase
 * section heads with a count, each row a lifted card (a 3px red edge on a severe allergy), the rows
 * that open carrying a chevron, and "None recorded" as a quiet bordered card.
 */

const RowCard = ({ row, opens }: { row: SummaryRow; opens?: boolean }) => {
    const navigates = Boolean(opens && row.to);
    const body = (
        <>
            <span>
                <b>{row.title}</b>
                {row.detail && <span className="ahr-rs-sub">{row.detail}</span>}
            </span>
            {navigates && <ChevronRight className="ahr-rs-go" aria-hidden="true" />}
        </>
    );

    // The red edge, and it is reserved: a high criticality or a severe reaction - the two things that
    // change what somebody treating this patient does. A moderate rash is real and is not this.
    const shell = `ak-card ahr-rs-st${navigates ? " ahr-rs-lnk" : ""}${row.critical ? " ak-card--edge ahr-rs-st--bad" : ""}`;

    if (row.records) return (
        <div className={shell}>
            <div><b>{row.title}</b><ConditionRecordLinks records={row.records} /></div>
        </div>
    );

    return row.to && opens ? (
        // A panel-shaped link keeps its own box: the touch-target rule for links in a sentence grows
        // and then lifts each one 14px, which stacked these rows on top of one another.
        <Link to={row.to} className={`${shell} ahr-link-panel`}>
            {body}
        </Link>
    ) : (
        <div className={shell}>{body}</div>
    );
};

const destinationOf = (id: string): string | undefined =>
    PATIENT_RECORD_DESTINATIONS.find((destination) => destination.id === id)?.to;

/** Where each heading opens: the same page its Browse your record link opens. */
const OPENS: Record<string, string | undefined> = {
    visits: destinationOf("encounters"),
    allergies: destinationOf("allergy-intolerances"),
    medications: "/dashboard/patient/medications",
    conditions: destinationOf("conditions"),
    immunizations: destinationOf("immunizations"),
    results: destinationOf("clinical-results"),
    procedures: destinationOf("procedures"),
    devices: destinationOf("devices"),
};

const HEADING_LABEL: Record<string, string> = { medications: "Medicines", immunizations: "Vaccines" };

type Heading = { key: string; label: string; rows: SummaryRow[]; due?: string; opens?: boolean; emptyTitle?: string; older?: number };

/** A heading whose rows each open its page, so a row that looks tappable is. */
const rowsOpenThePage = <T extends Heading>(heading: T | undefined): T | undefined => {
    const page = heading && OPENS[heading.key];
    return heading && page
        ? { ...heading, opens: true, rows: heading.rows.map((row) => (row.to ? row : { ...row, to: page })) }
        : heading;
};

/** How many rows a long heading shows before it says how many more are on its page. */
const SHOWN_ROWS = 5;

export interface RecordHeadingsStream {
    events: readonly RecordEvent[];
    loading: boolean;
    failedParts?: string[];
    incompleteParts?: string[];
}

/**
 * Which headings the patient closed, kept for the visit so Back returns to the same headings open.
 * Every heading starts open: the page reads as the whole answer until the patient folds part of it away.
 */
const CLOSED_KEY = "ahr-record-closed-headings";
/** Where page 1 was scrolled when the patient left it, so Back returns to the same place. */
const SCROLL_KEY = "ahr-record-headings-scroll";
const readClosed = (): string[] => {
    try {
        const kept = JSON.parse(window.sessionStorage.getItem(CLOSED_KEY) ?? "[]");
        return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : [];
    } catch {
        return [];
    }
};

export const HealthSummary = ({ stream }: { stream?: RecordHeadingsStream }) => {
    const location = useLocation();
    const navigate = useNavigate();
    const closedHeadings = (location.state as { closedHeadings?: string[] } | null)?.closedHeadings ?? readClosed();
    const toggleHeading = useCallback((key: string, open: boolean) => {
        if (open !== closedHeadings.includes(key)) return;
        const next = open ? closedHeadings.filter((each) => each !== key) : [...closedHeadings, key];
        try {
            window.sessionStorage.setItem(CLOSED_KEY, JSON.stringify(next));
        } catch {
            // Kept in the history entry as well, so a blocked store only loses it across a reload.
        }
        navigate(location.pathname + location.search, { replace: true, state: { ...(location.state as object | null), closedHeadings: next } });
    }, [closedHeadings, navigate, location]);
    const procedures = useFhirProcedures();
    // Its own patient guard already holds back another patient's list, so the read answers for itself.
    const procedureRead = {
        list: procedures.proceduresList ?? [],
        loading: procedures.loading,
        error: procedures.error ?? undefined,
        incomplete: procedures.incomplete,
    };
    const { standing: recordStanding } = useChartRecordStanding();
    const {
        allergyIntolerancesList,
        allergyIntolerancesBundle,
        listIsThisPatients: allergiesAreThisPatients,
        loading: allergiesLoading,
        error: allergiesError,
        attempted: allergiesAttempted,
        incomplete: allergiesIncomplete,
        freshness: allergiesFreshness,
    } = useFhirAllergyIntolerances();
    // The patient's own statement that they have no known allergies, read only to word an empty heading.
    const clinicalLists = useFhirClinicalLists();
    const saidNoAllergies = clinicalLists.hasConfirmedNoKnownAllergies && !clinicalLists.error && !clinicalLists.incomplete;
    const {
        conditionsList,
        loading: conditionsLoading,
        error: conditionsError,
        attempted: conditionsAttempted,
        incomplete: conditionsIncomplete,
        freshness: conditionsFreshness,
    } = useFhirConditions();
    // The medicines section answers to both families: prescriptions and reported use, each read for this patient.
    const prescriptions = useFhirMedicationRequests();
    const reportedUse = useFhirMedicationStatements();
    const prescriptionRead = ownedRead(prescriptions, prescriptions.medicationRequestsList);
    const reportedRead = ownedRead(reportedUse, reportedUse.medicationStatementsList);
    // A family never asked holds nothing back: its section says it was not asked rather than waiting forever.
    const medicationsLoading = (prescriptions.attempted && prescriptionRead.loading) || (reportedUse.attempted && reportedRead.loading);
    const medicationsError = prescriptionRead.error || reportedRead.error;
    const medicationsAttempted = prescriptions.attempted && reportedUse.attempted;
    const medicationsIncomplete = prescriptionRead.incomplete || reportedRead.incomplete;
    const medicationsFreshness = [prescriptions.freshness, reportedUse.freshness].find((f) => f && f !== "fresh") ?? "fresh";
    const {
        immunizationsList,
        loading: immunizationsLoading,
        error: immunizationsError,
        attempted: immunizationsAttempted,
        incomplete: immunizationsIncomplete,
        freshness: immunizationsFreshness,
    } = useFhirImmunizations();
    const {
        devicesList,
        loading: devicesLoading,
        error: devicesError,
        answered: devicesAnswered,
    } = useFhirDevices();
    const {
        immunizationRecommendationsList,
        loading: recommendationsLoading,
        error: recommendationsError,
        attempted: recommendationsAttempted,
        incomplete: recommendationsIncomplete,
        freshness: recommendationsFreshness,
    } = useFhirImmunizationRecommendations();
    // Each section answers to its own reads being read again after a reauthorization (a mocked or older reader is fresh).
    const freshnessOf: Record<string, RecordFreshness | undefined> = {
        allergies: allergiesFreshness,
        conditions: conditionsFreshness,
        medications: medicationsFreshness,
        immunizations: [immunizationsFreshness, recommendationsFreshness].find((f) => f && f !== 'fresh') ?? 'fresh',
    };

    /**
 * WHICH READ ANSWERS FOR EACH SECTION, so a failure lands where the patient is looking.
 *
 * A per-request refusal is per-section: a screen that shows one section's failure sentence while the
 * others render normally is the honest shape, and one that goes silent in a single section is exactly
 * the defect this exists to stop.
 *
 * VACCINATIONS ANSWERS TO TWO READS, and that is deliberate rather than an oversight. The
 * recommendations read feeds only the "what is due" badge - and a badge that is ABSENT after a failed
 * read reads as "nothing is due", which is the same false clinical assertion one control smaller. So a
 * failure in either read is a failure of that section.
 */
    const sectionStatus: Record<string, { error?: string; attempted: boolean; label: string; incomplete?: boolean; mayMissRecent?: boolean; partial?: boolean; notCurrent?: string }> = {
        allergies: {
            error: allergiesError,
            attempted: allergiesAttempted,
            label: "allergies",
            incomplete: allergiesIncomplete,
            // May be missing one recorded moments ago: shown, but never as "none recorded".
            mayMissRecent: !allergiesError && allergiesAreThisPatients && mayMissRecentWrite(allergyIntolerancesBundle),
        },
        conditions: { error: conditionsError, attempted: conditionsAttempted, label: "conditions", incomplete: conditionsIncomplete },
        medications: {
            error: medicationsError,
            attempted: medicationsAttempted,
            label: "medicines",
            incomplete: medicationsIncomplete,
            // One family unread, partial or from before a reauthorization: what is shown is real, never the whole answer.
            partial: Boolean(medicationsError || medicationsIncomplete || !medicationsAttempted || medicinesNotCurrent(medicationsFreshness)),
            notCurrent: medicinesNotCurrent(medicationsFreshness),
        },
        immunizations: {
            error: immunizationsError || recommendationsError,
            attempted: immunizationsAttempted && recommendationsAttempted,
            label: "vaccinations",
            // Either read not in full leaves the section unknown in part: what is due depends on both.
            incomplete: immunizationsIncomplete || recommendationsIncomplete,
        },
        devices: { error: devicesError, attempted: devicesAnswered, label: "devices" },
        visits: {
            error: stream?.failedParts?.includes("visits") ? "We could not load your visits." : undefined,
            attempted: true,
            label: "visits",
            incomplete: stream?.incompleteParts?.includes("visits"),
        },
        // Test results answers to the reports read and the readings read: either missing leaves it unknown.
        results: {
            error: stream?.failedParts?.some((part) => part === "test results" || part === "measurements") ? "We could not load all of your test results." : undefined,
            attempted: true,
            label: "test results",
            incomplete: stream?.incompleteParts?.some((part) => part === "test results" || part === "measurements"),
        },
        procedures: {
            error: procedureRead.error,
            attempted: procedures.attempted,
            label: "procedures",
            incomplete: procedureRead.incomplete,
        },
    };

    const visits = useMemo(() => recentVisits(stream?.events ?? [], Date.now()), [stream?.events]);
    const results = useMemo(() => recentResults(stream?.events ?? [], Date.now()), [stream?.events]);
    const vaccines = useMemo(() => recentVaccines(immunizationsList ?? [], Date.now()), [immunizationsList]);
    const lateProcedures = useMemo(() => recentProcedures(procedureRead.list, Date.now()), [procedureRead.list]);
    const summary = useMemo(
        () =>
            healthSummary({
                allergies: allergyIntolerancesList ?? [],
                conditions: conditionsList ?? [],
                groupImportedConditionsByTitle: true,
                medications: prescriptionRead.list,
                medicationStatements: reportedRead.list,
                immunizations: immunizationsList ?? [],
                recommendations: immunizationRecommendationsList ?? [],
                // Only once the read has answered for this patient: before that there are no devices to
                // show and no reason to show the heading.
                devices: devicesAnswered && !devicesError ? devicesList ?? [] : undefined,
                devicesFailed: Boolean(devicesError),
            }),
        [allergyIntolerancesList, conditionsList, prescriptionRead.list, reportedRead.list, immunizationsList, immunizationRecommendationsList,
            devicesList, devicesAnswered, devicesError],
    );
    // The headings, in the order a patient looks for them. Visits, Test results and Procedures come from
    // the record's own reads; the rest are the summary's sections under the patient's word for each.
    const sections = useMemo(() => {
        const byKey = new Map(summary.map((section) => [section.key, { ...section, label: HEADING_LABEL[section.key] ?? section.label }]));
        const headings: (Heading | undefined)[] = [
            ...(stream ? [{ key: "visits", label: "Visits", rows: visitRows(visits.recent), emptyTitle: visitsEmptyTitle(visits.older), opens: true, older: visits.older }] : []),
            ...(byKey.get("allergies") ? [rowsOpenThePage({
                ...byKey.get("allergies")!,
                emptyTitle: allergiesEmptyTitle(saidNoAllergies, (allergyIntolerancesList ?? []).length),
            })] : []),
            rowsOpenThePage(byKey.get("medications")),
            byKey.get("conditions"),
            ...(byKey.get("immunizations") ? [{
                ...byKey.get("immunizations")!,
                rows: immunizationRows(vaccines.recent),
                older: vaccines.older,
                emptyTitle: recentEmptyTitle(vaccines.older, "vaccines"),
            }] : []),
            ...(stream ? [{
                key: "results",
                label: "Test results",
                rows: resultRows(results.recent.map(withPlainTestNames)),
                older: results.older.length,
                emptyTitle: recentEmptyTitle(results.older.length, "test results"),
                opens: true,
            }] : []),
            {
                key: "procedures",
                label: "Procedures",
                rows: procedureRows(lateProcedures.recent),
                older: lateProcedures.older,
                emptyTitle: recentEmptyTitle(lateProcedures.older, "procedures"),
            },
            byKey.get("devices"),
        ];
        return headings.filter((heading): heading is Heading => Boolean(heading));
    }, [summary, stream, visits, results, vaccines, lateProcedures, saidNoAllergies, allergyIntolerancesList]);

    // A LOADING SUMMARY IS NOT AN EMPTY ONE, and here the difference is sharper than on the stream:
    // "No allergies recorded" arriving before the read has answered is a false statement about a
    // life-threatening fact.
    const loading =
        allergiesLoading || clinicalLists.loading || conditionsLoading || medicationsLoading || immunizationsLoading || recommendationsLoading
        || devicesLoading || procedureRead.loading || Boolean(stream?.loading);

    // Back returns to where the patient was: the place is kept on leaving and restored once the headings are drawn.
    const navigationType = useNavigationType();
    const restored = useRef(false);
    // Kept at the click that leaves, since the page is already redrawn at the top by the time it unmounts.
    useEffect(() => {
        const keep = () => {
            try {
                window.sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
            } catch {
                // Without the store, Back opens at the top.
            }
        };
        document.addEventListener("click", keep, true);
        return () => document.removeEventListener("click", keep, true);
    }, []);
    useEffect(() => {
        if (loading || restored.current) return;
        restored.current = true;
        if (navigationType !== "POP") return;
        let kept = Number.NaN;
        try {
            kept = Number(window.sessionStorage.getItem(SCROLL_KEY));
        } catch {
            return;
        }
        if (!Number.isFinite(kept) || kept <= 0) return;
        // The page grows as its headings draw, so the place is tried again until it can be reached.
        const tries = [0, 150, 500, 1200].map((ms) => window.setTimeout(() => {
            if (Math.abs(window.scrollY - kept) > 2) window.scrollTo(0, kept);
        }, ms));
        return () => tries.forEach((each) => window.clearTimeout(each));
    }, [loading, navigationType]);

    if (loading) {
        return (
            <div className="mt-4 space-y-1">
                {[0, 1, 2, 3].map((row) => (
                    <Skeleton key={row} className="h-[58px] w-full rounded-none" />
                ))}
            </div>
        );
    }

    return (
        <div className="ahr-rs-heads">
            {sections.map((section) => {
                const heading = (
                    <>
                        <span className="ahr-rs-head-label">{section.label}</span>
                        {/* ⭐ A COUNT, NEVER A JUDGEMENT. The deck reads "up to date" here; we hold no
                            schedule, so that would be a clinical claim with nothing behind it. */}
                        {section.rows.length > 0 && !sectionStatus[section.key]?.partial && (
                            <span className="ahr-rs-n">{section.rows.length}</span>
                        )}
                        {/* 🔻 WHAT IS DUE — the honest version of the deck’s "up to date", and it appears
                            ONLY when a recommendation actually says so. ⛔ Its silence still never means
                            "you are up to date"; it means nothing was recommended. */}
                        {section.due && (
                            <span className="ahr-rs-due">{section.due}</span>
                        )}
                        {(section.older ?? 0) > 0 && (
                            <span className="ahr-rs-head-more">{section.older} older</span>
                        )}
                    </>
                );
                const body = (
                    <div className="ahr-rs-head-body">

                    {/* "NONE RECORDED" IS A CLAIM ABOUT THE PATIENT. A failed read is a claim about
                        us, and this lens sits under "If a doctor asked you today, this is your answer" -
                        so a patient who reads it after a failed load can tell a clinician they have no
                        allergies. The invariant already lives in `ResourceListStatus`; it was never
                        applied here, which is why the clinician's chart got this right and the patient's
                        own record did not.
                        The sentence is NOT hand-copied - that is the drift the component exists to
                        stop, and its own header says so. */}
                    <ResourceListStatus
                        loading={false}
                        error={sectionStatus[section.key]?.error}
                        attempted={sectionStatus[section.key]?.attempted ?? true}
                        isEmpty={section.rows.length === 0}
                        resourceLabel={sectionStatus[section.key]?.label ?? section.label.toLowerCase()}
                    />

                    {sectionStatus[section.key]?.incomplete && !sectionStatus[section.key]?.error && (
                        <p className="ak-notice ak-notice--sm" role="status" data-testid={`health-summary-incomplete-${section.key}`}>
                            {section.rows.length === 0
                                ? "We could not load this section, so we cannot show what is in it."
                                : "We could not load all of this section, so some items may be missing."}
                        </p>
                    )}
                    {sectionStatus[section.key]?.notCurrent && !sectionStatus[section.key]?.error && (
                        <p className="ak-notice ak-notice--sm" role="status" data-testid={`health-summary-not-current-${section.key}`}>
                            {sectionStatus[section.key]?.notCurrent}
                        </p>
                    )}
                    {sectionStatus[section.key]?.mayMissRecent && (
                        <p className="ahr-rs-said" role="status" data-testid={`${section.key}-may-be-incomplete`}>
                            This list may be missing something recorded in the last few minutes. Check again shortly.
                        </p>
                    )}

                    {section.rows.length === 0 ? (
                        /* THE SECTION STILL APPEARS. A missing heading reads as though the question was
 never asked; "None recorded" is an answer, and on allergies it is the answer a
 clinician is actually looking for.
 COMPACT, which is what that variant exists for: four full-size states - icon,
 heading and line, 8-unit padding - on one page would push the medicines a patient
 came to read below the fold on an EMPTY record, which is exactly when they are
 looking hardest. Same component, so the semantics cannot drift from the others. */
                        /* GATED ON THE READ HAVING SUCCEEDED. "A failed load and an empty result are
                            different outcomes and must never render together" - the component owns the
                            failure sentence, and this block must not appear beside it. The empty state
                            STAYS: "None recorded" is a real answer, and on allergies it is the one a
                            clinician is looking for. The bug was only ever showing it when nothing was
                            successfully asked. */
                        !sectionStatus[section.key]?.error
                        && !sectionStatus[section.key]?.incomplete
                        && !sectionStatus[section.key]?.mayMissRecent
                        && !sectionStatus[section.key]?.notCurrent
                        && (sectionStatus[section.key]?.attempted ?? true) ? (
                            <EmptyState
                                size="compact"
                                className="ak-card ahr-rs-none"
                                title={availableRecordEmpty(section.emptyTitle ?? "None recorded", recordStanding, freshnessOf[section.key] ?? "fresh")}
                                description={section.key === "visits" && section.older === 0 && recordStanding.kind === "current"
                                    ? recordedVisitsEmptyDescription : undefined}
                            />
                        ) : null
                    ) : (
                        <>
                            {section.rows.slice(0, section.key === "medications" || section.key === "allergies" ? undefined : SHOWN_ROWS).map((row) => (
                                <RowCard key={`${section.key}-${row.id}`} row={row} opens={section.opens} />
                            ))}
                            {section.key !== "medications" && section.key !== "allergies" && section.rows.length > SHOWN_ROWS && (
                                <p className="ahr-rs-head-more">{section.rows.length - SHOWN_ROWS} more</p>
                            )}
                        </>
                    )}
                    {OPENS[section.key] && (
                        <Link to={OPENS[section.key] as string} className="ak-link ahr-rs-head-open">
                            Open {section.label}
                            <ChevronRight aria-hidden="true" />
                        </Link>
                    )}
                    {section.key === "results" && (
                        <Link to={READINGS_DAY_PATH} className="ak-link ahr-rs-head-open">
                            Open Readings &amp; measurements
                            <ChevronRight aria-hidden="true" />
                        </Link>
                    )}
                    </div>
                );
                if (section.key === "conditions") {
                    return (
                        <section key={section.key} className="ak-card ahr-rs-head" aria-label={section.label}>
                            <h2 className="ahr-rs-head-sum">{heading}</h2>
                            {body}
                        </section>
                    );
                }
                return (
                    <details
                        key={section.key}
                        className="ak-card ahr-rs-head"
                        open={!closedHeadings.includes(section.key)}
                        onToggle={(toggled) => toggleHeading(section.key, toggled.currentTarget.open)}
                    >
                        <summary className="ahr-rs-head-sum">{heading}</summary>
                        {body}
                    </details>
                );
            })}
        </div>
    );
};

export default HealthSummary;
