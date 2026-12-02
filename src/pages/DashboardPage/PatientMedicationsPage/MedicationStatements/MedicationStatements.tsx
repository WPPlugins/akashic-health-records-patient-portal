import { availableRecordEmpty, useChartRecordStanding } from "../../../../hooks/useRecordAccessStanding";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MedicationStatement } from "fhir/r4";
import { FhirMedicationStatementDisplay } from "../../../../components";
import {
  useFhirClinicalLists,
  useFhirMedicationStatementBroadcast,
  useFhirMedicationStatements,
  useFhirMedicationStatementTargetedBroadcast,
} from "../../../../hooks";
import { useAuthServiceContext, useListServiceContext, useMedicationStatementServiceContext, usePatientServiceContext } from "../../../../services";
import { ChevronRight, Edit, FileText, Pill, Plus } from "lucide-react";
import { Button } from "../../../../components/ui/button.tsx";
import { Skeleton } from "../../../../components/ui/skeleton.tsx";
import { Sheet, SheetContent } from "../../../../components/ui/sheet.tsx";
import { toast } from "sonner";
import { describeWriteFailure } from "../../../../utils/fetchFailureMessage";
import { caregiverRecordSubject } from "../../../../utils/caregiverRecordSubject";
import { DismissibleAlert } from "../../../../components/ui/dismissible-alert";
import { useMyProxies } from "../../../../hooks/useMyProxies";
import { describeProxyCannotAddToRecord, mayAddToRecordAsProxy, proxyStanding } from "../../../../utils/proxyFormAuthority";
import { SourcePractice } from '../../../../components/ui/source-practice';
import { medicationNameOf } from '../../../../utils/medicationName';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';
import { RecordNameFilter, matchesRecordName } from '../../../../components/RecordNameFilter/RecordNameFilter';

const MedicationStatements = ({
  isHomePage = false,
}: {
  isHomePage?: boolean;
  elevated?: boolean;
}) => {
  const navigate = useNavigate();
  const { userRole, USER_ROLES, actingAs } = useAuthServiceContext();
  const subject = caregiverRecordSubject(actingAs);
  // Below the forms tier a helper cannot add here or attest to none. The tier is known before the press,
  // so the page says so first, as the task page does.
  const { proxies, listAnswered } = useMyProxies();
  const proxyTier = actingAs
      ? proxyStanding(proxies, actingAs.relatedPersonId, listAnswered)
      : undefined;
  const proxyCannotAdd = !!actingAs && !mayAddToRecordAsProxy(proxyTier);
  const { patientState } = usePatientServiceContext();
  const { confirmNoCurrentMedications } = useListServiceContext();
  const { loading, error, medicationStatementsList, freshness: recordFreshness } =
    useFhirMedicationStatements();
  const { hasConfirmedNoCurrentMedications } = useFhirClinicalLists();
  const { standing: recordStanding } = useChartRecordStanding();
  // THE OPEN DETAIL BELONGS TO WHAT OPENED IT: the service's display scope (the viewer and practice, and a list still
  // current) and the patient on screen. Once either moves on it is not shown, and it is let go for good, so coming back
  // does not revive it. A new opening is a deliberate press.
  const { displayScope } = useMedicationStatementServiceContext();
  const [opening, setOpening] = useState<{ statement: MedicationStatement; scope: number; patientId?: string } | null>(null);
  const selectedMedicationStatement =
    opening && opening.scope === displayScope && opening.patientId === patientState?.id ? opening.statement : null;
  const setSelectedMedicationStatement = (statement: MedicationStatement | null) =>
    setOpening(statement ? { statement, scope: displayScope, patientId: patientState?.id } : null);
  const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
  const [nameQuery, setNameQuery] = useState("");
  // The record's practice context: its own medicines under a named practice; the empty state speaks for the whole record.
  const practiceView = useRecordPracticeView(medicationStatementsList, recordPracticeId);
  useRetireOnPracticeChange(() => { setShowDisplayModal(false); setSelectedMedicationStatement(null); });
  const [confirmingNoMedications, setConfirmingNoMedications] =
    useState<boolean>(false);

  const retired = Boolean(opening) && !selectedMedicationStatement;
  useEffect(() => {
    if (!retired) return;
    setOpening(null);
    setShowDisplayModal(false);
  }, [retired]);

  useFhirMedicationStatementBroadcast();
  useFhirMedicationStatementTargetedBroadcast({
    medicationStatement: selectedMedicationStatement || undefined,
    isOpen: showDisplayModal,
    onUpdate: (updatedMedicationStatement) => {
      // Refills the opening it was admitted for; it never reopens one let go meanwhile.
      setOpening((prev) => (prev ? { ...prev, statement: updatedMedicationStatement } : prev));
    },
    onDelete: () => {
      setShowDisplayModal(false);
      setSelectedMedicationStatement(null);
    },
  });

  const viewMedicationStatement = (
    medicationStatement: MedicationStatement,
  ) => {
    setSelectedMedicationStatement(medicationStatement);
    setShowDisplayModal(true);
  };

  const editMedicationStatement = (
    event: React.MouseEvent,
    medicationStatement: MedicationStatement,
  ) => {
    event.stopPropagation();
    const destination = isHomePage
      ? `../patient/medications/medication-statements/${medicationStatement.id}`
      : (medicationStatement.id as string);
    navigate(destination, { relative: "path" });
  };

  const addMedicationStatement = () => {
    const destination = isHomePage
      ? `../patient/medications/medication-statements/new`
      : "new";
    navigate(destination, { relative: "path" });
  };

  const confirmNoMedications = async () => {
    if (!patientState) {
      toast.error("We could not find the patient yet. Try again.");
      return;
    }

    setConfirmingNoMedications(true);

    try {
      await confirmNoCurrentMedications(patientState);
      toast.success(subject
        ? `Saved that ${subject} is not currently taking any medicines.`
        : "Recorded that you are not currently taking medications.");
    } catch (error) {
      console.error("Failed to record no current medications:", error);
      // THE TWIN OF THE ALLERGIES CONTROL, and it fails the same way for the same reason.
      // "Not currently taking medications" is an assertion somebody prescribes against, so a
      // refusal that invites another press leaves the record saying nothing while the screen
      // says it tried. `describeWriteFailure` drops the retry on a 401/403 and replaces the
      // gateway's own raw sentence.
      toast.error(describeWriteFailure(error, "We could not save that there are no current medicines"));
    } finally {
      setConfirmingNoMedications(false);
    }
  };

  const isAuthorizedToEdit = () => {
    return (
      !proxyCannotAdd &&
      userRole &&
      [
        USER_ROLES.PATIENT,
        USER_ROLES.RELATED_PERSON,
        USER_ROLES.PRACTITIONER,
      ].includes(userRole as string)
    );
  };

  // Whose screen this is. Unlike prescriptions, a patient CAN add here - so the empty state's
  // controls were already honest and only the naming needed the audience split.
  const isPatientOrProxy = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
  const listed = isPatientOrProxy && nameQuery.trim()
    ? practiceView.shown.filter(statement => matchesRecordName(nameQuery, medicationNameOf(statement)))
    : practiceView.shown;

  const renderContent = () => {
    return (
      <div className="p-2 space-y-3">
        {proxyCannotAdd && (
          <DismissibleAlert status="info">
            <span data-testid="proxy-cannot-add">
              {describeProxyCannotAddToRecord(actingAs?.subjectName)}
            </span>
          </DismissibleAlert>
        )}
        <div className="flex justify-between items-center">
          <div className="mb-2 lg:mb-0 sm:mb-0">
            {/* The nav row that opens this says "Medicines you told us about"; the page said
                "Medication Statements" - a resource type, and a different name than the row the
                patient tapped. The subtitle was written about patients rather than to them
                ("reported by patients, clinicians, or related persons").
                A clinician sees the name of their own Record row, "Medicines taken". */}
            <h2 className="ak-section-title">
              {subject ? `Medicines ${subject} takes` : isPatientOrProxy ? "Medicines you told us about" : "Medicines taken"}
            </h2>
            <p className="text-sm">
              {subject ? "Includes medicines bought without a prescription." : isPatientOrProxy
                ? "Medicines you have told your practices you take, including anything bought without a prescription."
                : "Medicines the patient takes, as reported by the patient, clinicians, family or caregivers"}
            </p>
          </div>

          <div className="flex justify-end text-end">
            {isAuthorizedToEdit() && (
              <Button onClick={addMedicationStatement}>
                <Plus />
                {subject ? `Add a medicine for ${subject}` : "Add"}
              </Button>
            )}
          </div>
        </div>

        {error ? (
          <div className="flex flex-col items-center font-normal justify-center p-8 text-center space-y-5 pt-[100px]">
            <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />{" "}
            <div>
              <h3 className="ak-section-title mb-3">
                We could not load medicines.
              </h3>
              <p className="text-muted-foreground">Try again later.</p>
            </div>
            <Button
              className="cursor-pointer bg-primary rounded p-2 text-white hover:bg-primary/80 px-4"
              onClick={() => window.location.reload()}
            >
              Retry
            </Button>
          </div>
        ) : !loading && medicationStatementsList.length === 0 ? (
          <div className="p-4 items-center justify-center text-center space-y-4 m-auto pt-[100px]">
            <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />
            <p className="text-lg font-bold">
              {hasConfirmedNoCurrentMedications
                ? "No current medications reported"
                : availableRecordEmpty("No medications added yet", recordStanding, recordFreshness)}
            </p>
            <p>
              {hasConfirmedNoCurrentMedications
                ? subject ? `The record says ${subject} takes no medicines right now.` : "You indicated that you are not currently taking any medications."
                : isAuthorizedToEdit()
                  ? subject ? `Add medicines ${subject} takes, or record that they take none.` : "Add medications you take, or record that you take none."
                  : "Medications will appear here once they are added."}
            </p>
            {isAuthorizedToEdit() && (
              <div className="flex flex-col sm:flex-row gap-2 justify-center">
                <Button onClick={addMedicationStatement}>
                  <Plus />
                  {subject ? `Add a medicine for ${subject}` : "Add Medication"}
                </Button>
                {!hasConfirmedNoCurrentMedications && (
                  <Button
                    variant="outline"
                    onClick={confirmNoMedications}
                    disabled={confirmingNoMedications}
                  >
                    {confirmingNoMedications ? "Saving..." : "No Medications"}
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : loading ? (
          <div className="space-y-2 mt-3">
            {[...Array(7)].map((_, index) => (
              <div
                key={index}
                className="flex justify-between gap-3 items-center rounded p-1 animate-pulse"
              >
                <div className="space-y-2 w-3/4 items-center">
                  <div className="flex items-center gap-4">
                    <Skeleton className="h-5 w-full rounded"></Skeleton>
                    <Skeleton className="h-5 w-full rounded"></Skeleton>
                  </div>
                  <Skeleton className="h-4 w-full rounded"></Skeleton>
                </div>
                <Skeleton className="h-12 w-12 rounded-full"></Skeleton>
              </div>
            ))}
          </div>
        ) : (
          medicationStatementsList.length !== 0 && (
            <div className="ak-card-list mt-3">
              <RecordPracticeNote view={practiceView} />
              {isPatientOrProxy && practiceView.shown.length > 0 && (
                <RecordNameFilter label="Filter medicines by name" value={nameQuery} onChange={setNameQuery} />
              )}
              {nameQuery.trim() && listed.length === 0 && practiceView.shown.length > 0 && (
                <p className="text-sm text-secondary" role="status">No medicines match that name.</p>
              )}
              {listed.map(
                (medicationStatement: MedicationStatement) => {
                  return (
                    <div
                      className="ahr-list-card flex gap-2 justify-between items-center cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                      key={medicationStatement.id}
                      role="button"
                      tabIndex={0}
                      onClick={() =>
                        viewMedicationStatement(medicationStatement)
                      }
                      onKeyDown={(event: React.KeyboardEvent) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        viewMedicationStatement(medicationStatement);
                      }}
                    >
                      <div className="flex w-full justify-between gap-3 group items-center">
                        <div className="flex gap-2 items-center">
                          <Pill
                            size={40}
                            className="bg-green-soft text-sage-ink p-2 rounded"
                          />

                          <div className="space-y-1">
                            <p className="font-bold flex flex-wrap gap-x-4 gap-y-1 items-center text-lg">
                              <span className="min-w-0 break-words">
                                {medicationNameOf(medicationStatement) ?? "No name provided"}
                              </span>
                              <span className="chip capitalize">
                                {medicationStatement.status
                                  ? medicationStatement.status
                                  : "Status unknown"}
                              </span>
                            </p>
                            <p className="text-sm text-secondary">
                              {[
                                medicationStatement.category?.text,
                                medicationStatement.dosage?.[0]?.text?.trim()
                                  || medicationStatement.dosage?.[0]?.patientInstruction?.trim(),
                              ].filter(Boolean).join(" · ")}
                            </p>{" "}
                            <p className="text-sm text-secondary"><SourcePractice resource={medicationStatement} /></p>
                          </div>
                        </div>
                        <div className="text-secondary group-hover:text-foreground transition-colors flex gap-2">
                          <ChevronRight size={30} strokeWidth={1} />
                        </div>
                      </div>
                      {isAuthorizedToEdit() && (
                        <div>
                          <Button
                            onClick={(event: React.MouseEvent) =>
                              editMedicationStatement(
                                event,
                                medicationStatement,
                              )
                            }
                            variant="outline"
                          >
                            <Edit /> Edit
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                },
              )}
            </div>
          )
        )}

        {selectedMedicationStatement && (
          <Sheet
            open={!!selectedMedicationStatement}
            onOpenChange={(open) => {
              if (!open) setSelectedMedicationStatement(null);
            }}
          >
            <SheetContent className="sm:max-w-[700px] sm:min-w-[700px] w-4/4">
              <FhirMedicationStatementDisplay
                medicationStatement={selectedMedicationStatement}
                viewerIsPatient={userRole === USER_ROLES.PATIENT && !actingAs}
                isOpen={showDisplayModal}
                onClose={() => {
                  setShowDisplayModal(false);
                  setSelectedMedicationStatement(null);
                }}
              />
            </SheetContent>
          </Sheet>
        )}
      </div>
    );
  };

  return <>{renderContent()}</>;
};

export default MedicationStatements;
