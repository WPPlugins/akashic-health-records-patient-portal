import { useNavigate } from 'react-router-dom';
import { Item, ItemGroup } from "../../../../../components/ui/item-group";
import { Icon } from "../../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../../components/ui/flex';
import { Text } from '../../../../../components/ui/text';
import { Spacer } from '../../../../../components/ui/spacer';
import { Modal } from '../../../../../components/ui/wp-modal-shim';
// warning / check / commentEditLink are RETURNED BY getStatusIcon() and fed to the
// WordPress icon component in the status row - a separate sweep, and invisible to a
// naive per-icon grep because the reference is a `return`, not a JSX attribute.
import { ExternalLink, Pencil, TriangleAlert as warning, Check as check, FilePen as commentEditLink } from 'lucide-react';
import { QuestionnaireResponse } from 'fhir/r4';
import { useQuestionnaireResponseServiceContext, useAuthServiceContext } from '../../../../../services';
import { AppSpinner, ScrollableTab, FhirQuestionnaireResponseDisplay } from '../../../../../components';
import { ResourceListStatus } from '../../../../../components/ui/resource-list-status';
import { PRACTICE_AGREEMENTS_LABEL } from '../../../../../components/OrgAgreements/orgAgreements';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Button } from '../../../../../components/ui/button';
import QuestionnaireAnswers from '../../../../../components/QuestionnaireAnswers/QuestionnaireAnswers';
import { QuestionnaireTaskAssignmentModal } from '../../../../../components/QuestionnaireTaskAssignmentModal/QuestionnaireTaskAssignmentModal';
import { formatDate } from '../../../../../utils/dateUtils.ts';
import { patientHasLogin } from '../../../../../utils/cognitoIdentity';
import { isFrontDeskWorkspace } from '../../../../../utils/deskDiagnosticTasks';
import "./PatientQuestionnaireResponses.css";
import { useQuestionnaireTitles } from '../../../../../hooks/useQuestionnaireTitles';
import { ANSWERS_AWAITING_AGREEMENTS_MESSAGE, ANSWERS_WITHHELD_MESSAGE, answersWithheld } from '../../../../../utils/answersWithheld';
import { usePatientServiceContext } from '../../../../../services';
import { useOptionalOrgAuthorizationServiceContext } from '../../../../../services/OrgAuthorizationService.tsx';
import { STAFF_INTAKE_FORMS_LABEL } from '../staffChartSections';
import {
    useFhirQuestionnaireResponseBroadcast,
    useFhirQuestionnaireResponses,
    useFhirQuestionnaireResponseTargetedBroadcast
} from '../../../../../hooks';
import React, { useEffect, useState } from 'react';

const QuestionnaireResponsesPage = () => {
    const navigate = useNavigate();
    const auth = useAuthServiceContext();
    const { userRole, USER_ROLES, wpOrganization, currentUser, selectedWorkspace } = auth;
    // Patients and helpers enter through "Forms you filled in". Staff have a separate Intake forms tab.
    const formsReader = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const resourceLabel = formsReader ? "forms" : STAFF_INTAKE_FORMS_LABEL.toLowerCase();
    const { loading, error, refusalReason, clearError, questionnaireResponsesList, attempted, answersNotReadBack, retryAnswersNotReadBack } = useFhirQuestionnaireResponses();
    const { getQuestionnaireResponseDisplay } = useQuestionnaireResponseServiceContext();
    const formTitles = useQuestionnaireTitles(questionnaireResponsesList.map((response: QuestionnaireResponse) => response.questionnaire));
    const [answersId, setAnswersId] = useState<string>();
    const [selectedQuestionnaireResponse, setSelectedQuestionnaireResponse] = useState<QuestionnaireResponse | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);

    // Withheld answers have two reasons: this role never reads them, or the patient has not signed yet.
    const { patientState } = usePatientServiceContext();
    const canAssignForm = isFrontDeskWorkspace(auth) && !!patientState?.id &&
        [USER_ROLES.RECEPTIONIST, USER_ROLES.PRACTITIONER].includes(userRole as string);
    const assignmentScope = `${wpOrganization?.current?.id ?? ''}|${currentUser?.fhir?.id ?? ''}|${selectedWorkspace ?? userRole}|${patientState?.id ?? ''}`;
    const [assigningFor, setAssigningFor] = useState<string>();
    const assigning = canAssignForm && assigningFor === assignmentScope;
    const [formAssignmentBlocked, setFormAssignmentBlocked] = useState(false);
    const getConsentStatuses = useOptionalOrgAuthorizationServiceContext()?.getConsentStatuses;
    useEffect(() => {
        if (!assigning || !patientState?.id || !getConsentStatuses) return;
        let cancelled = false;
        getConsentStatuses(patientState.id)
            .then(({ mayTreat }) => { if (!cancelled) setFormAssignmentBlocked(mayTreat === false); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [assigning, assignmentScope, patientState?.id, getConsentStatuses]);
    const anyWithheld = questionnaireResponsesList.some((response: QuestionnaireResponse) => answersWithheld(response));
    const [awaitingAgreements, setAwaitingAgreements] = useState(false);
    useEffect(() => {
        setAwaitingAgreements(false);
        if (!anyWithheld || !patientState?.id || !getConsentStatuses) return;
        let cancelled = false;
        getConsentStatuses(patientState.id)
            .then((statuses) => { if (!cancelled) setAwaitingAgreements(!statuses.mayAccessRecord); })
            .catch(() => undefined);
        return () => { cancelled = true; };
    }, [anyWithheld, patientState?.id, getConsentStatuses]);
    const withheldMessage = awaitingAgreements ? ANSWERS_AWAITING_AGREEMENTS_MESSAGE : ANSWERS_WITHHELD_MESSAGE;

    useFhirQuestionnaireResponseBroadcast();
    useFhirQuestionnaireResponseTargetedBroadcast({
        questionnaireResponse: selectedQuestionnaireResponse || undefined,
        isOpen: showDisplayModal,
        onUpdate: (updatedQuestionnaireResponse) => {
            setSelectedQuestionnaireResponse(updatedQuestionnaireResponse);
        },
        onDelete: () => {
            setShowDisplayModal(false);
            setSelectedQuestionnaireResponse(null);
        }
    });

    const getStatusIcon = (status: string) => {
        switch (status) {
            case 'completed':
                return check;
            case 'in-progress':
                return commentEditLink;
            case 'entered-in-error':
            case 'stopped':
                return warning;
            default:
                return commentEditLink;
        }
    };

    const getStatusDisplay = (questionnaireResponse: QuestionnaireResponse): { text: string, color?: string } => {
        if (!questionnaireResponse) return { text: 'Unknown' };

        switch (questionnaireResponse.status) {
            case 'in-progress':
                return { text: 'In Progress', color: '#e39700' };
            case 'completed':
                return { text: 'Completed', color: '#00a32a' };
            case 'amended':
                return { text: 'Amended', color: '#4f94d4' };
            case 'entered-in-error':
                return { text: 'Error', color: '#cc1818' };
            case 'stopped':
                return { text: 'Stopped', color: '#cc1818' };
            default:
                return { text: questionnaireResponse.status || 'Unknown' };
        }
    };

    const viewQuestionnaireResponse = (questionnaireResponse: QuestionnaireResponse) => {
        setSelectedQuestionnaireResponse(questionnaireResponse);
        setShowDisplayModal(true);
    };

    const editQuestionnaireResponse = (event: React.MouseEvent, questionnaireResponse: QuestionnaireResponse) => {
        event.stopPropagation();
        navigate(questionnaireResponse.id as string, { relative: 'path' });
    };

    const answers = answersId ? questionnaireResponsesList.find(response => response.id === answersId) : undefined;
    const answersForm = formTitles[answers?.questionnaire ?? ''];

    const isAuthorizedToEdit = () => {
        return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
    };

    return (
        <div>
            {!formsReader && (
                <div>
                    <h2 className="ak-section-title">{STAFF_INTAKE_FORMS_LABEL}</h2>
                    <p className="ak-field-help">Answers to intake forms and other questionnaires appear here. See {PRACTICE_AGREEMENTS_LABEL} in Profile for signed agreements.</p>
                </div>
            )}
            {canAssignForm && patientState && (
                assigning ? (
                    formAssignmentBlocked ? (
                        <div className="ak-notice" role="status">
                            <p>Record the patient&apos;s practice agreements on the Profile tab before assigning a form.</p>
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setAssigningFor(undefined)}>
                                Back
                            </button>
                        </div>
                    ) : (
                        <QuestionnaireTaskAssignmentModal
                            isOpen
                            presentation="inline"
                            patient={patientState}
                            formTitle="Assign form"
                            formDescription={patientHasLogin(patientState) ? undefined : 'The patient needs to sign in to the patient portal to fill out this form.'}
                            submitLabel="Assign form"
                            onClose={() => setAssigningFor(undefined)}
                        />
                    )
                ) : (
                    <button type="button" className="btn btn-blue-ghost-sm" onClick={() => {
                        setFormAssignmentBlocked(false);
                        setAssigningFor(assignmentScope);
                    }}>
                        Assign form
                    </button>
                )
            )}
            <Spacer margin="8"/>

            <ResourceListStatus
                loading={loading}
                error={error}
                isEmpty={questionnaireResponsesList.length === 0}

                /* - without this the empty message is a claim about the patient's
 record made before the server was ever asked. */
                attempted={attempted}
                resourceLabel={resourceLabel}
                emptyMessage={`No ${resourceLabel} found.`}
                refused={Boolean(refusalReason)}
                failureDetail={refusalReason}
                onDismissError={clearError}
            />

            {/* Card 523 — what View Answers says when it cannot open. */}
            {answersNotReadBack > 0 && (
                <DismissibleAlert status="warning" className="mb-4">
                    <span data-testid="answers-not-read-back">
                        {answersNotReadBack === 1 ? 'We could not load one form for this patient.' : 'We could not load ' + answersNotReadBack + ' forms for this patient.'}
                    </span>
                    <Button variant="outline" size="sm" className="ml-2" disabled={loading} onClick={() => { void retryAnswersNotReadBack(); }}>Try again</Button>
                </DismissibleAlert>
            )}


            <>
                {loading ? (
                    <AppSpinner/>
                ) : (
                    <ScrollableTab>
                        {questionnaireResponsesList.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {questionnaireResponsesList.map((questionnaireResponse: QuestionnaireResponse) => {
                                    const form = formTitles[questionnaireResponse.questionnaire ?? ''];
                                    const displayTitle = getQuestionnaireResponseDisplay(questionnaireResponse, form?.state === 'ready' ? form.title : undefined);
                                    const { text: statusText, color: statusColor } = getStatusDisplay(questionnaireResponse);
                                    const authoredDate = questionnaireResponse.authored
                                        ? formatDate(questionnaireResponse.authored)
                                        : '';

                                    /*
                                     * THE ROW IS NOT A BUTTON, and that is the fix rather than a
                                     * preference.
                                     *
                                     * `Item` renders a <button> when it is given an onClick, so this row
                                     * was a button CONTAINING two buttons - invalid HTML that browsers
                                     * resolve by dropping one, and a control whose accessible name was
                                     * the whole row, including the words "View Answers" and "Edit".
                                     * Pressing it did neither: it opened the metadata dialog.
                                     *
                                     * The tell that this was already known is the `stopPropagation` in
                                     * both nested handlers, written to stop the row firing underneath
                                     * them. Those are kept - they cost nothing, and a handler that guards
                                     * its own event is not wrong.
                                     *
                                     * WHAT IT COST, AND WHY IT IS NOT COSMETIC: reading a patient's
                                     * completed questionnaire, I pressed the row, got a dialog with the
                                     * right patient and date and status `completed` and NO ANSWERS, and
                                     * concluded the answers were missing. They were one control away. A
                                     * clinician has less reason than I did to suspect a second control
                                     * exists.
                                     */
                                    return (
                                        <Item key={questionnaireResponse.id}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={getStatusIcon(questionnaireResponse.status)}
                                                          size={24}
                                                          style={{
                                                              marginRight: 12,
                                                              color: statusColor
                                                          }}/>
                                                </FlexItem>
                                                <FlexBlock>
                                                    <Flex align="center" justify="space-between" className="qr-row__head">
                                                        <FlexItem>
                                                            <Text style={{ fontWeight: 500 }}>
                                                                {displayTitle}
                                                            </Text>
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Flex className="qr-row__actions">
                                                                <FlexItem>
                                                                    {answersWithheld(questionnaireResponse) ? (
                                                                        <Text className="text-secondary" data-testid="answers-withheld">
                                                                            {withheldMessage}
                                                                        </Text>
                                                                    ) : (
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-blue-ghost-sm"
                                                                            onClick={() => setAnswersId(questionnaireResponse.id)}
                                                                        >
                                                                            <ExternalLink />
                                                                            View Answers
                                                                        </button>
                                                                    )}
                                                                </FlexItem>
                                                                {/* WHAT THE ROW USED TO DO, now saying so.
                                                                    It opens who answered, when, and what
                                                                    the response is attached to - a real
                                                                    thing to want, and previously reachable
                                                                    only by pressing a row that gave no
                                                                    sign it would do that. */}
                                                                <FlexItem>
                                                                    <button
                                                                        type="button"
                                                                        className="btn btn-blue-ghost-sm"
                                                                        onClick={(event: React.MouseEvent) => {
                                                                            event.stopPropagation();
                                                                            viewQuestionnaireResponse(questionnaireResponse);
                                                                        }}
                                                                    >
                                                                        Details
                                                                    </button>
                                                                </FlexItem>
                                                                {isAuthorizedToEdit() && !answersWithheld(questionnaireResponse) && (
                                                                    <FlexItem>
                                                                        <button
                                                                            type="button"
                                                                            className="btn btn-blue-ghost-sm"
                                                                            onClick={(event: React.MouseEvent) => editQuestionnaireResponse(event, questionnaireResponse)}
                                                                        >
                                                                            <Pencil />
                                                                            Edit
                                                                        </button>
                                                                    </FlexItem>
                                                                )}
                                                            </Flex>
                                                        </FlexItem>
                                                    </Flex>
                                                </FlexBlock>
                                            </Flex>
                                        </Item>
                                    );
                                })}
                            </ItemGroup>
                        )}
                    </ScrollableTab>
                )}

                {answers && !answersWithheld(answers) && (
                    <Modal title={getQuestionnaireResponseDisplay(answers, answersForm?.state === 'ready' ? answersForm.title : undefined)}
                           onRequestClose={() => setAnswersId(undefined)}>
                        <QuestionnaireAnswers response={answers} heading="Submitted answers" emptyMessage="No answers were recorded." />
                    </Modal>
                )}

                {/* Display Modal */}
                {selectedQuestionnaireResponse && (
                    <FhirQuestionnaireResponseDisplay
                        questionnaireResponse={selectedQuestionnaireResponse}
                        withheldMessage={withheldMessage}
                        isOpen={showDisplayModal}
                        onClose={() => {
                            setShowDisplayModal(false);
                            setSelectedQuestionnaireResponse(null);
                        }}
                    />
                )}
            </>
        </div>
    );
};

export default QuestionnaireResponsesPage;
