import { useNavigate } from "react-router-dom";
import { ChevronRight, Pill, Plus } from "lucide-react";
import { useFhirMedicationRequests, useFhirMedicationStatements } from "../../../../hooks";
import { EmptyState } from "../../../../components/ui/empty-state";
import { OrgBadge } from "../../../../components/ui/org-badge";
import { Skeleton } from "../../../../components/ui/skeleton";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import { usePracticeToday } from "../../../../hooks/usePracticeToday";
import { buildMedicationLists, fillByLine, takingNowSummary, type MedicationRow } from "./medicationRows";
import "./MedicationsOverview.css";

/**
 * What you take, who put you on it, and what you have stopped.
 *
 * ONE LIST, TWO SOURCES. A MedicationRequest is a clinician's prescription and a MedicationStatement
 * is something the patient told us; the approved deck puts both on one list because "what you are
 * actually taking is the answer a doctor needs". Every row still says which it is.
 *
 * MedicationAdministration is not here. A dose given in the room belongs to the visit that gave it,
 * and the page says that in words rather than leaving the reader to wonder where it went.
 */
/** The fill deadline, said only once the prescribing practice's calendar is known. */
const FillByLine = ({ row }: { row: MedicationRow }) => {
  const practice = usePracticeToday(row.validUntil ? row.organizationId : undefined);
  if (practice.state !== "ready") return null;
  const line = fillByLine(row, practice.today, practice.zone);
  return line ? <span className="ak-meds__fill-by">{line}</span> : null;
};

const MedicationsOverview = () => {
  const navigate = useNavigate();
  const requests = useFhirMedicationRequests();
  const statements = useFhirMedicationStatements();

  // A read that has not answered is still loading, never an empty list.
  const loading = requests.loading || statements.loading || !requests.answered || !statements.answered;
  const failure = requests.error || statements.error;
  // A 403 cannot be retried into a list, so it is named rather than offered again.
  const refused = Boolean((requests.error && requests.refused) || (statements.error && statements.refused));
  const lists = buildMedicationLists(
    requests.medicationRequestsList,
    statements.medicationStatementsList,
  );

  const openRow = (row: MedicationRow) => {
    const [kind, id] = row.id.split(/-(.*)/);
    navigate(kind === "request" ? `medication-requests/${id}` : `medication-statements/${id}`);
  };

  const rowButton = (row: MedicationRow) => (
    <button
      key={row.id}
      type="button"
      className={`ak-card ak-card--edge ak-meds__row${row.own ? " ak-meds__row--own" : ""}`}
      onClick={() => openRow(row)}
    >
      <span className="ak-meds__text">
        <span className="ak-card__title ak-card__title--lead ak-meds__name">{row.name}</span>
        {row.schedule && <span className="ak-meds__schedule">{row.schedule}</span>}
        {/* The practice travels with whoever is named (Spencer, 2026-08-29), so a medicine the
            patient added names none - there is no clinician on it to travel with. */}
        {row.organization && !row.own && (
          <span className="ak-org-line ak-meds__org">
            <OrgBadge name={row.organization} />
            <span className="ak-org-line__name">{row.organization}</span>
          </span>
        )}
        <span className="ak-card__description ak-meds__by">{row.provenance}</span>
        <FillByLine row={row} />
      </span>
      <ChevronRight className="ak-meds__chevron size-4" aria-hidden />
    </button>
  );

  const addButton = (
    <button type="button" className="ak-link ak-meds__add" onClick={() => navigate("medication-statements/new")}>
      <span className="ak-meds__plus" aria-hidden>
        <Plus />
      </span>
      Add a medicine you take
    </button>
  );

  if (failure) {
    return (
      <EmptyState
        icon={Pill}
        title={refused ? "Medicines are not available to you" : "We could not load your medicines"}
        description={refused ? failure : relayServerFailure(failure, "Please try again in a moment.")}
      />
    );
  }

  return (
    <div className="ak-meds">
      <div className="ak-meds__col">
        <div className="ak-section-head ak-meds__h3">
          <h2 className="ak-section-title">Taking now</h2>
          <span className="ak-section-head__count">{takingNowSummary(lists)}</span>
        </div>
        <div>
          {/* The fetch polls, so `loading` outlives the first result. Only the list waits - the
              headings and the right-hand column are the same whether anything has arrived. */}
          {lists.takingNow.length > 0 ? (
            lists.takingNow.map(rowButton)
          ) : loading ? (
            <div className="ak-card ak-meds__empty">
              <Skeleton className="h-5 w-56" />
              <Skeleton className="mt-2 h-4 w-40" />
            </div>
          ) : (
            <EmptyState
              size="compact"
              className="ak-card ak-meds__empty"
              title="Nothing on your list yet"
              description="Add anything you take, including what you bought yourself."
            />
          )}
          {addButton}
        </div>

        {lists.stopped.length > 0 && (
          <>
            <h2 className="ak-section-title ak-meds__h3">Stopped</h2>
            <div className="ak-meds__past">{lists.stopped.map(rowButton)}</div>
          </>
        )}
      </div>

      <div className="ak-meds__col">
        <h2 className="ak-section-title ak-meds__h3">What is not on this page</h2>
        <div className="ak-meds__aside">
          <div>
            <b>Medicines given to you at a visit</b>
            <span>An injection, a drip, a dose in the room</span>
            <button type="button" className="ak-link ak-meds__link" onClick={() => navigate("/dashboard/patient")}>
              Inside the visit that gave it · My Visits &amp; Results
            </button>
          </div>
          <div>
            <b>Vaccinations</b>
            <span>Including what is due</span>
            <button type="button" className="ak-link ak-meds__link" onClick={() => navigate("/dashboard/patient?lens=now")}>
              On the Now lens of your record
            </button>
          </div>
        </div>

        <h2 className="ak-section-title ak-meds__h3">If you stop taking a medication</h2>
        <div className="ak-meds__aside">
          <span>Update the medication record so your healthcare providers are aware.</span>
        </div>
      </div>
    </div>
  );
};

export default MedicationsOverview;
