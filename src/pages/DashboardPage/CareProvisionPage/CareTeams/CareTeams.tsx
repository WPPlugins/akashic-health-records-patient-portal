import { PATIENT_PAGE_LABELS } from "../../patientPageLabels";
import { patientAccountLabel } from "../../../../utils/patientAccountLabel";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CareTeam } from "fhir/r4";
import { FhirCareTeamDisplay } from "../../../../components";
import {
  useFhirCareTeamBroadcast,
  useFhirCareTeams,
  useFhirCareTeamTargetedBroadcast,
} from "../../../../hooks";
import { useAuthServiceContext, usePatientServiceContext } from "../../../../services";
import { useViewerIsPatient } from "../../../../hooks";
import { useCareTeamReadScope } from "../../../../hooks/useCareTeamReadScope";
import { Calendar, ChevronRight, Edit, FileText, Plus } from "lucide-react";
import { formatDateForDisplay } from "../../../../lib/utils.ts";
import { Sheet, SheetContent } from "../../../../components/ui/sheet.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { Skeleton } from "../../../../components/ui/skeleton.tsx";
import { isOutsideProvidersTeam } from "../../../../utils/outsideProviders.ts";
import { holdsClinicianSeat } from "../../../../utils/clinicianEnabled";
import { CLINICIAN_SEAT_REQUIRED_REASON } from "../../../../utils/recordEditability";

const CareTeams = () => {
  const navigate = useNavigate();
  const { userRole, USER_ROLES, practitionerRoles, actingAs } = useAuthServiceContext();
  const viewerIsPatient = useViewerIsPatient();
  const { loading: teamsLoading, error, answered, careTeamsList } = useFhirCareTeams();
  // A read that has not answered is still loading, never an empty list.
  const loading = teamsLoading || !answered;
  const visibleCareTeams = careTeamsList.filter(
    (careTeam: CareTeam) => !isOutsideProvidersTeam(careTeam),
  );
  // An open team belongs to the viewer, practice and patient it was opened for, and to that one opening: a
  // change of any retires it at once, and returning to the same practice or patient does not bring it back.
  const { patientState } = usePatientServiceContext();
  const scope = useCareTeamReadScope(patientState?.id);
  const openings = useRef(0);
  const [opened, setOpened] = useState<{ id: number; scope: string; team: CareTeam } | null>(null);
  const [openedScope, setOpenedScope] = useState(scope);
  if (openedScope !== scope) {
    setOpenedScope(scope);
    setOpened(null);
  }
  const current = opened && opened.scope === scope ? opened : null;
  const selectedCareTeam = current?.team ?? null;
  const showDisplayModal = current !== null;
  const openingId = current?.id;
  const setShowDisplayModal = (open: boolean) => {
    if (!open) setOpened(null);
  };

  useFhirCareTeamBroadcast();
  useFhirCareTeamTargetedBroadcast({
    careTeam: selectedCareTeam || undefined,
    isOpen: showDisplayModal,
    onUpdate: (updatedCareTeam) => {
      setOpened((prev) => (prev && prev.id === openingId ? { ...prev, team: updatedCareTeam } : prev));
    },
    onDelete: () => {
      setOpened((prev) => (prev && prev.id === openingId ? null : prev));
    },
  });

  const viewCareTeam = (careTeam: CareTeam) => {
    setOpened({ id: ++openings.current, scope, team: careTeam });
  };

  const editCareTeam = (event: React.MouseEvent, careTeam: CareTeam) => {
    event.stopPropagation();
    navigate(careTeam.id as string, { relative: "path" });
  };

  const addCareTeam = () => {
    navigate("new", { relative: "path" });
  };

  // The token carries CareTeam write for staff only on a seated practitioner, so an unseated one is refused at save.
  const practitionerNeedsSeat =
    userRole === USER_ROLES.PRACTITIONER && !holdsClinicianSeat(practitionerRoles);
  const isAuthorizedToEdit = () => {
    return userRole === USER_ROLES.PRACTITIONER && !practitionerNeedsSeat;
  };

  /**
 * WHO IS READING THIS SCREEN, because it is reachable by BOTH and the copy assumed one of them.
 *
 * Found in the practitioner walk, 2026-08-22: a clinician opening a patient's chart at
 * Care Provision Care Teams was told *"You don't have Care team yet. Your care team will add them
 * here when they are created."* **Patient copy on a staff surface** - it addresses the clinician as
 * the patient, and then tells them to wait for themselves.
 *
 * The component ALREADY knew: `isAuthorizedToEdit` reads the same role a line above, to decide
 * whether to show **Add**. The reader was identified and the sentences did not use it.
 *
 * A patient never has `USER_ROLES.PRACTITIONER`, so this defaults to the patient voice - the
 * original behaviour for the original reader.
 */
  /*
   * Was `userRole === PRACTITIONER`, which is the wrong half to enumerate. A receptionist, an admin or a
   * platform manager reading this chart is just as much "not the patient", and every one of them got the
   * patient voice - told to wait for a care team they are part of. Listing the staff roles means each new
   * staff role silently defaults to the wrong sentence, which is how this spread to the sibling screens.
   *
   * The patient side is a closed pair, so asking that question instead cannot rot as roles are added.
   */
  const staffIsViewing = !viewerIsPatient;

  const getParticipantCount = (careTeam: CareTeam): number => {
    return careTeam.participant?.length || 0;
  };

  return (
    <div>
      <div className="flex justify-between items-center">
        <div className="mb-2 lg:mb-0 sm:mb-0">
          <h2 className="font-bold text-xl">{viewerIsPatient ? patientAccountLabel(PATIENT_PAGE_LABELS["care-teams"], actingAs) : "Care Team"}</h2>
          <p className="text-sm">
            {/* 🔻 The patient line also said "your care team shared by your care team" — the same noun
                twice, which was already wrong before anyone asked who was reading it. */}
            {staffIsViewing
              ? "The practitioners and organizations caring for this patient."
              : "The practitioners and organizations caring for you."}
          </p>
        </div>

        <div className="flex justify-end text-end">
          {isAuthorizedToEdit() && (
            <Button onClick={addCareTeam}>
              <Plus />
              Add
            </Button>
          )}
          {practitionerNeedsSeat && (
            <p className="text-sm text-muted-foreground max-w-xs">{CLINICIAN_SEAT_REQUIRED_REASON}</p>
          )}
        </div>
      </div>
      
      {error ? (
        <div className="flex flex-col items-center font-normal justify-center p-8 text-center space-y-5 pt-[100px]">
          <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />{" "}
          <div>
            <h3 className="text-lg font-semibold mb-3">
              Could not load the clinical care team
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
      ) : !loading && visibleCareTeams.length === 0 ? (
        <div className="p-4 items-center justify-center text-center space-y-4 m-auto pt-[100px]">
          <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />
          <p className="text-lg font-bold">
            {staffIsViewing ? "No clinical care team recorded" : "No clinical care team yet"}
          </p>
          <p>
            {/* ⛔ The staff line must not tell a clinician to wait for somebody else — THEY are the care
                team, and the Add button is right there. */}
            {staffIsViewing
              ? "No care team is recorded for this patient. Add a team to record who is involved in their care."
              : "Your practice will add the people involved in your care here."}
          </p>
        </div>
      ) : loading ? (
        <div className="space-y-2 mt-3">
          {[...Array(4)].map((_, index) => (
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
                <Skeleton className="h-4 w-full rounded"></Skeleton>
                <Skeleton className="h-5 w-full rounded"></Skeleton>
              </div>
              <Skeleton className="h-12 w-12 rounded-full"></Skeleton>
            </div>
          ))}
        </div>
      ) : (
        visibleCareTeams.length !== 0 && (
          <div className="space-y-2 mt-3">
            {visibleCareTeams.map((careTeam: CareTeam) => {
              const participantCount = getParticipantCount(careTeam);

              // - the row IS the control, so it must be reachable without a pointer.
              // Enter and Space both, because role="button" promises both.
              return (
                <div
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex gap-2 justify-between items-center"
                  key={careTeam.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => viewCareTeam(careTeam)}
                  onKeyDown={(event: React.KeyboardEvent) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    viewCareTeam(careTeam);
                  }}
                >
                  <div className="flex w-full justify-between gap-3 group items-center cursor-pointer rounded p-2 hover:bg-muted">
                    <div className="space-y-1">
                      <p className="font-bold flex gap-4 items-center text-lg">
                        {careTeam?.name || "Team name not available"}{" "}
                        <span className="text-xs bg-green-600 font-normal rounded p-0.5 px-2 text-white capitalize">
                          {careTeam.status ? careTeam.status : "Status unknown"}
                        </span>
                      </p>
                      {/* {category && <span>Category: {category}</span>} */}
                      <div className="flex gap-2 items-center text-sm text-secondary">
                        {careTeam?.meta?.lastUpdated && (
                          <span className="flex items-center gap-1">
                            <Calendar size={15} />{" "}
                            {formatDateForDisplay(careTeam.meta.lastUpdated)}
                          </span>
                        )}
                      </div>
                      {participantCount > 0 && (
                        <div>
                          <span className="text-[var(--cat-task)] bg-[var(--cat-task-soft)] rounded p-0.5 px-2 text-xs font-medium">
                            {participantCount} {participantCount === 1 ? "member" : "members"}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="text-secondary group-hover:text-foreground transition-colors flex gap-2">
                      <ChevronRight size={30} strokeWidth={1} />
                    </div>
                  </div>
                  {isAuthorizedToEdit() && (
                    <div>
                      <Button
                        onClick={(event: React.MouseEvent) =>
                          editCareTeam(event, careTeam)
                        }
                        variant="outline"
                      >
                        <Edit />
                        Edit
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
      {selectedCareTeam && (
        <Sheet
          open={!!selectedCareTeam}
          onOpenChange={(open) => {
            if (!open) setShowDisplayModal(false);
          }}
        >
          <SheetContent className="sm:max-w-[700px] sm:min-w-[700px] w-4/4">
            {selectedCareTeam && (
              <FhirCareTeamDisplay
                careTeam={selectedCareTeam}
                isOpen={showDisplayModal}
                onClose={() => setShowDisplayModal(false)}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
};

export default CareTeams;

// import { useNavigate } from 'react-router-dom';
// import { CareTeam } from 'fhir/r4';
// import { AppSpinner, FhirCareTeamDisplay, ScrollableTab } from '../../../../components';
// import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
// import { useFhirCareTeamBroadcast, useFhirCareTeams, useFhirCareTeamTargetedBroadcast } from '../../../../hooks';
// import { useAuthServiceContext, useCareTeamServiceContext } from '../../../../services';

// const CareTeams = () => {
// const navigate = useNavigate();
// const { userRole, USER_ROLES } = useAuthServiceContext();
// const { getCareTeamDisplay } = useCareTeamServiceContext();
// const { loading, error, clearError, careTeamsList } = useFhirCareTeams();
// const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
// const [selectedCareTeam, setSelectedCareTeam] = useState<CareTeam | null>(null);
// const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
// const spacerMargin = '24px';

// useFhirCareTeamBroadcast();
// useFhirCareTeamTargetedBroadcast({
// careTeam: selectedCareTeam || undefined,
// isOpen: showDisplayModal,
// onUpdate: (updatedCareTeam) => {
// setSelectedCareTeam(updatedCareTeam);
// },
// onDelete: () => {
// setShowDisplayModal(false);
// setSelectedCareTeam(null);
// }
// });

// const viewCareTeam = (careTeam: CareTeam) => {
// setSelectedCareTeam(careTeam);
// setShowDisplayModal(true);
// };

// const editCareTeam = (event: React.MouseEvent, careTeam: CareTeam) => {
// event.stopPropagation();
// navigate(careTeam.id as string, { relative: 'path' });
// };

// const addCareTeam = () => {
// navigate('new', { relative: 'path' });
// };

// const isAuthorizedToEdit = () => {
// return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
// };

// const getStatusDisplay = (careTeam: CareTeam): { text: string, color?: string } => {
// if (!careTeam) return { text: 'Unknown' };

// switch (careTeam.status) {
// case 'active':
// return { text: 'Active', color: '#00a32a' };
// case 'suspended':
// return { text: 'Suspended', color: '#e39700' };
// case 'inactive':
// return { text: 'Inactive', color: '#cc1818' };
// case 'entered-in-error':
// return { text: 'Error', color: '#cc1818' };
// case 'proposed':
// return { text: 'Proposed', color: '#757575' };
// default:
// return { text: careTeam.status?.charAt(0).toUpperCase() + careTeam.status?.slice(1) || 'Unknown' };
// }
// };

// const getParticipantCount = (careTeam: CareTeam): number => {
// return careTeam.participant?.length || 0;
// };

// const getCategoryDisplay = (careTeam: CareTeam): string => {
// if (!careTeam.category || careTeam.category.length === 0) {
// return '';
// }
// return careTeam.category.map(cat => formatFhirCodeableConcept(cat)).join(', ');
// };

// return (
// <View>
// <FhirGuide isOpen={isGuideOpen}
// onFinish={() => setIsGuideOpen(false)}
// resourceType="CareTeam"/>

// <Flex align="center" justify="space-between">
// <FlexBlock>
// </FlexBlock>
// <FlexItem>
// <Button variant="primary"
// icon={info}
// onClick={() => setIsGuideOpen(true)}>
// Help
// </Button>
// </FlexItem>
// {isAuthorizedToEdit() && (
// <FlexItem>
// <Button variant="primary"
// icon={plus}
// onClick={addCareTeam}>
// Add
// </Button>
// </FlexItem>
// )}
// </Flex>
// <Spacer margin="8"/>

// {error && (
// <>
// <Notice status="error" onRemove={clearError}>
// {error}
// </Notice>

// <Spacer margin={spacerMargin}/>
// </>
// )}

// {!loading && careTeamsList.length === 0 && (
// <>
// <Notice status="info" isDismissible={false}>
// No care teams found.
// </Notice>

// <Spacer margin={spacerMargin}/>
// </>
// )}

// <>
// {loading ? (
// <AppSpinner/>
// ): (
// <ScrollableTab>
// {careTeamsList.length !== 0 && (
// <ItemGroup isBordered isSeparated isRounded size='large'>
// {careTeamsList.map((careTeam: CareTeam) => {
// const displayTitle = getCareTeamDisplay(careTeam);
// const { text: statusText, color: statusColor } = getStatusDisplay(careTeam);
// const participantCount = getParticipantCount(careTeam);
// const category = getCategoryDisplay(careTeam);

// return (
// <Item key={careTeam.id}
// onClick={() => viewCareTeam(careTeam)}>
// <Flex>
// <FlexItem>
// <Icon icon={people}
// size={24}
// style={{
// marginRight: 12,
// color: statusColor
// }}/>
// </FlexItem>
// <FlexBlock>
// <Flex align="center" justify="space-between">
// <FlexItem>
// <Text style={{ fontWeight: 500 }}>
// {displayTitle}
// </Text>
// {participantCount > 0 && (
// <Text variant="muted" style={{ display: 'block' }}>
// {participantCount} participant{participantCount !== 1 ? 's': ''}
// </Text>
// )}
// {category && (
// <Text variant="muted" style={{ display: 'block' }}>
// Category: {category}
// </Text>
// )}
// </FlexItem>
// {isAuthorizedToEdit() && (
// <FlexItem>
// <Button
// variant="secondary"
// size="small"
// icon={edit}
// onClick={(event: React.MouseEvent) => editCareTeam(event, careTeam)}
// >
// Edit
// </Button>
// </FlexItem>
// )}
// </Flex>
// </FlexBlock>
// </Flex>
// </Item>
// );
// })}
// </ItemGroup>
// )}
// </ScrollableTab>
// )}
// </>

// {selectedCareTeam && (
// <FhirCareTeamDisplay
// careTeam={selectedCareTeam}
// isOpen={showDisplayModal}
// onClose={() => {
// setShowDisplayModal(false);
// setSelectedCareTeam(null);
// }}
// />
// )}
// </View>
// );
// };

// export default CareTeams;
