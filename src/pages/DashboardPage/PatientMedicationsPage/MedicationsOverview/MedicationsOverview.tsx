import { useEffect, useMemo, useState } from "react";
import { RecordNameFilter, matchesRecordName } from "../../../../components/RecordNameFilter/RecordNameFilter";
import { medicationNameOf } from "../../../../utils/medicationName";
import { useNavigate } from "react-router-dom";
import type { MedicationRequest, MedicationStatement } from "fhir/r4";
import { Pill, Plus } from "lucide-react";
import { useFhirMedicationRequests, useFhirMedicationStatements } from "../../../../hooks";
import { EmptyState } from "../../../../components/ui/empty-state";
import { SourcePractice } from "../../../../components/ui/source-practice";
import { MedicationCard } from "../../../../components/MedicationCard/MedicationCard";
import { FhirMedicationRequestDisplay } from "../../../../components/FhirMedicationRequestDisplay/FhirMedicationRequestDisplay";
import { FhirMedicationStatementDisplay } from "../../../../components/FhirMedicationStatementDisplay/FhirMedicationStatementDisplay";
import { Sheet, SheetContent } from "../../../../components/ui/sheet";
import { Button } from "../../../../components/ui/button";
import { Skeleton } from "../../../../components/ui/skeleton";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import { usePracticeToday } from "../../../../hooks/usePracticeToday";
import { useAuthServiceContext } from "../../../../services/AuthService";
import { usePatientMayMessagePractice } from "../../../../services/CommunicationService";
import { useMyProxies } from "../../../../hooks/useMyProxies";
import { describeProxyCannotAddToRecord, mayAddToRecordAsProxy, proxyStanding } from "../../../../utils/proxyFormAuthority";
import { buildMedicationLists, currentSummary, fillByLine, groupByMedicine, type MedicationRow } from "./medicationRows";
import { caregiverRecordSubject } from "../../../../utils/caregiverRecordSubject";
import { RecordPracticeNote, recordPracticeId, useRecordPractice, useRecordPracticeView, useRetireOnPracticeChange } from "../../../../contexts/RecordPracticeContext";
import { isFromAnotherHealthSystem } from "../../../../utils/personalRecordSource";
import "./MedicationsOverview.css";

type MedicationRecord = MedicationRequest | MedicationStatement;
const isRequest = (record: MedicationRecord): record is MedicationRequest => record.resourceType === "MedicationRequest";
const isStatement = (record: MedicationRecord): record is MedicationStatement => record.resourceType === "MedicationStatement";

// A dose given in the room is not listed here: it belongs to the visit that gave it, and the page says so.
/** The fill deadline, said only once the prescribing practice's calendar is known. */
const FillByLine = ({ row }: { row: MedicationRow }) => {
  const practice = usePracticeToday(row.validUntil ? row.organizationId : undefined);
  if (practice.state !== "ready") return null;
  const line = fillByLine(row, practice.today, practice.zone);
  return line ? <span className="ak-meds__fill-by">{line}</span> : null;
};

const MedicationsOverview = () => {
  const navigate = useNavigate();
  const { actingAs } = useAuthServiceContext();
  const subject = caregiverRecordSubject(actingAs);
  const canMessagePractice = usePatientMayMessagePractice();
  const { proxies, listAnswered } = useMyProxies({ enabled: Boolean(actingAs) });
  const tier = actingAs ? proxyStanding(proxies, actingAs.relatedPersonId, listAnswered) : undefined;
  const canAddMedicine = !actingAs || (listAnswered && tier !== undefined && mayAddToRecordAsProxy(tier));
  const addMedicineDescription = canAddMedicine
    ? subject ? `Include any medicines ${subject} takes without a prescription.` : "Add anything you take, including what you bought yourself."
    : listAnswered && tier !== undefined && tier !== "none" ? describeProxyCannotAddToRecord(subject) : undefined;
  const requests = useFhirMedicationRequests();
  const statements = useFhirMedicationStatements();
  const { scope, practice } = useRecordPractice();
  const scopeKey = `${scope}|${practice?.id ?? ""}`;
  const [opening, setOpening] = useState<{ row: MedicationRow; scope: string } | null>(null);
  // Current is what the record says now; History is every other record, one row per medicine.
  const [tab, setTab] = useState<"current" | "history">("current");
  const [nameQuery, setNameQuery] = useState("");

  // A read that has not answered is still loading, never an empty list.
  const loading = requests.loading || statements.loading || !requests.answered || !statements.answered;
  const failure = requests.error || statements.error;
  // Read only in part: what is shown is real, and nothing here says what is missing is absent.
  const incomplete = Boolean(requests.incomplete || statements.incomplete);
  // A 403 cannot be retried into a list, so it is named rather than offered again.
  const refused = Boolean((requests.error && requests.refused) || (statements.error && statements.refused));
  // The record's practice context: its own medicines under a named practice; the empty state speaks for the whole record.
  // Read from the records themselves, since a statement's row does not carry the practice it was written at.
  const records = useMemo<MedicationRecord[]>(
    () => [...requests.medicationRequestsList, ...statements.medicationStatementsList],
    [requests.medicationRequestsList, statements.medicationStatementsList],
  );
  const practiceView = useRecordPracticeView(records, recordPracticeId);
  useRetireOnPracticeChange(() => setOpening(null));
  const wholeRecord = buildMedicationLists(
    requests.medicationRequestsList,
    statements.medicationStatementsList,
    undefined,
    subject,
  );
  const lists = buildMedicationLists(
    practiceView.shown.filter(isRequest),
    practiceView.shown.filter(isStatement),
    undefined,
    subject,
  );
  const allRows = [...lists.current, ...lists.elsewhere, ...lists.other, ...lists.past];
  const searching = Boolean(nameQuery.trim());
  const matches = searching ? allRows.filter(row => matchesRecordName(nameQuery, medicationNameOf(row.record))) : [];
  const selected = opening?.scope === scopeKey && !failure && requests.answered && statements.answered
    ? allRows.find(row => opening.row.record.id
      ? row.record.resourceType === opening.row.record.resourceType && row.record.id === opening.row.record.id
      : row.record === opening.row.record)
    : undefined;
  useEffect(() => { if (opening && !selected) setOpening(null); }, [opening, selected]);

  const rowButton = (row: MedicationRow) => (
    <MedicationCard key={row.id} record={row.record} subject={subject} onOpen={() => setOpening({ row, scope: scopeKey })} />
  );
  const rows = (items: MedicationRow[], sourceNamed = false) => {
    const native = items.filter(row => !isFromAnotherHealthSystem(row.record));
    const imported = items.filter(row => isFromAnotherHealthSystem(row.record));
    return <div className="space-y-2">
      {native.map(rowButton)}
      {imported.length > 0 && <section className="space-y-2">
        {!sourceNamed && <h3 className="text-sm font-medium">From another health system</h3>}
        <p className="text-sm text-secondary">These records came from another health system. They are not new orders.</p>
        {imported.map(rowButton)}
      </section>}
    </div>;
  };
  const details = selected && <>
    {(selected.record.resourceType === "MedicationStatement" || !isFromAnotherHealthSystem(selected.record)) && (
      <SourcePractice resource={selected.record} full />
    )}
    {selected.record.resourceType === "MedicationStatement" && <p className="text-sm text-secondary">{selected.provenance}</p>}
    <FillByLine row={selected} />
  </>;
  const history = groupByMedicine([...lists.other, ...lists.past]);
  // Nothing current is not nothing recorded: other and past records may still be on the list below.
  const anyRecorded = wholeRecord.current.length + wholeRecord.elsewhere.length + wholeRecord.other.length + wholeRecord.past.length > 0;

  const addButton = canAddMedicine && (
    <button type="button" className="ak-link ak-meds__add" onClick={() => navigate("medication-statements/new")}>
      <span className="ak-meds__plus" aria-hidden>
        <Plus />
      </span>
      {subject ? `Add a medicine ${subject} takes` : "Add a medicine you take"}
    </button>
  );

  if (failure) {
    return (
      <EmptyState
        icon={Pill}
        title={refused ? "Medicines are not available to you" : subject ? `We could not load medicines for ${subject}` : "We could not load your medicines"}
        description={refused ? failure : relayServerFailure(failure, "Please try again in a moment.")}
      />
    );
  }

  return (
    <div className="ak-meds">
      <div className="ak-meds__col">
        {!loading && allRows.length > 0 && (
          <RecordNameFilter label="Filter medicines by name" value={nameQuery} onChange={setNameQuery} />
        )}
        {!searching && (
        <div role="tablist" aria-label="Which medicines to show" className="ak-tabs ak-tabs--segmented ak-meds__tabs">
          {(["current", "history"] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={tab === value}
              data-state={tab === value ? "active" : "inactive"}
              onClick={() => setTab(value)}
              className="ak-tab"
            >
              {value === "current"
                ? `Current${loading ? "" : ` · ${lists.current.length + lists.elsewhere.length}`}`
                : `History${loading ? "" : ` · ${history.length}`}`}
            </button>
          ))}
        </div>
        )}
        {incomplete && !loading && (
          <p className="ak-notice ak-notice--sm" role="status">We could not load all of your medicine records, so some may be missing. Reload to check again.</p>
        )}
        {searching && (matches.length ? rows(matches) : !loading && !incomplete && (
          <p className="text-sm text-secondary" role="status">No medicines match that name.</p>
        ))}
        {!searching && tab === "current" && <>
        <div className="ak-section-head ak-meds__h3">
          <h2 className="ak-section-title">Current</h2>
          {/* A count or "None" is said only once both reads answered in full. */}
          {!loading && !incomplete && <span className="ak-section-head__count">{currentSummary(lists, subject)}</span>}
        </div>
        <div>
          <RecordPracticeNote view={practiceView} />
          {/* The fetch polls, so `loading` outlives the first result. Only the list waits - the
              headings and the right-hand column are the same whether anything has arrived. */}
          {lists.current.length > 0 ? (
            rows(lists.current)
          ) : loading ? (
            <div className="ak-card ak-meds__empty">
              <Skeleton className="h-5 w-56" />
              <Skeleton className="mt-2 h-4 w-40" />
            </div>
          ) : !incomplete && wholeRecord.current.length === 0 && wholeRecord.elsewhere.length === 0 && (
            <EmptyState
              size="compact"
              className="ak-card ak-meds__empty"
              title={anyRecorded ? "No current prescriptions or medicines recorded" : subject ? `No medicines listed for ${subject} yet` : "Nothing on your list yet"}
              description={anyRecorded
                ? (subject ? `${subject}'s other medicine records are under History.` : "Your other medicine records are under History.")
                : addMedicineDescription}
            />
          )}
          {addButton}
        </div>

        {lists.elsewhere.length > 0 && (
          <>
            <div className="ak-section-head ak-meds__h3">
              <h2 className="ak-section-title">Still active at another health system</h2>
              <span className="ak-section-head__count">{lists.elsewhere.length}</span>
            </div>
            {rows(lists.elsewhere, true)}
          </>
        )}

        </>}

        {!searching && tab === "history" && (
          history.length === 0 ? (
            loading || incomplete ? null : <EmptyState size="compact" className="ak-card ak-meds__empty" title="No past medicine records" />
          ) : (
            <div className="space-y-2">
              {history.map((group) => (
                <details key={group.key} className="ak-card ak-meds__group">
                  <summary className="ak-meds__group-sum">
                    <span className="ak-meds__group-name">{group.name}</span>
                    <span className="ak-section-head__count">{group.rows.length === 1 ? "1 record" : `${group.rows.length} records`}</span>
                  </summary>
                  {rows(group.rows)}
                </details>
              ))}
            </div>
          )
        )}
      </div>

      <div className="ak-meds__col">
        <h2 className="ak-section-title ak-meds__h3">What is not on this page</h2>
        <div className="ak-meds__aside">
          <div>
            <b>{subject ? `Medicines given to ${subject} at a visit` : "Medicines given to you at a visit"}</b>
            <span>An injection, a drip, a dose in the room</span>
            <button type="button" className="ak-link ak-meds__link" onClick={() => navigate("/dashboard/patient")}>
              Inside the visit that gave it · My Visits &amp; Results
            </button>
          </div>
          <div>
            <b>Vaccinations</b>
            <span>Including what is due</span>
            <button type="button" className="ak-link ak-meds__link" onClick={() => navigate("/dashboard/patient/medications/immunizations")}>
              On the Vaccines page
            </button>
          </div>
        </div>

        <h2 className="ak-section-title ak-meds__h3">{subject ? `If ${subject} stops taking a medicine` : "If you stop taking a medication"}</h2>
        <div className="ak-meds__aside">
          <div>
            <span>{subject ? "Tell their practice, so the record and prescriptions stay right." : "Tell the clinician who prescribed it so they can update your record."}</span>
            {canMessagePractice && (
              <button type="button" className="ak-link ak-meds__link" onClick={() => navigate("/dashboard/messages?desk=1")}>
                {subject ? "Message the practice" : "Open Messages"}
              </button>
            )}
          </div>
        </div>
      </div>
      {selected && <Sheet open onOpenChange={open => { if (!open) setOpening(null); }}>
        <SheetContent className="sm:max-w-[700px] w-full">
          {selected.path && <Button variant="outline" onClick={() => navigate(selected.path as string)}>Open full record</Button>}
          {isRequest(selected.record)
            ? <FhirMedicationRequestDisplay medicationRequest={selected.record} details={details} isOpen onClose={() => setOpening(null)} />
            : <FhirMedicationStatementDisplay medicationStatement={selected.record} details={details} viewerIsPatient={!subject} isOpen onClose={() => setOpening(null)} />}
        </SheetContent>
      </Sheet>}
    </div>
  );
};

export default MedicationsOverview;
