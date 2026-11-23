import { PATIENT_PAGE_LABELS } from "../../patientPageLabels";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { RiskAssessment } from "fhir/r4";
import { FhirRiskAssessmentDisplay } from "../../../../components";
import {
  useFhirRiskAssessmentBroadcast,
  useFhirRiskAssessments,
  useFhirRiskAssessmentTargetedBroadcast,
} from "../../../../hooks";
import { useAuthServiceContext } from "../../../../services";
import { useViewerIsPatient } from "../../../../hooks";
import { ChevronRight, Edit, FileText, Plus } from "lucide-react";
import { Skeleton } from "../../../../components/ui/skeleton.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { Sheet, SheetContent } from "../../../../components/ui/sheet.tsx";
import { mayEditRecord } from '../../../../utils/recordEditability';
import { useSeatStanding } from '../../../../utils/seatStanding';

const RiskAssessments = () => {
  const navigate = useNavigate();
  const { userRole, USER_ROLES, practitionerRoles } = useAuthServiceContext();
  const isPatientOrProxy = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
  const seatStanding = useSeatStanding();
  const viewerIsPatient = useViewerIsPatient();
  const { loading, error, riskAssessmentsList } = useFhirRiskAssessments();
  const [selectedRiskAssessment, setSelectedRiskAssessment] =
    useState<RiskAssessment | null>(null);
  const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);

  useFhirRiskAssessmentBroadcast();
  useFhirRiskAssessmentTargetedBroadcast({
    riskAssessment: selectedRiskAssessment || undefined,
    isOpen: showDisplayModal,
    onUpdate: (updatedRiskAssessment) => {
      setSelectedRiskAssessment(updatedRiskAssessment);
    },
    onDelete: () => {
      setShowDisplayModal(false);
      setSelectedRiskAssessment(null);
    },
  });

  const viewRiskAssessment = (riskAssessment: RiskAssessment) => {
    setSelectedRiskAssessment(riskAssessment);
    setShowDisplayModal(true);
  };

  const editRiskAssessment = (
    event: React.MouseEvent,
    riskAssessment: RiskAssessment,
  ) => {
    event.stopPropagation();
    navigate(riskAssessment.id as string, { relative: "path" });
  };

  const addRiskAssessment = () => {
    navigate("new", { relative: "path" });
  };

  const roleAllowsEdit = () => {
    return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
  };

  /*
   * AND THE ROLE IS NOT THE RULE THE SERVER APPLIES.
   *
   * Writing a RiskAssessment needs a paid clinician seat, resolved per request by `callerMayWrite`. The role
   * check above passes for an unseated practitioner - a medical assistant, a nurse rooming patients,
   * somebody whose seat was turned off this morning - so the page offered Add and Edit, and the save
   * came back refused. A refusal that arrives after the typing has already spent the work.
   */
  const seat = mayEditRecord({ seatStanding,
      resourceType: 'RiskAssessment',
      viewerIsStaff: Boolean(userRole)
          && ![USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string),
      practitionerRoles,
  });

  const isAuthorizedToEdit = () => roleAllowsEdit() && seat.mayEdit;

  return (
    <div>
      <div className="flex justify-between items-center">
        <div className="mb-2 lg:mb-0 sm:mb-0">
          <h2 className="font-bold text-xl">{viewerIsPatient ? PATIENT_PAGE_LABELS["risk-assessments"] : "Risk Assessment"}</h2>
          <p className="text-sm">
            {isPatientOrProxy
              ? "Your care team's assessments of your health risks."
              : "View clinical risk assessments and predictions for patient safety monitoring."}
          </p>
        </div>
        <div className="flex justify-end text-end">
          {/* SAID, NOT WITHHELD. A control that simply disappears reads as a broken screen or as a
              permission the reader has lost, and both send them to an administrator to check permissions
              that are already correct. A seat is nameable, and a practice can enable one in a minute. */}
          {roleAllowsEdit() && !seat.mayEdit && (
              <p className="text-sm text-secondary max-w-[22rem] text-right">{seat.reason}</p>
          )}
          {isAuthorizedToEdit() && (
            <Button onClick={addRiskAssessment}>
              <Plus />
              Add
            </Button>
          )}
        </div>
      </div>

      {error ? (
        <div className="flex flex-col items-center font-normal justify-center p-8 text-center space-y-5 pt-[100px]">
          <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />{" "}
          <div>
            <h3 className="text-lg font-semibold mb-3">
              We could not load risk assessments.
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
      ) : !loading && riskAssessmentsList.length === 0 ? (
        <div className="p-4 items-center justify-center text-center space-y-4 m-auto pt-[100px]">
          <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />
          <p className="text-lg font-bold">
            No risk assessments found.
          </p>
          <p>
            {viewerIsPatient
              ? 'You have no active risk assessments.'
              : 'No risk assessments yet. Add an assessment for this patient.'}
          </p>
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
        riskAssessmentsList.length !== 0 && (
          <div className="space-y-2 mt-3">
            {riskAssessmentsList.map((riskAssessment: RiskAssessment) => {
              // - the row IS the control, so it must be reachable without a pointer.
              // Enter and Space both, because role="button" promises both.
              return (
                <div
                  className="focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex gap-2 justify-between items-center"
                  key={riskAssessment.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => viewRiskAssessment(riskAssessment)}
                  onKeyDown={(event: React.KeyboardEvent) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    viewRiskAssessment(riskAssessment);
                  }}
                >
                  <div className="flex w-full justify-between gap-3 group items-center cursor-pointer rounded p-2 hover:bg-muted">
                    <div className="space-y-2">
                      <p className="font-bold flex gap-4 items-center text-lg">
                        {riskAssessment?.resourceType
                          ? riskAssessment.resourceType
                              .replace(/([A-Z])/g, " $1")
                              .trim()
                          : "Risk Assessment name not available"}
                        <span className="text-xs bg-green-600 font-normal capitalize rounded p-0.5 px-2 text-white">
                          {riskAssessment.status
                            ? riskAssessment.status
                            : "Status unknown"}
                        </span>
                      </p>
                      {riskAssessment?.prediction?.length ? (
                        riskAssessment.prediction.map((prediction) => (
                          <p className="text-xs text-secondary">
                            {prediction?.qualitativeRisk?.text}
                          </p>
                        ))
                      ) : (
                        <p className="text-xs text-secondary">
                          No prediction recorded
                        </p>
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
                          editRiskAssessment(event, riskAssessment)
                        }
                        variant="outline"
                      >
                        <Edit /> Edit
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}

      {selectedRiskAssessment && (
        <Sheet
          open={!!selectedRiskAssessment}
          onOpenChange={(open) => {
            if (!open) setSelectedRiskAssessment(null);
          }}
        >
          <SheetContent className="sm:max-w-[700px] sm:min-w-[700px] w-full max-w-full">
            <FhirRiskAssessmentDisplay
              riskAssessment={selectedRiskAssessment}
              isOpen={showDisplayModal}
              onClose={() => {
                setShowDisplayModal(false);
                setSelectedRiskAssessment(null);
              }}
            />
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
};

export default RiskAssessments;

// import { useNavigate } from 'react-router-dom';
// import { RiskAssessment } from 'fhir/r4';
// import { AppSpinner, FhirRiskAssessmentDisplay, ScrollableTab } from '../../../../components';
// import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
// import {
// useFhirRiskAssessmentBroadcast,
// useFhirRiskAssessments,
// useFhirRiskAssessmentTargetedBroadcast
// } from '../../../../hooks';
// import { useAuthServiceContext, useRiskAssessmentServiceContext } from '../../../../services';

// const RiskAssessments = () => {
// const navigate = useNavigate();
// const { userRole, USER_ROLES } = useAuthServiceContext();
// const { getRiskAssessmentDisplay } = useRiskAssessmentServiceContext();
// const { loading, error, clearError, riskAssessmentsList } = useFhirRiskAssessments();
// const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
// const [selectedRiskAssessment, setSelectedRiskAssessment] = useState<RiskAssessment | null>(null);
// const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
// const spacerMargin = '24px';

// useFhirRiskAssessmentBroadcast();
// useFhirRiskAssessmentTargetedBroadcast({
// riskAssessment: selectedRiskAssessment || undefined,
// isOpen: showDisplayModal,
// onUpdate: (updatedRiskAssessment) => {
// setSelectedRiskAssessment(updatedRiskAssessment);
// },
// onDelete: () => {
// setShowDisplayModal(false);
// setSelectedRiskAssessment(null);
// }
// });

// const viewRiskAssessment = (riskAssessment: RiskAssessment) => {
// setSelectedRiskAssessment(riskAssessment);
// setShowDisplayModal(true);
// };

// const editRiskAssessment = (event: React.MouseEvent, riskAssessment: RiskAssessment) => {
// event.stopPropagation();
// navigate(riskAssessment.id as string, { relative: 'path' });
// };

// const addRiskAssessment = () => {
// navigate('new', { relative: 'path' });
// };

// const isAuthorizedToEdit = () => {
// return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
// };

// const getStatusDisplay = (riskAssessment: RiskAssessment): { text: string, color?: string } => {
// if (!riskAssessment) return { text: 'Unknown' };

// switch (riskAssessment.status) {
// case 'registered':
// return { text: 'Registered', color: '#4f94d4' };
// case 'preliminary':
// return { text: 'Preliminary', color: '#e39700' };
// case 'final':
// return { text: 'Final', color: '#00a32a' };
// case 'amended':
// return { text: 'Amended', color: '#4f94d4' };
// case 'corrected':
// return { text: 'Corrected', color: '#4f94d4' };
// case 'cancelled':
// return { text: 'Cancelled', color: '#cc1818' };
// case 'entered-in-error':
// return { text: 'Error', color: '#cc1818' };
// case 'unknown':
// default:
// return { text: riskAssessment.status?.charAt(0).toUpperCase() + riskAssessment.status?.slice(1) || 'Unknown' };
// }
// };

// const getPredictionCount = (riskAssessment: RiskAssessment): number => {
// return riskAssessment.prediction?.length || 0;
// };

// return (
// <View>
// <FhirGuide isOpen={isGuideOpen}
// onFinish={() => setIsGuideOpen(false)}
// resourceType="RiskAssessment"/>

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
// onClick={addRiskAssessment}>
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

// {!loading && riskAssessmentsList.length === 0 && (
// <>
// <Notice status="info" isDismissible={false}>
// No risk assessments found.
// </Notice>

// <Spacer margin={spacerMargin}/>
// </>
// )}

// <>
// {loading ? (
// <AppSpinner/>
// ): (
// <ScrollableTab>
// {riskAssessmentsList.length !== 0 && (
// <ItemGroup isBordered isSeparated isRounded size='large'>
// {riskAssessmentsList.map((riskAssessment: RiskAssessment) => {
// const displayTitle = getRiskAssessmentDisplay(riskAssessment);
// const { text: statusText, color: statusColor } = getStatusDisplay(riskAssessment);
// const method = formatFhirCodeableConcept(riskAssessment.method);
// const predictionCount = getPredictionCount(riskAssessment);

// return (
// <Item key={riskAssessment.id}
// onClick={() => viewRiskAssessment(riskAssessment)}>
// <Flex>
// <FlexItem>
// <Icon icon={warning}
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
// {method && (
// <Text variant="muted" style={{ display: 'block' }}>
// Method: {method}
// </Text>
// )}
// {predictionCount > 0 && (
// <Text variant="muted" style={{ display: 'block' }}>
// {predictionCount} prediction{predictionCount !== 1 ? 's': ''}
// </Text>
// )}
// </FlexItem>
// {isAuthorizedToEdit() && (
// <FlexItem>
// <Button
// variant="secondary"
// size="small"
// icon={edit}
// onClick={(event: React.MouseEvent) => editRiskAssessment(event, riskAssessment)}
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

// {selectedRiskAssessment && (
// <FhirRiskAssessmentDisplay
// riskAssessment={selectedRiskAssessment}
// isOpen={showDisplayModal}
// onClose={() => {
// setShowDisplayModal(false);
// setSelectedRiskAssessment(null);
// }}
// />
// )}
// </View>
// );
// };

// export default RiskAssessments;
