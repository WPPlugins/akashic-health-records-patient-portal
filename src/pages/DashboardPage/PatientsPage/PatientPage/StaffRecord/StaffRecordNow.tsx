import { useMemo } from "react";

import { useFhirAllergyIntolerances } from "../../../../../hooks/useFhirAllergyIntolerances";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirImmunizationRecommendations } from "../../../../../hooks/useFhirImmunizationRecommendations";
import { useFhirImmunizations } from "../../../../../hooks/useFhirImmunizations";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { useFhirMedicationStatements } from "../../../../../hooks/useFhirMedicationStatements";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { ResourceListStatus } from "../../../../../components/ui/resource-list-status";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { healthSummary, medicinesNotCurrent } from "../../../../../utils/patientHealthSummary";
import { ConditionRecordLinks } from "../../../../../components/ConditionRecordLinks/ConditionRecordLinks";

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
    // Reported use is read here: nothing else on the staff record asks for it.
    const statements = useFhirMedicationStatements();
    const immunizations = useFhirImmunizations();
    const recommendations = useFhirImmunizationRecommendations();
    // Only this patient's lists count; one still holding another patient's is not answered yet.
    const allergyRead = ownedRead(allergies, allergies.allergyIntolerancesList);
    const conditionRead = ownedRead(conditions, conditions.conditionsList);
    const medicationRead = ownedRead(medications, medications.medicationRequestsList);
    const statementRead = ownedRead(statements, statements.medicationStatementsList);
    const immunizationRead = ownedRead(immunizations, immunizations.immunizationsList);
    const recommendationRead = ownedRead(recommendations, recommendations.immunizationRecommendationsList);
    // Medicines are read by the History stream, so they never hold the whole lens back.
    const pending = ([
        [allergyRead.loading, allergies.error],
        [conditionRead.loading, conditions.error],
        [immunizationRead.loading, immunizations.error],
        [recommendationRead.loading, recommendations.error],
    ] as const).some(([waiting, error]) => waiting && !error);

    // Either family still from before a reauthorization leaves the medicines section not current.
    const medicinesStale = medicinesNotCurrent([medications.freshness, statements.freshness].find((f) => f && f !== "fresh"));
    const status: Record<string, { error?: string; attempted: boolean; incomplete?: boolean; partial?: boolean; notCurrent?: string }> = {
        allergies: { error: allergies.error, attempted: allergies.attempted, incomplete: allergyRead.incomplete },
        conditions: { error: conditions.error, attempted: conditions.attempted, incomplete: conditionRead.incomplete },
        medications: {
            // Either family unread, refused or partial leaves the section partial: neither stands in for the other.
            error: medicationRead.error || statementRead.error,
            attempted: medications.attempted && !medicationRead.loading && statements.attempted && !statementRead.loading,
            incomplete: medicationRead.incomplete || statementRead.incomplete,
            partial: Boolean(medicationRead.error || statementRead.error || medicationRead.incomplete || statementRead.incomplete
                || medicationRead.loading || statementRead.loading || medicinesStale),
            notCurrent: medicinesStale,
        },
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
            medicationStatements: statementRead.list,
            immunizations: immunizationRead.list,
            recommendations: recommendationRead.list,
        }),
        [allergyRead.list, conditionRead.list, medicationRead.list, statementRead.list, immunizationRead.list, recommendationRead.list],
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
                            {section.rows.length > 0 && !read?.partial && <span className="chart-record-count">{section.rows.length}</span>}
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
                                    ? "We could not load this section, so we cannot show what is in it."
                                    : "We could not load all of this section, so some items may be missing."}
                            </p>
                        )}
                        {read?.notCurrent && !read?.error && (
                            <p className="ak-notice ak-notice--sm" role="status" data-testid={`staff-now-not-current-${section.key}`}>{read.notCurrent}</p>
                        )}
                        {section.rows.length === 0 ? (
                            !read?.error && !read?.incomplete && !read?.notCurrent && (read?.attempted ?? true) ? (
                                <EmptyState size="compact" title={section.emptyTitle ?? "None recorded"} />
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
                                if (row.records) return (
                                    <div key={row.id} className={shell}>
                                        <b>{row.title}</b>
                                        <ConditionRecordLinks records={row.records} onAbout={onAbout} />
                                    </div>
                                );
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
