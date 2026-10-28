import { availableRecordEmpty, useChartRecordStanding, type RecordFreshness } from "../../../../../hooks/useRecordAccessStanding";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";

import { useFhirAllergyIntolerances } from "../../../../../hooks/useFhirAllergyIntolerances";
import { mayMissRecentWrite } from "../../../../../utils/recentWritesUnresolved";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirDevices } from "../../../../../hooks/useFhirDevices";
import { useFhirImmunizationRecommendations } from "../../../../../hooks/useFhirImmunizationRecommendations";
import { useFhirImmunizations } from "../../../../../hooks/useFhirImmunizations";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { useFhirMedicationStatements } from "../../../../../hooks/useFhirMedicationStatements";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { ResourceListStatus } from "../../../../../components/ui/resource-list-status";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { healthSummary, medicinesNotCurrent, type SummaryRow } from "../../../../../utils/patientHealthSummary";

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
    const body = (
        <>
            <span>
                <b>{row.title}</b>
                {row.detail && <span className="ahr-rs-sub">{row.detail}</span>}
            </span>
            {opens && <ChevronRight className="ahr-rs-go" aria-hidden="true" />}
        </>
    );

    // The red edge, and it is reserved: a high criticality or a severe reaction - the two things that
    // change what somebody treating this patient does. A moderate rash is real and is not this.
    const shell = `ak-card ahr-rs-st${opens ? " ahr-rs-lnk" : ""}${row.critical ? " ak-card--edge ahr-rs-st--bad" : ""}`;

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

export const HealthSummary = () => {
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
    };

    const sections = useMemo(
        () =>
            healthSummary({
                allergies: allergyIntolerancesList ?? [],
                conditions: conditionsList ?? [],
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

    // A LOADING SUMMARY IS NOT AN EMPTY ONE, and here the difference is sharper than on the stream:
    // "No allergies recorded" arriving before the read has answered is a false statement about a
    // life-threatening fact.
    const loading =
        allergiesLoading || conditionsLoading || medicationsLoading || immunizationsLoading || recommendationsLoading
        || devicesLoading;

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
        <div>
            <p className="ahr-rs-lede">If a doctor asked you today, this is your answer.</p>

            {sections.map((section) => (
                <section key={section.key}>
                    <p className="ahr-rs-sh2">
                        {section.label}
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
                    </p>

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
                                ? "This section could not be read in full, so what it holds is not known."
                                : "This section could not be read in full, so it may be incomplete."}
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
                                description="Ask your practice to add anything that is missing."
                            />
                        ) : null
                    ) : (
                        section.rows.map((row) => (
                            <RowCard key={`${section.key}-${row.id}`} row={row} opens={section.opens} />
                        ))
                    )}
                </section>
            ))}
        </div>
    );
};

export default HealthSummary;
