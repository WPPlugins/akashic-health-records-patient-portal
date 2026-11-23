import { visitEncounterId } from "../../../ClinicianOverviewPage/openVisitState";
import { Fragment, useMemo } from "react";

import { useFhirClinicalImpressions } from "../../../../../hooks/useFhirClinicalImpressions";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirDiagnosticReports } from "../../../../../hooks/useFhirDiagnosticReports";
import { useFhirDocumentReferences } from "../../../../../hooks/useFhirDocumentReferences";
import { useFhirEncounters } from "../../../../../hooks/useFhirEncounters";
import { useFhirAppointments } from "../../../../../hooks/useFhirAppointments";
import { appointmentStartOf } from "../../../../../utils/visitWhen";
import { useFhirObservations } from "../../../../../hooks/useFhirObservations";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { Skeleton } from "../../../../../components/ui/skeleton";
import PatientNotes from "../../../../../components/PatientNotes/PatientNotes";
import { formatDateTime } from "../../../../../utils/dateUtils";
import { buildResultDetail, whoSaid, type ResultLine } from "../../../../../utils/patientResultDetail";
import { createdAtOrganization } from "../../../../../utils/createdAtOrganization";
import { buildVisitDetail, vitalValue } from "../../../../../utils/patientVisitDetail";
import type { RecordEvent } from "../../../../../utils/patientRecordStream";
import { resultTrend } from "../../../../../utils/staffResultTrend";
import ResultTrendChart from "./ResultTrendChart";
import { chartPathOf, headlineOf, stampOf, whenLineOf } from "./staffRecordWords";
import { useVisitNoteAuthors } from "./useVisitNoteAuthors";
import { useSubjectBirthDate } from "../../../../../services/PatientService";
import type { Observation } from "fhir/r4";
import { getCodeableConceptDisplay } from "../../../../../utils/fhirCodeableConcept";

// Where a result's repeat is ordered: the patient's own Tests & Imaging list.
const ORDER_PATH = "../care-provision/diagnostic-orders";

const idOf = (event: RecordEvent): string => event.id.split("/")[1] ?? "";

const Heading = ({ children }: { children: React.ReactNode }) => (
    <span className="ak-caption chart-record-sh">{children}</span>
);

const Flag = ({ line }: { line: ResultLine }) =>
    line.interpretation ? (
        <span className={line.reassuring ? "chart-record-flag is-ok" : "chart-record-flag"}>{line.interpretation}</span>
    ) : null;

const BigResult = ({ line }: { line: ResultLine }) => {
    const [number, ...unit] = line.value.split(" ");
    return (
        <div className="chart-record-big" data-testid="staff-record-result">
            <b>
                {number}
                {unit.length > 0 && <span> {unit.join(" ")}</span>}
            </b>
            {line.range && <span className="chart-record-range">{line.range}</span>}
            <Flag line={line} />
            {line.changedHere && <span className="chart-record-range" data-testid="staff-result-changed-here">{line.changedHere}</span>}
        </div>
    );
};

const ResultBody = ({ event, onOpen }: { event: RecordEvent; onOpen: (path: string) => void }) => {
    const reports = useFhirDiagnosticReports({ autoLoad: false });
    const observations = useFhirObservations({ autoLoad: false });
    const { list: diagnosticReportsList, error: reportsError } = ownedRead(reports, reports.diagnosticReportsList);
    const { list: observationsList, error: observationsError, incomplete: observationsIncomplete } = ownedRead(observations, observations.observationsList);
    const report = useMemo(
        () => diagnosticReportsList.find((candidate) => candidate.id === idOf(event)),
        [diagnosticReportsList, event],
    );
    const birthDate = useSubjectBirthDate(report);
    const detail = useMemo(
        () => (report ? buildResultDetail(report, observationsList) : undefined),
        [report, observationsList],
    );
    const single = detail?.lines.length === 1 ? detail.lines[0] : undefined;
    const trend = useMemo(
        () => (single ? resultTrend(observationsList.find((o) => o.id === single.id), observationsList, birthDate) : undefined),
        [single, observationsList, birthDate],
    );

    if (!detail) {
        return reportsError ? (
            <p role="alert" className="chart-record-alert">These results could not be loaded just now. Please try again.</p>
        ) : (
            <p className="chart-record-sub">{event.detail}</p>
        );
    }

    return (
        <>
            {single ? (
                <BigResult line={single} />
            ) : detail.lines.length > 0 ? (
                <>
                    <Heading>What was measured</Heading>
                    <div className="chart-record-lines" data-testid="staff-record-result">
                        {detail.lines.map((line) => (
                            <div key={line.id} className="chart-record-line">
                                <span>{line.label}</span>
                                <b>{line.value}</b>
                                <Flag line={line} />
                                {line.range && <span className="chart-record-range">{line.range}</span>}
                                {line.changedHere && <span className="chart-record-range" data-testid="staff-result-changed-here">{line.changedHere}</span>}
                            </div>
                        ))}
                    </div>
                </>
            ) : null}
            {detail.withheld ? (
                <p className="chart-record-sub" data-testid="staff-record-result-withheld">{detail.withheld}</p>
            ) : observationsError ? (
                <p role="alert" className="chart-record-alert">Some of these results could not be loaded. Please try again.</p>
            ) : observationsIncomplete ? (
                // Read as of a cutoff and not in full: a missing result is unknown, so it is never said to be on its way.
                <p className="chart-record-sub" data-testid="staff-record-result-incomplete">
                    {detail.named > detail.lines.length
                        ? "We could not load all of these results, so other measurements may be missing."
                        : "We could not load all of these results, so some may be missing."}
                </p>
            ) : detail.named > detail.lines.length ? (
                <p className="chart-record-sub">
                    {detail.lines.length === 0
                        ? "These results have not arrived yet."
                        : `${detail.named - detail.lines.length} more of these results have not arrived yet.`}
                </p>
            ) : null}
            {trend && (
                <>
                    <Heading>Over time</Heading>
                    <ResultTrendChart trend={trend} />
                </>
            )}
            {single?.note && (
                <>
                    <Heading>Note on this result</Heading>
                    <div className="chart-record-note-block">{single.note}</div>
                </>
            )}
            {(report?.imagingStudy ?? []).length > 0 && (
                <>
                    <Heading>Images</Heading>
                    {(report?.imagingStudy ?? []).map((study) => study.reference?.split("/").pop()).filter(Boolean).map((studyId) => (
                        <button key={studyId} type="button" className="chart-record-line is-link" onClick={() => onOpen(`../diagnostics/imaging-studies/${studyId}`)}>
                            <span>View images</span>
                        </button>
                    ))}
                </>
            )}
            {detail.conclusion && (
                <>
                    <Heading>{whoSaid(detail, createdAtOrganization(report).name)}</Heading>
                    <div className="chart-record-note-block" data-testid="staff-record-conclusion">{detail.conclusion}</div>
                </>
            )}
            {/* After the signed words, as on the order row: whoever reads the result here must see
                that it was added to, not only what it first said. */}
            {/* In this panel's own ink: the shared component's sizes lose to index.css here and drew
                the addendum louder than the report it adds to. */}
            {detail.addenda.length > 0 && (
                <>
                    <Heading>Added after signing</Heading>
                    {detail.addenda.map((addendum, at) => (
                        <div key={addendum.at ?? at} className="chart-record-note-block" data-testid="staff-record-addendum">
                            {addendum.text}
                            <div className="chart-record-sub">
                                {[addendum.by, addendum.at ? formatDateTime(addendum.at) : undefined]
                                    .filter(Boolean)
                                    .join(" · ") || "Author not recorded"}
                            </div>
                        </div>
                    ))}
                </>
            )}
        </>
    );
};

// A day of readings lists exactly the readings its row counted, each with its value and time.
const ReadingsDayBody = ({ event }: { event: RecordEvent }) => {
    const observations = useFhirObservations({ autoLoad: false });
    const { list: observationsList, error } = ownedRead(observations, observations.observationsList);
    const members = useMemo(
        () => (event.memberIds ?? []).map((id) => observationsList.find((observation) => observation.id === id))
            .filter((observation): observation is Observation => Boolean(observation)),
        [event.memberIds, observationsList],
    );
    if (error) return <p className="chart-record-sub">These readings could not be loaded just now.</p>;
    return (
        <div className="chart-record-lines" data-testid="staff-record-readings">
            {members.map((reading) => (
                <div key={reading.id} className="chart-record-line">
                    <span>{reading.code?.text?.trim() || getCodeableConceptDisplay(reading.code) || "Reading"}</span>
                    <b>{vitalValue(reading) ?? "No value recorded"}</b>
                    <span>{reading.effectiveDateTime ? formatDateTime(reading.effectiveDateTime) : undefined}</span>
                </div>
            ))}
        </div>
    );
};

const VisitBody = ({ event, patientId, onSelect }: { event: RecordEvent; patientId?: string; onSelect: (eventId: string) => void }) => {
    const encounters = useFhirEncounters({ autoLoad: false });
    const observations = useFhirObservations({ autoLoad: false });
    const reports = useFhirDiagnosticReports({ autoLoad: false });
    const impressions = useFhirClinicalImpressions();
    const conditions = useFhirConditions();
    const documents = useFhirDocumentReferences();
    const encountersList = ownedRead(encounters, encounters.encountersList).list;
    const appointmentReads = useFhirAppointments();
    const appointmentsList = ownedRead(appointmentReads, appointmentReads.appointmentsList).list;
    const { list: observationsList, error: observationsError, incomplete: readingsIncomplete } = ownedRead(observations, observations.observationsList);
    const { list: diagnosticReportsList, error: reportsError, incomplete: resultsIncomplete } = ownedRead(reports, reports.diagnosticReportsList);
    const { list: clinicalImpressionsList, loading: notesPending, incomplete: notesIncomplete } = ownedRead(impressions, impressions.clinicalImpressionsList);
    const { list: conditionsList, loading: conditionsPending, incomplete: diagnosesIncomplete } = ownedRead(conditions, conditions.conditionsList);
    const { error: notesError } = impressions;
    const { error: conditionsError } = conditions;
    const { loading: documentsLoading, error: documentsError } = documents;
    // Documents carry no cache owner, so only those filed under this patient are theirs.
    const documentReferencesList = useMemo(
        () => (documents.documentReferencesList ?? []).filter((document) => document.subject?.reference === `Patient/${patientId}`),
        [documents.documentReferencesList, patientId],
    );
    const notesLoading = notesPending && !notesError;
    const conditionsLoading = conditionsPending && !conditionsError;

    const encounter = useMemo(
        () => encountersList.find((candidate) => candidate.id === idOf(event)),
        [encountersList, event],
    );
    const detail = useMemo(
        () => encounter
            ? buildVisitDetail(
                encounter,
                clinicalImpressionsList,
                observationsList,
                conditionsList,
                documentReferencesList,
                diagnosticReportsList,
                appointmentStartOf(appointmentsList),
            )
            : undefined,
        [encounter, clinicalImpressionsList, observationsList, conditionsList, documentReferencesList, diagnosticReportsList, appointmentsList],
    );
    const noteAuthors = useVisitNoteAuthors(detail?.notes, patientId);
    // A refused part is not shared with this reader; only a failed one is worth another try.
    const parts: [unknown, boolean | undefined, string][] = [
        [notesError, impressions.refused, "notes"],
        [observationsError, observations.refused, "readings"],
        [conditionsError, conditions.refused, "diagnoses"],
        [documentsError, documents.refused, "documents"],
        [reportsError, reports.refused, "results"],
    ];
    const unread = parts.filter(([error, refused]) => error && !refused).map(([, , name]) => name);
    // Read as of a cutoff and not in full: what they left out is unknown.
    const notInFull = ([[notesIncomplete, "notes"], [readingsIncomplete, "readings"], [diagnosesIncomplete, "diagnoses"], [documents.incomplete, "documents"], [resultsIncomplete, "results"]] as const)
        .filter(([incomplete]) => incomplete).map(([, name]) => name);
    const notShared = parts.filter(([error, refused]) => error && refused).map(([, , name]) => name);

    if (!detail) return null;
    if (notesLoading || conditionsLoading || documentsLoading) {
        return <Skeleton className="h-[90px] w-full rounded-[9px]" />;
    }
    const nothing = detail.notes.length + detail.vitals.length + detail.readings.length + detail.diagnoses.length
        + detail.results.length + detail.documents.length === 0;

    return (
        <>
            {detail.notes.map((note) => {
                const author = note.author || (note.authorReference && noteAuthors?.get(note.authorReference));
                return (
                    <div key={note.id}>
                        <Heading>{author ? `What ${author} wrote` : "What the clinician wrote"}</Heading>
                        <div className="chart-record-note-block" data-testid="staff-record-visit-note">
                            {note.text}
                            {stampOf(note.writtenAt) && <span className="chart-record-stamp">Written {stampOf(note.writtenAt)}</span>}
                        </div>
                    </div>
                );
            })}
            {[
                { title: 'Vitals linked to this visit', readings: detail.vitals },
                { title: 'Other readings linked to this visit', readings: detail.readings },
            ].map((group) => group.readings.length > 0 && (
                <Fragment key={group.title}>
                    <Heading>{group.title}</Heading>
                    {group.readings.map((vital) => (
                        <div key={vital.id} className="chart-record-line">
                            <span>{vital.label}</span>
                            <b>{vital.value}</b>
                            {vital.interpretation && (
                                <span className={vital.reassuring ? "chart-record-flag is-ok" : "chart-record-flag"}>{vital.interpretation}</span>
                            )}
                        </div>
                    ))}
                </Fragment>
            ))}
            {detail.diagnoses.length > 0 && (
                <>
                    <Heading>Diagnosed at this visit</Heading>
                    {detail.diagnoses.map((diagnosis) => (
                        <div key={diagnosis.id} className="chart-record-line">
                            <span>{diagnosis.label}</span>
                            {diagnosis.status && <span className="chart-record-range">{diagnosis.status}</span>}
                        </div>
                    ))}
                </>
            )}
            {detail.results.length > 0 && (
                <>
                    <Heading>Results from this visit</Heading>
                    {detail.results.map((result) => result.resourceType === 'Observation' ? (
                        <div key={`Observation/${result.id}`} className="chart-record-line">
                            <span>{result.label}</span>
                            <b>{result.value}</b>
                            {result.interpretation && (
                                <span className={result.reassuring ? 'chart-record-flag is-ok' : 'chart-record-flag'}>{result.interpretation}</span>
                            )}
                        </div>
                    ) : (
                        <button
                            key={result.id}
                            type="button"
                            className="chart-record-line is-link"
                            onClick={() => onSelect(`DiagnosticReport/${result.id}`)}
                        >
                            <span>{result.label}</span>
                        </button>
                    ))}
                </>
            )}
            {detail.documents.length > 0 && (
                <>
                    <Heading>Filed with this visit</Heading>
                    {detail.documents.map((document) => (
                        <div key={document.id} className="chart-record-line">
                            <span>{document.label}</span>
                            {stampOf(document.filedOn) && <span className="chart-record-range">{stampOf(document.filedOn)}</span>}
                        </div>
                    ))}
                </>
            )}
            {notShared.length > 0 && (
                <p className="chart-record-note">{`Not shared with you at this practice: ${notShared.join(", ")}.`}</p>
            )}
            {notInFull.length > 0 && (
                <p className="chart-record-note" data-testid="staff-record-visit-incomplete">
                    {`Some of this visit could not be read in full (${notInFull.join(", ")}), so it may be incomplete.`}
                </p>
            )}
            {unread.length > 0 ? (
                <p role="alert" className="chart-record-alert">
                    {`Some of this visit could not be loaded (${unread.join(", ")}). Please try again.`}
                </p>
            ) : nothing && notShared.length === 0 && notInFull.length === 0 ? (
                <EmptyState size="compact" title="Nothing recorded at this visit yet" description="Notes, readings and diagnoses appear here once they are added." />
            ) : null}
        </>
    );
};

interface StaffRecordDetailProps {
    event: RecordEvent;
    /** What a single-result report measured, which names it better than the report does. */
    title?: string;
    /** The practice's dot colour in the list, so the opened event carries the same one. */
    tone?: number;
    patientId?: string;
    onOpen: (path: string) => void;
    onSelect: (eventId: string) => void;
    /**
 * Open this visit's workspace, where its patient-visible note is written - including after the day
 * has ended (deck practitioner#s-encounter board 11). Only handed to a viewer who sees patients.
 */
    onOpenVisit?: (encounterId: string) => void;
}

/** The opened event: what it produced, the practice's internal notes, and where to go from it. */
export const StaffRecordDetail = ({ event, title, tone, patientId, onOpen, onSelect, onOpenVisit }: StaffRecordDetailProps) => {
    const fullRecord = chartPathOf(event);
    const visitId = onOpenVisit && visitEncounterId(event);

    return (
        <div className="chart-record-detail" data-testid="staff-record-opened">
            <h3>{event.kind === "results" ? title ?? event.lead ?? headlineOf(event) : headlineOf(event)}</h3>
            <span className="chart-record-who">
                {event.organizationName && <i className="chart-record-dot" data-tone={tone ?? 0} />}
                {[event.organizationName, event.clinicianName && event.kind !== "visit" ? event.clinicianName : undefined, whenLineOf(event)]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
            {event.kind !== "results" && event.detail && <p className="chart-record-sub">{event.detail}</p>}

            {event.kind === "results" ? (
                <ResultBody key={event.id} event={event} onOpen={onOpen} />
            ) : event.kind === "visit" ? (
                <VisitBody key={event.id} event={event} patientId={patientId} onSelect={onSelect} />
            ) : event.kind === "readings" ? (
                <ReadingsDayBody key={event.id} event={event} />
            ) : null}

            {patientId && (
                <div className="chart-record-internal">
                    <Heading>Internal notes, all dates</Heading>
                    <PatientNotes key={patientId} patientId={patientId} variant="record" />
                </div>
            )}

            <div className="chart-record-actions">
                {visitId && (
                    <button type="button" className="chart-record-action" onClick={() => onOpenVisit?.(visitId)}>
                        Open visit
                    </button>
                )}
                {event.kind === "results" && (
                    <button type="button" className="chart-record-action" onClick={() => onOpen(ORDER_PATH)}>
                        Order a repeat
                    </button>
                )}
                {fullRecord && (
                    <button type="button" className="chart-record-action is-primary" onClick={() => onOpen(fullRecord)}>
                        Open the full record
                    </button>
                )}
            </div>
        </div>
    );
};

export default StaffRecordDetail;
