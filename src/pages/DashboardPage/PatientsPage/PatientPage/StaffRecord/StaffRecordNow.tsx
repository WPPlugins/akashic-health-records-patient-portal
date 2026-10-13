import { useMemo } from "react";

import { useFhirAllergyIntolerances } from "../../../../../hooks/useFhirAllergyIntolerances";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirImmunizationRecommendations } from "../../../../../hooks/useFhirImmunizationRecommendations";
import { useFhirImmunizations } from "../../../../../hooks/useFhirImmunizations";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { ResourceListStatus } from "../../../../../components/ui/resource-list-status";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { healthSummary } from "../../../../../utils/patientHealthSummary";

// Each state section's full list in the chart, relative to the Record section.
const LIST_PATHS: Record<string, { path: string; label: string }> = {
    allergies: { path: "../clinical/allergy-intolerances", label: "allergies" },
    conditions: { path: "../clinical/conditions", label: "conditions" },
    medications: { path: "../medications/medication-requests", label: "medicines" },
    immunizations: { path: "../medications/immunizations", label: "vaccinations" },
};

interface StaffRecordNowProps {
    /** A condition row narrows History to everything about it. */
    onAbout: (conditionId: string, name: string) => void;
    onOpen: (path: string) => void;
}

/** The Now lens: what is true for this patient today, one page with no dates. */
export const StaffRecordNow = ({ onAbout, onOpen }: StaffRecordNowProps) => {
    const allergies = useFhirAllergyIntolerances();
    const conditions = useFhirConditions();
    const medications = useFhirMedicationRequests({ autoLoad: false });
    const immunizations = useFhirImmunizations();
    const recommendations = useFhirImmunizationRecommendations();
    // Only this patient's lists count; one still holding another patient's is not answered yet.
    const allergyRead = ownedRead(allergies, allergies.allergyIntolerancesList);
    const conditionRead = ownedRead(conditions, conditions.conditionsList);
    const medicationRead = ownedRead(medications, medications.medicationRequestsList);
    const immunizationRead = ownedRead(immunizations, immunizations.immunizationsList);
    const recommendationRead = ownedRead(recommendations, recommendations.immunizationRecommendationsList);
    // Medicines are read by the History stream, so they never hold the whole lens back.
    const pending = ([
        [allergyRead.loading, allergies.error],
        [conditionRead.loading, conditions.error],
        [immunizationRead.loading, immunizations.error],
        [recommendationRead.loading, recommendations.error],
    ] as const).some(([waiting, error]) => waiting && !error);

    const status: Record<string, { error?: string; attempted: boolean; incomplete?: boolean }> = {
        allergies: { error: allergies.error, attempted: allergies.attempted, incomplete: allergyRead.incomplete },
        conditions: { error: conditions.error, attempted: conditions.attempted, incomplete: conditionRead.incomplete },
        medications: { error: medications.error, attempted: medications.attempted && !medicationRead.loading, incomplete: medicationRead.incomplete },
        immunizations: {
            error: immunizations.error || recommendations.error,
            attempted: immunizations.attempted && recommendations.attempted,
            // Either read not in full leaves the section unknown in part: what is due depends on both.
            incomplete: immunizationRead.incomplete || recommendationRead.incomplete,
        },
    };

    const sections = useMemo(
        () => healthSummary({
            allergies: allergyRead.list,
            conditions: conditionRead.list,
            medications: medicationRead.list,
            immunizations: immunizationRead.list,
            recommendations: recommendationRead.list,
        }),
        [allergyRead.list, conditionRead.list, medicationRead.list, immunizationRead.list, recommendationRead.list],
    );

    if (pending) {
        return (
            <div className="space-y-2" aria-busy="true">
                {[0, 1, 2, 3].map((row) => <Skeleton key={row} className="h-[52px] w-full rounded-[11px]" />)}
            </div>
        );
    }

    return (
        <div data-testid="staff-record-now">
            <p className="chart-record-lede">What is true for this patient today.</p>
            {sections.map((section) => {
                const read = status[section.key];
                const list = LIST_PATHS[section.key];
                return (
                    <section key={section.key} aria-label={section.label} className="chart-record-state">
                        <div className="chart-record-state-head">
                            <span className="ak-caption chart-record-sh">{section.label}</span>
                            {section.rows.length > 0 && <span className="chart-record-count">{section.rows.length}</span>}
                            {section.due && <span className="chart-record-flag">{section.due}</span>}
                            {list && (
                                <button type="button" className="chart-record-link" onClick={() => onOpen(list.path)}>
                                    All {list.label}
                                </button>
                            )}
                        </div>
                        <ResourceListStatus
                            loading={false}
                            error={read?.error}
                            attempted={read?.attempted ?? true}
                            isEmpty={section.rows.length === 0}
                            resourceLabel={list?.label ?? section.label.toLowerCase()}
                        />
                        {read?.incomplete && !read?.error && (
                            <p className="ak-notice ak-notice--sm" role="status" data-testid={`staff-now-incomplete-${section.key}`}>
                                {section.rows.length === 0
                                    ? "This section could not be read in full, so what it holds is not known."
                                    : "This section could not be read in full, so it may be incomplete."}
                            </p>
                        )}
                        {section.rows.length === 0 ? (
                            !read?.error && !read?.incomplete && (read?.attempted ?? true) ? (
                                <EmptyState size="compact" title="None recorded" />
                            ) : null
                        ) : (
                            section.rows.map((row) => {
                                const body = (
                                    <>
                                        <b>{row.title}</b>
                                        {row.detail && <span>{row.detail}</span>}
                                    </>
                                );
                                const shell = row.critical ? "chart-record-staterow is-critical" : "chart-record-staterow";
                                return section.key === "conditions" && row.id ? (
                                    <button
                                        key={row.id}
                                        type="button"
                                        className={`${shell} is-link`}
                                        onClick={() => onAbout(row.id, row.title)}
                                    >
                                        {body}
                                    </button>
                                ) : (
                                    <div key={`${section.key}-${row.id}`} className={shell}>{body}</div>
                                );
                            })
                        )}
                    </section>
                );
            })}
        </div>
    );
};

export default StaffRecordNow;
