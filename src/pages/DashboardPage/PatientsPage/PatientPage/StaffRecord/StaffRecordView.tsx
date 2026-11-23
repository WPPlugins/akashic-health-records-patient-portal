import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Search, X } from "lucide-react";
import { ownedRead, usePatientRecordStream } from "../../../../../hooks/usePatientRecordStream";
import { useFhirDiagnosticReports } from "../../../../../hooks/useFhirDiagnosticReports";
import { useFhirObservations } from "../../../../../hooks/useFhirObservations";
import { useAuthServiceContext, usePatientServiceContext } from "../../../../../services";
import { useOptionalStaffPermissionServiceContext } from "../../../../../services/StaffPermissionService";
import { openVisitState } from "../../../ClinicianOverviewPage/openVisitState";
import { EmptyState } from "../../../../../components/ui/empty-state";
import { Skeleton } from "../../../../../components/ui/skeleton";
import { groupEventsByMonth, type RecordEvent } from "../../../../../utils/patientRecordStream";
import {
  activeFilterCount,
  applyRecordFilters,
  deriveFacets,
  eventMatchesSearch,
  quickRanges,
  type FacetKey,
  type RecordFilters,
} from "../../../../../utils/patientRecordFacets";
import { buildResultDetail } from "../../../../../utils/patientResultDetail";
import { resultTrend } from "../../../../../utils/staffResultTrend";
import StaffRecordDetail from "./StaffRecordDetail";
import StaffRecordNow from "./StaffRecordNow";
import ConditionHeader from "../RecordStream/ConditionHeader";
import { dayOf, headlineOf } from "./staffRecordWords";
import { useVisitPracticeNames } from "./useVisitPracticeNames";
import "./StaffRecordView.css";

type Lens = "now" | "history";

export interface StaffRecordSection {
  id: string;
  label: string;
  subSections?: { id: string; label: string }[];
}

interface StaffRecordViewProps {
  /** The chart's lists by group, reached from here now that Record holds them in the chart nav. */
  sections?: StaffRecordSection[];
}

const FACET_ORDER: { key: FacetKey; label: string; anything: string }[] = [
  { key: "when", label: "When", anything: "Any time" },
  { key: "where", label: "Where", anything: "All practices" },
  { key: "who", label: "Who", anything: "All clinicians" },
  { key: "what", label: "What", anything: "Everything" },
  { key: "about", label: "About", anything: "Anything" },
];

const listed = (parts: string[]): string =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;

const todayKeyOf = (): string => {
  const at = new Date();
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
};

/**
 * The staff Record: lens and filters, the patient's events by month, and the opened event.
 *
 * A refusal is not an empty record, and neither is a failed read. The refusal is said only when the
 * reads were actually answered with a 403, never inferred from the patient's links.
 */
export const StaffRecordView = ({ sections = [] }: StaffRecordViewProps) => {
  const { patientState } = usePatientServiceContext();
  // Keyed by patient: nothing chosen, searched or filtered on one record survives onto the next.
  return <PatientRecordView key={patientState?.id ?? "none"} sections={sections} patientId={patientState?.id} birthDate={patientState?.birthDate} />;
};

const PatientRecordView = ({ sections = [], patientId, birthDate }: StaffRecordViewProps & { patientId?: string; birthDate?: string }) => {
  const navigate = useNavigate();
  // A visit opens its workspace only for somebody seeing patients - the workspace is theirs.
  const { userRole, USER_ROLES } = useAuthServiceContext();
  const staffPermission = useOptionalStaffPermissionServiceContext();
  const seesPatients = Boolean(USER_ROLES?.PRACTITIONER)
    && (staffPermission?.activeWorkspace ?? userRole) === USER_ROLES?.PRACTITIONER;
  const { events: recordEvents, showPractice, loading, error, refused, partlyRefused, partlyFailed, refusedParts, measurementCount, incomplete } = usePatientRecordStream();
  const events = useVisitPracticeNames(recordEvents, Boolean(patientId && !loading && !refused));
  // Answered as of a cutoff and not in full: never "nothing in this record", and a list is said to be possibly short.
  const incompleteNote = incomplete && (
    <p role="status" className="ak-notice ak-notice--sm mb-2" data-testid="staff-record-incomplete">
      We could not load all of this record, so some items may be missing.
    </p>
  );
  const reports = useFhirDiagnosticReports({ autoLoad: false });
  const observations = useFhirObservations({ autoLoad: false });
  const diagnosticReportsList = ownedRead(reports, reports.diagnosticReportsList).list;
  const observationsList = ownedRead(observations, observations.observationsList).list;
  const [lens, setLens] = useState<Lens>("history");
  const [filters, setFilters] = useState<RecordFilters>({});
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | undefined>();
  const detailRef = useRef<HTMLElement>(null);
  const todayKey = todayKeyOf();

  // Any list held beside a refused read belongs to an earlier patient, so the refusal wins over it.
  const refusing = refused && !loading;

  const shown = useMemo(
    () => applyRecordFilters(events, filters).filter((event) => eventMatchesSearch(event, query)),
    [events, filters, query],
  );
  const months = useMemo(() => groupEventsByMonth(shown), [shown]);
  const facets = useMemo(() => deriveFacets(events, filters), [events, filters]);
  const setCount = activeFilterCount(filters);
  const narrowed = setCount > 0 || query.trim().length > 0;
  const aboutName = filters.about ? facets.find((facet) => facet.key === "about")?.current : undefined;
  const selected = shown.find((event) => event.id === selectedId) ?? months[0]?.events[0];

  // A single-result report reads as its value in the list, with how it moved since the last one.
  const resultWords = useMemo(() => {
    const words = new Map<string, { label: string; headline: string; sub?: string }>();
    for (const report of diagnosticReportsList) {
      const detail = buildResultDetail(report, observationsList);
      if (detail.lines.length !== 1 || !report.id) continue;
      const line = detail.lines[0];
      const trend = resultTrend(observationsList.find((o) => o.id === line.id), observationsList, birthDate);
      words.set(`DiagnosticReport/${report.id}`, { label: line.label, headline: `${line.label} ${line.value}`, sub: trend?.change });
    }
    return words;
  }, [diagnosticReportsList, observationsList, birthDate]);

  // Each practice keeps one dot colour down the list.
  const practiceTone = useMemo(() => {
    const tones = new Map<string, number>();
    for (const event of events) {
      if (event.organizationId && !tones.has(event.organizationId)) tones.set(event.organizationId, tones.size % 3);
    }
    return tones;
  }, [events]);

  const select = (eventId: string) => {
    setSelectedId(eventId);
    if (window.matchMedia?.("(max-width: 767px)").matches) detailRef.current?.scrollIntoView?.({ block: "start" });
  };
  const open = (path: string) => navigate(path, { relative: "path" });

  useEffect(() => {
    if (lens === "now") setSelectedId(undefined);
  }, [lens]);

  const setFacet = (key: FacetKey, value: string) => {
    if (key === "when") {
      const range = quickRanges(todayKey).find((candidate) => candidate.label === value);
      setFilters({ ...filters, from: range?.from, to: range?.to, quick: range?.from ? range.label : undefined });
      return;
    }
    const next: RecordFilters = { ...filters, [key]: value || undefined };
    if (key === "about") next.aboutLabel = undefined;
    setFilters(next);
  };

  const clearAll = () => {
    setFilters({});
    setQuery("");
  };

  const row = (event: RecordEvent) => {
    const day = dayOf(event.when);
    const words = resultWords.get(event.id);
    const tone = event.organizationId ? practiceTone.get(event.organizationId) : undefined;
    return (
      <button
        key={event.id}
        type="button"
        aria-pressed={event.id === selected?.id}
        onClick={() => select(event.id)}
        className="chart-record-row"
      >
        <span className="chart-record-date" aria-hidden={!day}>
          <b>{day?.day ?? "–"}</b>
          <span>{day?.weekday ?? ""}</span>
        </span>
        <span className="chart-record-body">
          <b>{words?.headline ?? headlineOf(event)}</b>
          {(words?.sub ?? event.detail) && <span className="chart-record-sub">{words?.sub ?? event.detail}</span>}
          {showPractice && event.organizationName && (
            <span className="chart-record-org">
              <i className="chart-record-dot" data-tone={tone ?? 0} />
              {event.organizationName}
            </span>
          )}
        </span>
        <ChevronRight className="ak-chev chart-record-go" aria-hidden="true" />
      </button>
    );
  };

  // A 403 is an answer, not a failure: no retry is offered for what was refused.
  const refusedNote = partlyRefused && (
    <p className="chart-record-partial" data-testid="staff-record-partly-refused">
      This practice can't read this patient's {listed(refusedParts)}.
    </p>
  );
  // Measurements only count results in the list, so ones read beside refused reads, or with no events at all, are named here.
  const measurementsNote = measurementCount > 0 && (
    <p className="chart-record-partial" data-testid="staff-record-measurements-read">
      {measurementCount === 1 ? "1 measurement was read." : `${measurementCount} measurements were read.`}{" "}
      <button type="button" className="chart-record-link" onClick={() => open("../diagnostics/observations")}>
        Open measurements
      </button>
    </p>
  );

  const list = loading ? (
    <div className="space-y-2" aria-busy="true">
      {[0, 1, 2].map((item) => <Skeleton key={item} className="h-[62px] w-full rounded-[11px]" />)}
    </div>
  ) : refusing ? (
    <EmptyState
      className="ak-empty--boxed chart-record-note"
      title="Nothing here can be read"
      description="This practice can see who this patient is but is not allowed to read their clinical record."
      data-testid="staff-record-refusing"
    />
  ) : error && !partlyRefused ? (
    <p role="alert" className="ak-notice ak-notice--error ak-notice--sm" data-testid="staff-record-failed">
      This record could not be loaded just now. Please try again.
    </p>
  ) : shown.length === 0 ? (
    narrowed ? (
      <>
        {/* A row that could not be read could still match: the filter never hides that, and "nothing matches"
            speaks only for what was read. */}
        {incompleteNote}
        {partlyFailed && (
          <p role="alert" className="ak-notice ak-notice--error ak-notice--sm" data-testid="staff-record-failed">
            Some of this record could not be loaded, so this list may be incomplete.
          </p>
        )}
        <EmptyState
          size="compact"
          title={incomplete || partlyFailed ? "Nothing that could be read in this record matches" : "Nothing in this record matches"}
          description="Try another search, or clear the filters."
          action={<button type="button" className="chart-record-link" onClick={clearAll}>Clear all filters</button>}
          data-testid="staff-record-no-match"
        />
      </>
    ) : partlyRefused || partlyFailed || incomplete ? (
      <>
        {refusedNote}
        {measurementsNote}
        {incompleteNote}
        {partlyFailed && (
          <p role="alert" className="ak-notice ak-notice--error ak-notice--sm" data-testid="staff-record-failed">
            Some of this record could not be loaded just now. Please try again.
          </p>
        )}
      </>
    ) : (
      <>
        <EmptyState
          className="ak-empty--boxed chart-record-note"
          title={measurementCount > 0 ? "No visits or results yet" : "Nothing in this record yet"}
          description="Visits, results and prescriptions appear here as they happen, from every practice this patient sees."
          data-testid="staff-record-empty"
        />
        {measurementsNote}
      </>
    )
  ) : (
    <>
      {refusedNote}
      {incompleteNote}
      {partlyFailed && (
        <p role="alert" className="ak-notice ak-notice--error ak-notice--sm mb-2" data-testid="staff-record-failed">
          Some of this record could not be loaded, so this list may be incomplete.
        </p>
      )}
      {months.map((month) => (
        <section key={month.key} aria-label={month.label}>
          <span className="ak-caption chart-record-month">{month.label}</span>
          {month.events.map(row)}
        </section>
      ))}
    </>
  );

  const panel = selected && !refusing && lens === "history" ? (
    <StaffRecordDetail
      event={selected}
      title={resultWords.get(selected.id)?.label}
      tone={selected.organizationId ? practiceTone.get(selected.organizationId) : undefined}
      patientId={patientId}
      onOpen={open}
      onSelect={select}
      onOpenVisit={seesPatients && patientId
        ? (encounterId) => navigate('/dashboard/overview', { state: openVisitState(encounterId, patientId) })
        : undefined}
    />
  ) : !loading && (refusing || events.length === 0) ? (
    <EmptyState
      size="compact"
      className="ak-empty--boxed chart-record-note"
      title="Nothing to open"
      description="There is no event to select, so there is nothing for this panel to show."
      data-testid="staff-record-nothing-to-open"
    />
  ) : (
    <EmptyState
      size="compact"
      className="ak-empty--boxed chart-record-note"
      title="Nothing selected"
      description="Choose an event in History to see it here."
      data-testid="staff-record-nothing-selected"
    />
  );

  return (
    <div className="chart-record">
      <div className="chart-record-grid">
        <div className="chart-record-rail">
          {lens === "history" && (
            // The shared toolbar sizes the field as the deck's compact rail search (30px, 13px text).
            <div className="ak-toolbar">
            <label className="ak-field ak-field-shell chart-record-search w-full">
              <Search className="size-4 flex-none text-faint" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(changed) => setQuery(changed.target.value)}
                placeholder="Search this record"
                aria-label="Search this record"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear the search">
                  <X className="size-[14px]" aria-hidden="true" />
                </button>
              )}
            </label>
            </div>
          )}
          <span className="ak-caption chart-record-label">Lens</span>
          <div className="btn-segmented chart-record-lens" role="group" aria-label="Lens">
            {(["now", "history"] as const).map((value) => (
              <button key={value} type="button" className="btn btn-blue-ghost" aria-pressed={lens === value} onClick={() => setLens(value)}>
                {value === "now" ? "Now" : "History"}
              </button>
            ))}
          </div>
          {lens === "history" && (
            <>
              <span className="ak-caption chart-record-label">Filters</span>
              {FACET_ORDER.map(({ key, label, anything }) => {
                const facet = facets.find((candidate) => candidate.key === key);
                const value = key === "when" ? filters.quick ?? "" : (filters[key as Exclude<FacetKey, "when">] ?? "");
                const options = key === "when"
                  ? quickRanges(todayKey).filter((range) => range.from).map((range) => ({ value: range.label, label: range.label }))
                  : (facet?.options ?? []).map((option) => ({ value: option.value, label: option.label }));
                return (
                  <label key={key} className="chart-record-filter" data-on={value ? "true" : undefined}>
                    <span>{label}</span>
                    <select
                      aria-label={label}
                      value={value}
                      disabled={options.length === 0 && !value}
                      onChange={(changed) => setFacet(key, changed.target.value)}
                    >
                      <option value="">{anything}</option>
                      {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </label>
                );
              })}
              {narrowed && (
                <button type="button" className="chart-record-link" onClick={clearAll}>Clear all filters</button>
              )}
            </>
          )}
        </div>

        <div className="chart-record-list">
          {lens === "now" ? (
            <StaffRecordNow
              onOpen={open}
              onAbout={(conditionId, name) => {
                setFilters({ about: conditionId, aboutLabel: name });
                setLens("history");
              }}
            />
          ) : (
            <>
              {filters.about && aboutName && shown.length > 0 && (
                <ConditionHeader conditionId={filters.about} name={aboutName} events={shown} />
              )}
              {list}
            </>
          )}
        </div>

        <aside className="chart-record-panel" aria-label="The opened event" ref={detailRef}>
          {panel}
        </aside>

        {sections.length > 0 && (
          <nav className="chart-record-browse" aria-label="Record sections">
            <span className="ak-caption chart-record-label">Sections</span>
            {sections.map((group) => (
              <details key={group.id}>
                <summary>{group.label}</summary>
                {(group.subSections ?? []).map((sub) => (
                  <button key={sub.id} type="button" onClick={() => open(`../${group.id}/${sub.id}`)}>
                    {sub.label}
                  </button>
                ))}
              </details>
            ))}
          </nav>
        )}
      </div>
    </div>
  );
};

export default StaffRecordView;
