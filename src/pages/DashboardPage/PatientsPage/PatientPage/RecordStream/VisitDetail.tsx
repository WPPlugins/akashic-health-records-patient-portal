import { Fragment, useMemo } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, FileClock, LoaderCircle, Video } from "lucide-react";

import { useFhirEncounters } from "../../../../../hooks/useFhirEncounters";
import { useFhirAppointments } from "../../../../../hooks/useFhirAppointments";
import { appointmentStartOf } from "../../../../../utils/visitWhen";
import { useFhirObservations } from "../../../../../hooks/useFhirObservations";
import { useFhirClinicalImpressions } from "../../../../../hooks/useFhirClinicalImpressions";
import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirDocumentReferences } from "../../../../../hooks/useFhirDocumentReferences";
import { useFhirDiagnosticReports } from "../../../../../hooks/useFhirDiagnosticReports";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { useFhirQuestionnaireResponses } from "../../../../../hooks/useFhirQuestionnaireResponses";
import { useQuestionnaireTitles } from "../../../../../hooks/useQuestionnaireTitles";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { OrgBadge } from "../../../../../components/ui/org-badge";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { buildVisitDetail } from "../../../../../utils/patientVisitDetail";
import NoteSections from "./NoteSections";
import { FieldHistoryProvider } from "../../../../../components/FieldHistory/FieldHistoryProvider";
import { ShowFieldHistoryToggle } from "../../../../../components/FieldHistory/ShowFieldHistoryToggle";
import { BoundValue } from "./BoundValue";
import { medicationNameOf } from "../../../../../utils/medicationName";
import { isFromAnotherHealthSystem } from "../../../../../utils/personalRecordSource";
import { encounterIsVirtual } from "../../../../../utils/encounterClass";
import type { MedicationRequest } from "fhir/r4";
import "./RecordStream.css";

export const visitMedicines = (medicationRequestsList: MedicationRequest[] | undefined, visitId: string) =>
    (medicationRequestsList ?? [])
        .filter((request) => request.encounter?.reference?.split("/").pop() === visitId)
        // An imported request is what another system recorded, not a medicine this visit changed.
        .filter((request) => !isFromAnotherHealthSystem(request))
        .filter((request) => !["draft", "entered-in-error", "cancelled"].includes(request.status ?? ""))
        .map((request) => ({
            id: request.id ?? "",
            name: medicationNameOf(request) ?? "A prescription",
            dose: request.dosageInstruction?.[0]?.text?.trim(),
        }))
        .filter((medicine) => medicine.id.length > 0);

/**
 * ONE VISIT, OPENED -, step 2.
 *
 * EVENTS ARE CONTAINERS: a visit happened, so it opens onto what came out of it. What the clinician
 * wrote, what they concluded, and the vitals taken that day are most of what a patient opens a visit to
 * read, and all three carry their encounter today - which is why this ships without touching a write path.
 *
 * MEDICINES CHANGED are the prescriptions whose own `encounter` is this visit - never ones that merely
 * share its date. Drafts and ones entered in error are not medicines the patient was given.
 *
 * COMPLETED FORMS are the answers whose own `encounter` is this visit. Each names its form only by
 * reference, so the titles come from the shared form-title reader: one read per form for the session.
 * A title still arriving is a placeholder, and one that could not be read is "A form" with its date -
 * never another form's name.
 *
 * Measurements are the deck's, in RecordStream.css: an 18px title, the practice's mark beside who
 * saw the patient, uppercase 13px section heads, the note as a lifted card with a 3px blue left edge,
 * a vital row with a hairline above it, and each result it ordered as a card that opens.
 */

/** "Sat August 22, 2026" - the visit's own day as the deck titles it. */
const longDate = (when?: string): string => {
    if (!when) return "This visit";
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return "This visit";
    const weekday = at.toLocaleDateString(undefined, { weekday: "short" });
    const day = at.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
    return `${weekday} ${day}`;
};

/** "22 Aug, 4:12pm" - the stamp under a note. Short, because it is a footnote to what was written. */
const shortStamp = (when?: string): string | undefined => {
    if (!when) return undefined;
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) return undefined;
    return at.toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
    });
};

const SectionHeading = ({ children }: { children: React.ReactNode }) => (
    <p className="ahr-rs-sh2">{children}</p>
);

export const VisitDetail = () => {
    const { visitId } = useParams<{ visitId: string }>();
    const navigate = useNavigate();
    // Supplied by RecordDetailOverlay. Closing is not a navigation away from the record - the
    // record is still mounted behind this - so it must not be written as one.
    const { close } = useOutletContext<{ close: () => void }>();

    const { encountersList, loading: encountersLoading, error: encountersError } = useFhirEncounters();
    const { observationsList, loading: observationsLoading, error: observationsError, incomplete: observationsIncomplete } = useFhirObservations();
    const { clinicalImpressionsList, loading: impressionsLoading, error: impressionsError, incomplete: impressionsIncomplete } = useFhirClinicalImpressions();
    const { conditionsList, loading: conditionsLoading, error: conditionsError, incomplete: conditionsIncomplete } = useFhirConditions();
    const { documentReferencesList, loading: documentsLoading, error: documentsError, incomplete: documentsIncomplete } = useFhirDocumentReferences();
    const { diagnosticReportsList, loading: reportsLoading, error: reportsError, incomplete: reportsIncomplete } = useFhirDiagnosticReports();
    const { medicationRequestsList, loading: medicinesLoading, error: medicinesError, incomplete: medicinesIncomplete } = useFhirMedicationRequests();
    const { questionnaireResponsesList, loading: formsLoading, error: formsError, incomplete: formsIncomplete } = useFhirQuestionnaireResponses();
    // The parts of this visit that could not be read, so their absence is never read as "nothing".
    const unreadParts = [
        impressionsError && 'notes',
        observationsError && 'readings',
        conditionsError && 'diagnoses',
        documentsError && 'documents',
        reportsError && 'results',
        medicinesError && 'medicines',
        formsError && 'forms',
    ].filter((part): part is string => Boolean(part));
    // A part that answered only in part may hold more than it shows, so its silence is not "nothing" either.
    const partialParts = [
        impressionsIncomplete && !impressionsError && 'notes',
        observationsIncomplete && !observationsError && 'readings',
        conditionsIncomplete && !conditionsError && 'diagnoses',
        documentsIncomplete && !documentsError && 'documents',
        reportsIncomplete && !reportsError && 'results',
        medicinesIncomplete && !medicinesError && 'medicines',
        formsIncomplete && !formsError && 'forms',
    ].filter((part): part is string => Boolean(part));

    const forms = useMemo(
        () =>
            (questionnaireResponsesList ?? [])
                .filter((response) => response.encounter?.reference?.split("/").pop() === visitId)
                .filter((response) => ["completed", "amended"].includes(response.status ?? ""))
                .filter((response) => Boolean(response.id))
                .sort((left, right) => (left.authored ?? "").localeCompare(right.authored ?? "")),
        [questionnaireResponsesList, visitId],
    );
    // The forms are the visit's practice's, so they are asked for as that practice: the patient host has none.
    const visitPractice = (encountersList ?? [])
        .find((candidate) => candidate.id === visitId)
        ?.serviceProvider?.reference?.match(/^Organization\/([^/]+)$/)?.[1];
    const formTitles = useQuestionnaireTitles(forms.map((response) => response.questionnaire), visitPractice);

    const medicines = useMemo(() => visitMedicines(medicationRequestsList, visitId), [medicationRequestsList, visitId]);

    const appointmentReads = useFhirAppointments();
    // Another patient's cached list never dates this patient's visit.
    const appointmentsList = appointmentReads.listIsThisPatients ? appointmentReads.appointmentsList : undefined;
    const encounter = useMemo(
        () => (encountersList ?? []).find((candidate) => candidate.id === visitId),
        [encountersList, visitId],
    );

    const detail = useMemo(
        () =>
            encounter
                ? buildVisitDetail(
                      encounter,
                      clinicalImpressionsList ?? [],
                      observationsList ?? [],
                      conditionsList ?? [],
                      documentReferencesList ?? [],
                      diagnosticReportsList ?? [],
                      appointmentStartOf(appointmentsList ?? []),
                  )
                : undefined,
        [encounter, clinicalImpressionsList, observationsList, conditionsList, documentReferencesList, diagnosticReportsList, appointmentsList],
    );

    // Conditions are part of the empty test below, so a visit must not be called empty while they are
    // still arriving - that renders "nothing was recorded" and then contradicts it a moment later.
    const loading = encountersLoading || observationsLoading || impressionsLoading || conditionsLoading
        || documentsLoading || reportsLoading || medicinesLoading || formsLoading;

    return (
        <div>
            {/* ⬅️ Back to the stream by name, not by a bare arrow. A patient two taps into a record
                needs to know what they are going back TO. */}
            <button type="button" onClick={close} className="back-link ahr-rs-back">
                <ChevronLeft aria-hidden="true" />
                My Visits &amp; Results
            </button>

            {loading && !detail ? (
                <div className="space-y-3">
                    <Skeleton className="h-7 w-3/4" />
                    <Skeleton className="h-[120px] w-full rounded-[9px]" />
                </div>
            ) : !detail && encountersError ? (
                <p className="ak-notice ak-notice--error mt-6" role="alert">
                    We could not load this visit just now. Please try again.
                </p>
            ) : !detail ? (
                /* NOT "no visits". This is one visit that could not be found, and saying the record is
 empty would be a claim about the whole record made from a single failed lookup. */
                <EmptyState
                    icon={FileClock}
                    title="We could not find that visit"
                    description="It may have been removed, or the link may be out of date. Your other visits are still in your record."
                />
            ) : (
                <FieldHistoryProvider>
                    <h1 className="ak-page-title ahr-rs-h1">
                        {/* History comes from the field that supplied the date: care start, else check-in. A booked start is not
                            on this record, so it has no history here. */}
                        {encounter?.period?.start
                            ? <BoundValue resourceType="Encounter" id={encounter?.id} path="period.start" label={longDate(detail.when)} />
                            : encounter?.statusHistory?.some((entry) => entry.status === "arrived" && entry.period?.start)
                                ? <BoundValue resourceType="Encounter" id={encounter?.id} path="statusHistory" label={longDate(detail.when)} />
                                : longDate(detail.when)}
                    </h1>
                    {(detail.clinician || detail.practice) && (
                        <p className="ahr-rs-who">
                            {detail.practice && <OrgBadge name={detail.practice} />}
                            {detail.clinician && (
                                <BoundValue resourceType="Encounter" id={encounter?.id} path="participant.0.individual.display" label={detail.clinician} />
                            )}
                            {detail.clinician && detail.practice && " · "}
                            {detail.practice && (
                                <BoundValue resourceType="Encounter" id={encounter?.id} path="serviceProvider.display" label={detail.practice} />
                            )}
                        </p>
                    )}
                    {detail.reason && (
                        <p className="ahr-rs-why">
                            <BoundValue
                                resourceType="Encounter"
                                id={encounter?.id}
                                path={encounter?.reasonCode?.[0]?.text?.trim() ? "reasonCode.0.text" : "type.0.text"}
                                label={detail.reason}
                            />
                        </p>
                    )}
                    {encounterIsVirtual(encounter) && (
                        <p className="ahr-rs-visit-kind">
                            <Video aria-hidden="true" size={16} />
                            <BoundValue resourceType="Encounter" id={encounter?.id} path="class" label="Video visit" />
                        </p>
                    )}
                    <ShowFieldHistoryToggle showLabel="Show edit history" hideLabel="Hide edit history" />

                    {/* 🩺 CLINICAL NOTES ARE THE PATIENT'S TO READ BY DEFAULT — Cures Act information
                        blocking, and a clinician-review gate on release is itself blocking. ⇒ card 743
                        carries the detail; this surface simply does not withhold. */}
                    {detail.notes.length > 0 &&
                        detail.notes.map((note) => (
                            <div key={note.id}>
                                <SectionHeading>
                                    <BoundValue
                                        resourceType="ClinicalImpression"
                                        id={note.id}
                                        path="summary"
                                        label={note.author ? `What ${note.author} wrote` : "What your clinician wrote"}
                                    />
                                </SectionHeading>
                                <div className="ak-card ak-card--panel ak-card--edge ahr-rs-note">
                                    <NoteSections text={note.text} />
                                    {shortStamp(note.writtenAt) && (
                                        <span className="ahr-rs-stamp">
                                            <BoundValue resourceType="ClinicalImpression" id={note.id} path="date" label={"Written " + shortStamp(note.writtenAt)} />
                                        </span>
                                    )}
                                </div>
                            </div>
                        ))}

                    {[
                        { title: 'Vitals linked to this visit', readings: detail.vitals },
                        { title: 'Other readings linked to this visit', readings: detail.readings },
                    ].map((group) => group.readings.length > 0 && (
                        <Fragment key={group.title}>
                            <SectionHeading>{group.title}</SectionHeading>
                            {group.readings.map((vital) => (
                                <div key={vital.id} className="ahr-rs-vit">
                                    <span><BoundValue resourceType="Observation" id={vital.id} path={vital.valuePath} label={vital.label} /></span>
                                    <b>{vital.value}</b>
                                    {vital.interpretation && (
                                        <span
                                            // THE SAME ROW EXISTS ON THE RESULTS SURFACE AND IT USES
                                            // text-warning HERE. ResultDetail renders an identical
                                            // block - same markup, same 11.5px, same font-[650] on the
                                            // reassuring branch - and differs by this one token. This
                                            // copy drew a NOT-reassuring reading in the faintest step
                                            // of the ink scale, quieter than the normal one beside it
                                            // and quieter than the label above it.
                                            //
                                            // Quiet is the right instinct: a patient reading last
                                            // month's visit is not a monitor and does not need to be
                                            // shouted at. But the results copy already says where the
                                            // line is - "softening a flagged result is the one edit
                                            // that could change what somebody does about it" - and
                                            // --faint is 2.75:1 on this row, which is softening it out
                                            // of legibility rather than out of alarm.
                                            className={`ahr-rs-flag ${vital.reassuring ? "ahr-rs-ok" : "ahr-rs-warn"}`}
                                        >
                                            <BoundValue resourceType="Observation" id={vital.id} path="interpretation" label={vital.interpretation} />
                                        </span>
                                    )}
                                </div>
                            ))}
                        </Fragment>
                    ))}

                    {/* 🩺 WHAT THE CLINICIAN CONCLUDED. Measured on staging: a visit carrying a Sore
                        throat diagnosis said "Nothing was recorded at this visit yet", and another
                        carrying Acute pharyngitis showed only its vitals — in both cases the Condition
                        named that exact encounter, so the join existed and was simply never asked for.
                        ⚠️ The empty state was not merely thin, it was a positive claim that nothing
                        happened at a visit where a diagnosis was made. */}
                    {detail.diagnoses.length > 0 && (
                        <>
                            <SectionHeading>Diagnosed at this visit</SectionHeading>
                            {detail.diagnoses.map((diagnosis) => (
                                <div key={diagnosis.id} className="ahr-rs-vit">
                                    <span><BoundValue resourceType="Condition" id={diagnosis.id} path="code" label={diagnosis.label} /></span>
                                    {/* A resolved condition still belongs to the visit it was made at —
                                        dropping it would rewrite that day — but saying so is what stops
                                        the row reading as something the patient still has. */}
                                    {diagnosis.status && (
                                        <span className="ahr-rs-flag">
                                            <BoundValue resourceType="Condition" id={diagnosis.id} path="clinicalStatus" label={diagnosis.status} />
                                        </span>
                                    )}
                                </div>
                            ))}
                        </>
                    )}

                    {/* 📎 WHAT WAS FILED WITH THIS VISIT. A document attached to nothing is a file in
                        a list, and this is the reading end of attaching one: the container the patient
                        already opens shows what was filed against it, with no new destination anywhere.
                        The join is the document's own `context.encounter`, never the day it was uploaded. */}
                    {detail.results.length > 0 && (
                        <>
                            <SectionHeading>Test results linked to this visit</SectionHeading>
                            {detail.results.map((result) => result.resourceType === 'Observation' ? (
                                <div key={`Observation/${result.id}`} className="ahr-rs-vit">
                                    <span><BoundValue resourceType="Observation" id={result.id} path="code" label={result.label} /></span>
                                    <b><BoundValue resourceType="Observation" id={result.id} path={result.valuePath ?? 'valueQuantity'} label={result.value ?? ''} /></b>
                                    {result.interpretation && (
                                        <span className={`ahr-rs-flag ${result.reassuring ? 'ahr-rs-ok' : 'ahr-rs-warn'}`}>
                                            <BoundValue resourceType="Observation" id={result.id} path="interpretation" label={result.interpretation} />
                                        </span>
                                    )}
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    key={result.id}
                                    onClick={() => navigate(`/dashboard/patient/result/${result.id}`)}
                                    className="ak-card ahr-rs-lnk"
                                >
                                    <span>
                                        <b>{result.label}</b>
                                        {/* Only released reports reach a patient, so every one listed here is ready. */}
                                        <span className="ahr-rs-sub">Results ready</span>
                                    </span>
                                    <ChevronRight className="ahr-rs-go" aria-hidden="true" />
                                </button>
                            ))}
                        </>
                    )}

                    {medicines.length > 0 && (
                        <>
                            <SectionHeading>Medicines changed</SectionHeading>
                            {medicines.map((medicine) => (
                                <button
                                    type="button"
                                    key={medicine.id}
                                    onClick={() => navigate(`/dashboard/patient/medications/medication-requests/${medicine.id}`)}
                                    className="ak-card ahr-rs-lnk"
                                >
                                    <span>
                                        <b>{medicine.name}</b>
                                        {medicine.dose && <span className="ahr-rs-sub">{medicine.dose}</span>}
                                    </span>
                                    <ChevronRight className="ahr-rs-go" aria-hidden="true" />
                                </button>
                            ))}
                        </>
                    )}

                    {forms.length > 0 && (
                        <>
                            <SectionHeading>Completed forms</SectionHeading>
                            {forms.map((response) => {
                                const title = response.questionnaire ? formTitles[response.questionnaire] : { state: "failed" as const };
                                const on = response.authored
                                    ? new Date(response.authored).toLocaleDateString(undefined, { month: "long", day: "numeric" })
                                    : undefined;
                                const byYou = response.author?.reference?.startsWith("Patient/")
                                    || response.source?.reference?.startsWith("Patient/");
                                return (
                                    <button
                                        type="button"
                                        key={response.id}
                                        onClick={() => navigate(`/dashboard/patient/questionnaire-responses/${response.id}`)}
                                        className="ak-card ahr-rs-lnk"
                                    >
                                        <span>
                                            {title?.state === "ready" ? (
                                                <b>{title.title}</b>
                                            ) : title?.state === "failed" ? (
                                                <b>A form</b>
                                            ) : (
                                                <Skeleton className="h-5 w-48" aria-label="Loading the form's name" />
                                            )}
                                            {on && (
                                                <span className="ahr-rs-sub">
                                                    {byYou ? `You submitted this on ${on}` : `Submitted on ${on}`}
                                                </span>
                                            )}
                                        </span>
                                        <ChevronRight className="ahr-rs-go" aria-hidden="true" />
                                    </button>
                                );
                            })}
                        </>
                    )}

                    {detail.documents.length > 0 && (
                        <>
                            <SectionHeading>Filed with this visit</SectionHeading>
                            {detail.documents.map((document) => (
                                <div key={document.id} className="ahr-rs-vit">
                                    <span><BoundValue resourceType="DocumentReference" id={document.id} path="description" label={document.label} /></span>
                                    {shortStamp(document.filedOn) && (
                                        <span className="ahr-rs-flag">
                                            <BoundValue resourceType="DocumentReference" id={document.id} path="date" label={shortStamp(document.filedOn) ?? ""} />
                                        </span>
                                    )}
                                </div>
                            ))}
                        </>
                    )}

                    {/* 🚨 A VISIT THAT PRODUCED NOTHING STILL OPENS AND SAYS SO — the card's second
                        control. Silence here reads as a broken page; this reads as a quiet visit.
                        ⚠️ Documents belong in this test for the same reason conditions were added to it:
                        a visit that carries only a filed document would otherwise say nothing happened
                        at it while listing the thing that did. */}
                    {unreadParts.length > 0 && (
                        <p className="ak-notice ak-notice--error mt-6" role="alert">
                            {`Some of this visit could not be loaded (${unreadParts.join(', ')}). Please try again.`}
                        </p>
                    )}
                    {/* The visit opens as soon as it is read, but its notes, readings and the rest can still be on the way:
                        nothing is called empty until every part has answered. */}
                    {loading && (
                        <p className="mt-6 flex items-center gap-2 text-sm text-ink-muted" role="status">
                            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                            Loading the rest of this visit…
                        </p>
                    )}
                    {!loading && partialParts.length > 0 && (
                        <p className="ak-notice ak-notice--sm mt-6" role="status">
                            {`We could not load all of this visit (${partialParts.join(', ')}), so some of it may be missing.`}
                        </p>
                    )}
                    {!loading && unreadParts.length === 0 && partialParts.length === 0 && detail.notes.length === 0 && detail.vitals.length === 0 && detail.readings.length === 0 && detail.diagnoses.length === 0
                        && detail.documents.length === 0 && detail.results.length === 0 && medicines.length === 0 && forms.length === 0 && (
                        <p className="mt-6 text-sm text-ink-muted">
                            Nothing was recorded at this visit yet. Notes and readings appear here once
                            your practice adds them.
                        </p>
                    )}
                </FieldHistoryProvider>
            )}
        </div>
    );
};

export default VisitDetail;
