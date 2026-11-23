import { useEffect, useMemo, useState } from "react";
import { useNavigate, useOutletContext, useParams } from "react-router-dom";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, FlaskConical } from "lucide-react";
import type { DiagnosticReport, Observation } from "fhir/r4";

import { useFhirDiagnosticReports } from "../../../../../hooks/useFhirDiagnosticReports";
import { useFhirObservations } from "../../../../../hooks/useFhirObservations";
import { useFhirEncounters } from "../../../../../hooks/useFhirEncounters";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { OrgBadge } from "../../../../../components/ui/org-badge";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { Button } from "../../../../../components/ui/button";
import { whoSaid,
    buildResultDetail,
    buildResultSeries,
    type ResultLine,
    type ResultPoint,
} from "../../../../../utils/patientResultDetail";
import { createdAtOrganization } from "../../../../../utils/createdAtOrganization";
import { FieldHistoryProvider } from "../../../../../components/FieldHistory/FieldHistoryProvider";
import { BoundValue } from "./BoundValue";
import { plainTestName } from "../../../../../utils/plainTestName";
import { ShowFieldHistoryToggle } from "../../../../../components/FieldHistory/ShowFieldHistoryToggle";
import "./RecordStream.css";
import { PrintRecord, PrintableRegion } from "../../../../../components/ui/print-record";
import { ReportAddenda } from "../../../../../components/LabReports/ReportAddenda";
import { formatDateTime } from "../../../../../utils/dateUtils";
import { StoredAttachmentActions } from "../../../../../components/FhirDocumentReferenceDisplay/FhirDocumentReferenceDisplay";
import { useDiagnosticReportServiceContext } from "../../../../../services/DiagnosticReportService";
import {
    correctionMarker,
    earlierVersions,
    versionStatus,
    type CorrectionMarker,
    type EarlierVersion,
} from "../../../../../utils/reportVersions";

/**
 * ONE SET OF RESULTS, OPENED - second container.
 *
 * The stream's *"Blood test - 4 results"* row is a promise that the four are one tap away, and until
 * this existed that row pointed at a route nothing was mounted on. Nothing could catch it: a route
 * that was never written cannot fail a type check, and every test on both sides passes.
 *
 * Measurements are the deck's own, in RecordStream.css: an 18px title, the lab's mark beside its name
 * and the date, the visit it was ordered at as a quiet row that opens it, one result as a big number on
 * a lifted card with its usual range and a tag, a line of the same test over time, and a panel as rows.
 */

const longDate = (when?: string): string | undefined => {
    if (!when) return undefined;
    const at = new Date(when);
    return Number.isNaN(at.getTime())
        ? undefined
        : at.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
};

const monthDay = (when?: string): string | undefined => {
    if (!when) return undefined;
    const at = new Date(when);
    return Number.isNaN(at.getTime()) ? undefined : at.toLocaleDateString(undefined, { day: "numeric", month: "long" });
};

// Named for whoever reported it, as the staff record does; an imaging read is not the lab's.
export const saidBy = (who?: string): string => (who ? `What ${who} said` : "What the lab said");

const SectionHeading = ({ children }: { children: React.ReactNode }) => (
    <p className="ahr-rs-sh2">{children}</p>
);

/**
 * THE DECK'S BIG-NUMBER TREATMENT, and it is for a report carrying ONE result.
 *
 * A single number is what somebody opened the screen to read, and giving it the whole width is the
 * difference between a result and a row in a table. It cannot be the treatment for a panel of six:
 * six 42px numbers is a screen with no shape, and the reader has lost which one they came for.
 */
const BigResult = ({ line, title }: { line: ResultLine; title: string }) => {
    const [number, ...unit] = line.value.split(" ");

    return (
        <div className="ak-card ak-card--panel ahr-rs-big">
            {/* What was measured, as the lab named it; a report titled with the test itself already says so. */}
            {line.label !== title && <span className="ahr-rs-name">{line.label}</span>}
            <b>
                <BoundValue resourceType="Observation" id={line.id} path={line.valuePath} label={number} />
                {unit.length > 0 && <span className="ahr-rs-u">{unit.join(" ")}</span>}
            </b>
            {line.range && (
                <span className="ahr-rs-rng">
                    <BoundValue resourceType="Observation" id={line.id} path="referenceRange" label={line.range} />
                </span>
            )}
            {line.interpretation && (
                <span className={`ak-pill ${line.reassuring ? "ak-pill--ok" : "ak-pill--warn"}`}>
                    <BoundValue resourceType="Observation" id={line.id} path="interpretation" label={line.interpretation} />
                </span>
            )}
            {line.changedHere && <span className="ahr-rs-rng" data-testid="result-changed-here">{line.changedHere}</span>}
        </div>
    );
};

/**
 * THE SAME TEST OVER TIME. Each point is placed by its value between the lowest and highest in the
 * series, and labelled with that value as the lab sent it; the first and last carry their year.
 */
const OverTime = ({ points }: { points: ResultPoint[] }) => {
    const values = points.map((point) => point.value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const span = high - low || 1;
    const x = (index: number) => 10 + (index * 280) / (points.length - 1);
    const y = (value: number) => 12 + ((high - value) * 66) / span;
    const last = points[points.length - 1]!;
    const yearOf = (when: string) => String(new Date(when).getFullYear());

    return (
        <div className="ak-card ak-card--panel ahr-rs-spark">
            <svg viewBox="0 0 300 90" preserveAspectRatio="none" role="img" aria-label="This test over time">
                <polyline points={points.map((point, index) => `${x(index)},${y(point.value)}`).join(" ")} />
                {/* A zero-length line with a round cap, so the dot stays round when the chart stretches. */}
                <polyline className="ahr-rs-dot" points={`${x(points.length - 1)},${y(last.value)} ${x(points.length - 1)},${y(last.value)}`} />
            </svg>
            <div className="ahr-rs-xs">
                {points.map((point, index) => (
                    <span key={point.id}>
                        {point.value}
                        {(index === 0 || index === points.length - 1) && <b>{yearOf(point.when)}</b>}
                    </span>
                ))}
            </div>
        </div>
    );
};

/**
 * A CORRECTED REPORT SAYS SO, and when and why, beside its title. The current version is always what
 * the page shows; the marker opens the earlier ones below it, read only when asked for.
 */
const CorrectedMarker = ({ marker, open, onToggle }: { marker: CorrectionMarker; open: boolean; onToggle: () => void }) => {
    const on = longDate(marker.on);

    return (
        <button type="button" onClick={onToggle} aria-expanded={open} className="ahr-rs-lnk ahr-rs-lnk--sm">
            <span>
                <span className="ahr-rs-sub">
                    <b>{on ? `Corrected on ${on}` : "Corrected"}</b>
                    {marker.reason}
                </span>
            </span>
            {open
                ? <ChevronUp className="ahr-rs-go" aria-hidden="true" />
                : <ChevronDown className="ahr-rs-go" aria-hidden="true" />}
        </button>
    );
};

// After the current result, so what the patient reads first is always what stands now.
const EarlierVersions = ({ report }: { report: DiagnosticReport }) => {
    const { fetchDiagnosticReportHistory } = useDiagnosticReportServiceContext();
    const [versions, setVersions] = useState<EarlierVersion[] | undefined>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        if (!report.id) return;
        let live = true;
        fetchDiagnosticReportHistory(report.id)
            .then((history) => { if (live) setVersions(earlierVersions(history, report)); })
            .catch(() => { if (live) setFailed(true); });
        return () => { live = false; };
    }, [report, fetchDiagnosticReportHistory]);

    return failed ? (
        <p className="ak-notice ak-notice--error mt-4" role="alert">
            We could not load the earlier versions just now. Please try again.
        </p>
    ) : !versions ? (
        <Skeleton className="h-[60px] w-full rounded-none" />
    ) : versions.length === 0 ? (
        <EmptyState size="compact" title="There is no earlier version to show." />
    ) : (
        <>
            <SectionHeading>Earlier versions</SectionHeading>
            {versions.map((version) => (
                <div key={version.versionId} className="ahr-rs-version">
                    <div className="ahr-rs-vit">
                        <span>{longDate(version.when) ?? "Earlier"}</span>
                        <b>{versionStatus(version.status)}</b>
                    </div>
                    {version.conclusion && <p className="ahr-rs-said">{version.conclusion}</p>}
                    {version.reports.map((attachment) => (
                        <StoredAttachmentActions key={attachment.url} attachment={attachment} />
                    ))}
                </div>
            ))}
        </>
    );
};

interface ResultDetailProps {
    /** Given when mounted outside the stream, where the id is not the route's `resultId`. */
    resultId?: string;
    onBack?: () => void;
    backLabel?: string;
}

export const ResultDetail = ({ resultId: givenId, onBack, backLabel = "My Visits & Results" }: ResultDetailProps = {}) => {
    const params = useParams<{ resultId: string }>();
    const resultId = givenId ?? params.resultId;
    const navigate = useNavigate();
    // Supplied by RecordDetailOverlay. Closing is not a navigation away from the record - the
    // record is still mounted beside or under this - so it must not be written as one.
    const outlet = useOutletContext<{ close: () => void } | undefined>();
    const close = onBack ?? outlet?.close;

    const {
        diagnosticReportsList, loading: reportsLoading, error: reportsError, refused: reportsRefused,
        failureIsThisPatients: reportsFailureIsThisPatients, refreshDiagnosticReports,
    } = useFhirDiagnosticReports();
    const {
        observationsList, loading: observationsLoading, error: observationsError, refused: observationsRefused,
        failureIsThisPatients: observationsFailureIsThisPatients, refreshObservations,
    } = useFhirObservations({ refreshOnOpen: true });
    // A cached result is shown only while this patient may still read it; a refused re-read ends that,
    // for the report as a whole or for the values alone.
    const refused = reportsRefused && reportsFailureIsThisPatients;
    const valuesRefused = observationsRefused && observationsFailureIsThisPatients;
    const observations = useMemo(() => (valuesRefused ? [] : observationsList ?? []), [valuesRefused, observationsList]);
    const tryAgain = () => {
        void refreshDiagnosticReports();
        void refreshObservations();
    };
    const { encountersList } = useFhirEncounters();

    const report = useMemo(
        () => (diagnosticReportsList ?? []).find((candidate) => candidate.id === resultId),
        [diagnosticReportsList, resultId],
    );

    const detail = useMemo(
        () => {
            const built = report ? buildResultDetail(report, observations) : undefined;
            return built && { ...built, title: plainTestName(built.title), lines: built.lines.map((line) => ({ ...line, label: plainTestName(line.label) })) };
        },
        [report, observations],
    );
    // Values on screen from an earlier read are as stale as the report when their own re-read fails.
    const valuesCached = (detail?.lines.length ?? 0) > 0;
    const stale = Boolean(reportsError) || (Boolean(observationsError) && !valuesRefused && valuesCached);

    const marker = useMemo(() => correctionMarker(report), [report]);
    // Held against the report it was opened for, so moving to another result starts closed.
    const [versionsOpenFor, setVersionsOpenFor] = useState<string | undefined>();
    const versionsOpen = Boolean(report?.id) && versionsOpenFor === report?.id;

    const loading = reportsLoading || observationsLoading;
    const single = detail?.lines.length === 1 ? detail.lines[0] : undefined;

    const series = useMemo(() => {
        const own = single && (observationsList ?? []).find((observation: Observation) => observation.id === single.id);
        return own ? buildResultSeries(own, observationsList ?? []) : [];
    }, [single, observationsList]);

    // The lab that ran it when the report names one, otherwise the practice the report was filed at.
    const performerRef = report?.performer?.[0];
    const performerIsOrg = performerRef?.reference?.split("/").slice(-2)[0] === "Organization";
    const practice = (performerIsOrg ? detail?.performer : undefined) ?? createdAtOrganization(report).name;
    const person = performerIsOrg ? undefined : detail?.performer;

    // The visit it was ordered at, from the report's own encounter. Named only once that visit is read.
    const orderedAtId = report?.encounter?.reference?.split("/").pop();
    const orderedAt = orderedAtId ? (encountersList ?? []).find((encounter) => encounter.id === orderedAtId) : undefined;
    const orderedOn = monthDay(orderedAt?.period?.start);
    const orderedBy = orderedAt?.participant?.[0]?.individual?.display?.trim();

    // The record is what leaves Akashic on paper, so who signed it and what was added since go with it.
    const signer = detail?.signer;
    const signedStamp = signer
        ? [`Signed by ${signer}`, report?.issued ? formatDateTime(report.issued) : undefined].filter(Boolean).join(" · ")
        : undefined;
    const addenda = detail?.addenda ?? [];

    const nothingFiled = detail && detail.named === 0 && detail.lines.length === 0 && !detail.conclusion
        && detail.reports.length === 0 && !detail.withheld;

    return (
        <div>
            <button type="button" onClick={close} className="back-link ahr-rs-back">
                <ChevronLeft aria-hidden="true" />
                {backLabel}
            </button>

            {loading && !detail ? (
                <div className="space-y-3">
                    <Skeleton className="h-7 w-3/4" />
                    <Skeleton className="h-[120px] w-full rounded-none" />
                </div>
            ) : refused ? (
                <p className="ak-notice ak-notice--error mt-6" role="alert">
                    You do not have access to these results.
                </p>
            ) : !detail && reportsError ? (
                <p className="ak-notice ak-notice--error mt-6" role="alert">
                    We could not load these results just now. Please try again.
                </p>
            ) : !detail ? (
                /* NOT "no results". One report could not be found, and saying the record holds none
 would be a claim about the whole record made from a single failed lookup. */
                <EmptyState
                    icon={FlaskConical}
                    title="We could not find those results"
                    description="They may have been removed, or the link may be out of date. Your other results are still in your record."
                />
            ) : (
                <FieldHistoryProvider>
                  {stale && (
                    <div className="ak-notice ak-notice--error grid justify-items-start gap-2 mb-4" role="alert">
                      <p>We could not check these results for changes just now, so they may be out of date.</p>
                      <Button className="btn btn-blue" onClick={tryAgain}>Try again</Button>
                    </div>
                  )}
                  <PrintableRegion>
                    <h1 className="ak-page-title ahr-rs-h1">
                        <BoundValue resourceType="DiagnosticReport" id={report?.id} path="code" label={detail.title} />
                    </h1>
                    {(practice || person || detail.when) && (
                        <p className="ahr-rs-who">
                            {practice && <OrgBadge name={practice} />}
                            {[
                                practice && (performerIsOrg
                                    ? <BoundValue key="practice" resourceType="DiagnosticReport" id={report?.id} path="performer.0.display" label={practice} />
                                    : <span key="practice">{practice}</span>),
                                person && <BoundValue key="person" resourceType="DiagnosticReport" id={report?.id} path="performer.0.display" label={person} />,
                                longDate(detail.when) && <BoundValue key="when" resourceType="DiagnosticReport" id={report?.id} path={report?.effectiveDateTime ? "effectiveDateTime" : "issued"} label={longDate(detail.when) ?? ""} />,
                            ].filter(Boolean).flatMap((part, index) => (index ? [" · ", part] : [part]))}
                        </p>
                    )}
                    {report && marker && (
                        <CorrectedMarker
                            marker={marker}
                            open={versionsOpen}
                            onToggle={() => setVersionsOpenFor(versionsOpen ? undefined : report.id)}
                        />
                    )}
                    {orderedAt && orderedOn && (
                        <button
                            type="button"
                            onClick={() => navigate(`/dashboard/patient/visit/${orderedAt.id}`)}
                            className="ahr-rs-lnk ahr-rs-lnk--sm"
                        >
                            <span>
                                <span className="ahr-rs-sub">
                                    {orderedBy ? `Ordered by ${orderedBy} at your` : "Ordered at your"}
                                    <b>{orderedOn} visit</b>
                                </span>
                            </span>
                            <ChevronRight className="ahr-rs-go" aria-hidden="true" />
                        </button>
                    )}
                    <ShowFieldHistoryToggle />
                    <PrintRecord />

                    {single ? (
                        <>
                            <BigResult line={single} title={detail.title} />
                            {series.length >= 2 && (
                                <>
                                    <SectionHeading>Over time</SectionHeading>
                                    <OverTime points={series} />
                                </>
                            )}
                        </>
                    ) : detail.lines.length > 0 ? (
                        <>
                            <SectionHeading>What was measured</SectionHeading>
                            {detail.lines.map((line) => (
                                <div key={line.id}>
                                    <div className="ahr-rs-vit">
                                        <span><BoundValue resourceType="Observation" id={line.id} path={line.valuePath} label={line.label} /></span>
                                        <b>{line.value}</b>
                                        {line.interpretation && (
                                            <span className={`ahr-rs-flag ${line.reassuring ? "ahr-rs-ok" : "ahr-rs-warn"}`}>
                                                <BoundValue resourceType="Observation" id={line.id} path="interpretation" label={line.interpretation} />
                                            </span>
                                        )}
                                    </div>
                                    {line.range && (
                                        <span className="ahr-rs-range">
                                            <BoundValue resourceType="Observation" id={line.id} path="referenceRange" label={line.range} />
                                        </span>
                                    )}
                                    {line.changedHere && <span className="ahr-rs-range" data-testid="result-changed-here">{line.changedHere}</span>}
                                </div>
                            ))}
                        </>
                    ) : null}

                    {/* THE REPORT SAYS HOW MANY IT HAS. A report naming five while we hold three must
                        not quietly show three - a patient counting rows against the "5 results" they
                        tapped concludes two are missing, and they are right. */}
                    {valuesRefused ? (
                        <p className="ak-notice ak-notice--error mt-4" role="alert">
                            You do not have access to the values in these results.
                        </p>
                    ) : observationsError && !valuesCached && (
                        <p className="ak-notice ak-notice--error mt-4" role="alert">
                            Some of these results could not be loaded. Please try again.
                        </p>
                    )}
                    {detail.withheld && (
                        <p className="ak-notice mt-4" data-testid="result-withheld">{detail.withheld}</p>
                    )}
                    {!observationsError && detail.named > detail.lines.length && (
                        <p className="ahr-rs-said">
                            {detail.lines.length === 0
                                ? "These results have not reached us yet."
                                : `${detail.named - detail.lines.length} more ${
                                      detail.named - detail.lines.length === 1 ? "result has" : "results have"
                                  } not reached us yet.`}{" "}
                            Your practice can tell you where they are.
                        </p>
                    )}
                    {/* A REPORT FILED WITH NOTHING ON IT still opens onto a sentence. A title alone
                        reads as a page that failed to load, and this one loaded: the report carries no
                        values, no conclusion and no lab paperwork. */}
                    {!observationsError && nothingFiled && (
                        <p className="ahr-rs-said">
                            No values were filed with this report. Your practice can tell you more.
                        </p>
                    )}

                    {/* WHO SIGNED IT is the stamp at the foot of what was said, as a visit note's "Written …"
                        is (deck "A result, opened": "Reviewed Aug 15") - not the filled notice block. */}
                    {detail.conclusion && (
                        <>
                            <SectionHeading>
                                <BoundValue resourceType="DiagnosticReport" id={report?.id} path="conclusion" label={whoSaid(detail, practice)} />
                            </SectionHeading>
                            <div className="ak-card ak-card--panel ak-card--edge ahr-rs-note">
                                {detail.conclusion}
                                {signedStamp && <span className="ahr-rs-stamp">{signedStamp}</span>}
                            </div>
                        </>
                    )}
                    {!detail.conclusion && signedStamp && <p className="ahr-rs-stamp">{signedStamp}</p>}
                    {addenda.length > 0 && <ReportAddenda addenda={addenda} />}

                    {/* The laboratory's own report, where the test was sent out. Part of the result
                        rather than a note about it, so it reaches the patient with the rest of it.
                        A corrected report sits beside the first, newest last. */}
                    {detail.reports.length > 0 && (
                        <>
                            <SectionHeading>
                                {detail.reports.length === 1 ? "The lab's report" : "The lab's reports"}
                            </SectionHeading>
                            {detail.reports.map((attachment) => (
                                <StoredAttachmentActions key={attachment.url} attachment={attachment} />
                            ))}
                        </>
                    )}
                    {report && versionsOpen && <EarlierVersions key={report.id} report={report} />}
                  </PrintableRegion>
                </FieldHistoryProvider>
            )}
        </div>
    );
};

export default ResultDetail;
