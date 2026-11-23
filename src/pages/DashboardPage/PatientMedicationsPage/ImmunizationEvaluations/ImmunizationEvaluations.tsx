import { useState } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import { useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
// `chartBar` still feeds the WordPress icon component on each row - a separate sweep.
import { Pencil, Plus, ChartNoAxesColumn as chartBar } from 'lucide-react';
import { ImmunizationEvaluation } from 'fhir/r4';
import { AppSpinner, FhirImmunizationEvaluationDisplay, ScrollableTab } from '../../../../components';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
import { formatDate } from '../../../../utils/dateUtils.ts';
import {
    useFhirImmunizationEvaluationBroadcast,
    useFhirImmunizationEvaluations,
    useFhirImmunizationEvaluationTargetedBroadcast
} from '../../../../hooks';
import { useAuthServiceContext, useImmunizationEvaluationServiceContext } from '../../../../services';
import { mayEditRecord } from '../../../../utils/recordEditability';
import { useSeatStanding } from '../../../../utils/seatStanding';
import '../medicationRecords.css';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';

const ImmunizationEvaluations = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES, practitionerRoles } = useAuthServiceContext();
    const viewerIsPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const seatStanding = useSeatStanding();
    const { getImmunizationEvaluationDisplay } = useImmunizationEvaluationServiceContext();
    const { loading, error, clearError, immunizationEvaluationsList, attempted } = useFhirImmunizationEvaluations();
    const [selectedImmunizationEvaluation, setSelectedImmunizationEvaluation] = useState<ImmunizationEvaluation | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
    // The record's practice context: its own evaluations under a named practice; the empty state speaks for the whole record.
    const practiceView = useRecordPracticeView(immunizationEvaluationsList, recordPracticeId);
    useRetireOnPracticeChange(() => { setShowDisplayModal(false); setSelectedImmunizationEvaluation(null); });

    useFhirImmunizationEvaluationBroadcast();
    useFhirImmunizationEvaluationTargetedBroadcast({
        immunizationEvaluation: selectedImmunizationEvaluation || undefined,
        isOpen: showDisplayModal,
        onUpdate: (updatedImmunizationEvaluation) => {
            setSelectedImmunizationEvaluation(updatedImmunizationEvaluation);
        },
        onDelete: () => {
            setShowDisplayModal(false);
            setSelectedImmunizationEvaluation(null);
        }
    });

    const viewImmunizationEvaluation = (immunizationEvaluation: ImmunizationEvaluation) => {
        setSelectedImmunizationEvaluation(immunizationEvaluation);
        setShowDisplayModal(true);
    };

    const editImmunizationEvaluation = (event: React.MouseEvent, immunizationEvaluation: ImmunizationEvaluation) => {
        event.stopPropagation();
        navigate(immunizationEvaluation.id as string, { relative: 'path' });
    };

    const addImmunizationEvaluation = () => {
        navigate('new', { relative: 'path' });
    };

    const roleAllowsEdit = () => {
        return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
    };

    /*
     * AND THE ROLE IS NOT THE RULE THE SERVER APPLIES.
     *
     * Writing a ImmunizationEvaluation needs a paid clinician seat, resolved per request by `callerMayWrite`. The role
     * check above passes for an unseated practitioner - a medical assistant, a nurse rooming patients,
     * somebody whose seat was turned off this morning - so the page offered Add and Edit, and the save
     * came back refused. A refusal that arrives after the typing has already spent the work.
     */
    const seat = mayEditRecord({ seatStanding,
        resourceType: 'ImmunizationEvaluation',
        viewerIsStaff: Boolean(userRole)
            && ![USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string),
        practitionerRoles,
    });

    const isAuthorizedToEdit = () => roleAllowsEdit() && seat.mayEdit;

    const getStatusDisplay = (immunizationEvaluation: ImmunizationEvaluation): { text: string, color?: string } => {
        if (!immunizationEvaluation) return { text: 'Unknown' };

        switch (immunizationEvaluation.status) {
            case 'completed':
                return { text: 'Completed', color: '#00a32a' };
            case 'entered-in-error':
                return { text: 'Error', color: '#cc1818' };
            default:
                return { text: immunizationEvaluation.status.charAt(0).toUpperCase() + immunizationEvaluation.status.slice(1).replace('-', ' ') };
        }
    };

    const getDoseStatusDisplay = (immunizationEvaluation: ImmunizationEvaluation): { text: string, color?: string } => {
        if (!immunizationEvaluation || !immunizationEvaluation.doseStatus) return { text: '' };

        const doseStatus = formatFhirCodeableConcept(immunizationEvaluation.doseStatus);

        if (doseStatus.toLowerCase().includes('valid')) {
            return { text: doseStatus, color: '#00a32a' };
        } else if (doseStatus.toLowerCase().includes('invalid')) {
            return { text: doseStatus, color: '#cc1818' };
        } else {
            return { text: doseStatus };
        }
    };

    return (
        <div>

            <Flex align="center" justify="space-between">
                <FlexBlock>
                </FlexBlock>
                
                {/* SAID, NOT WITHHELD. A control that simply disappears reads as a broken screen or as a
                    permission the reader has lost, and both send them to an administrator to check permissions
                    that are already correct. A seat is nameable, and a practice can enable one in a minute. */}
                {roleAllowsEdit() && !seat.mayEdit && (
                    <p className="text-sm text-secondary max-w-[22rem] text-right">{seat.reason}</p>
                )}
                {isAuthorizedToEdit() && (
                    <FlexItem>
                        <button
                            type="button"
                            className="btn btn-blue"
                            onClick={addImmunizationEvaluation}
                        >
                            <Plus />
                            Add
                        </button>
                    </FlexItem>
                )}
            </Flex>
            <Spacer margin="8"/>

            <ResourceListStatus
                loading={loading}
                error={error}
                isEmpty={immunizationEvaluationsList.length === 0}

                /* - without this the empty message is a claim about the patient's
 record made before the server was ever asked. */
                attempted={attempted}
                resourceLabel={viewerIsPatient ? "vaccine dose reviews" : "vaccine dose checks"}
                emptyMessage={viewerIsPatient ? "No vaccine dose reviews yet." : "No vaccine dose checks found."}
                onDismissError={clearError}
            />

            <>
                {loading ? (
                    <AppSpinner/>
                ) : (
                    <ScrollableTab>
                        <RecordPracticeNote view={practiceView} />
                        {practiceView.shown.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {practiceView.shown.map((immunizationEvaluation: ImmunizationEvaluation) => {
                                    const displayTitle = getImmunizationEvaluationDisplay(immunizationEvaluation);
                                    const { text: statusText, color: statusColor } = getStatusDisplay(immunizationEvaluation);
                                    const { text: doseStatusText, color: doseStatusColor } = getDoseStatusDisplay(immunizationEvaluation);
                                    const evaluationDate = immunizationEvaluation.date ? formatDate(immunizationEvaluation.date) : '';

                                    return (
                                        <Item key={immunizationEvaluation.id}
                                              onClick={() => viewImmunizationEvaluation(immunizationEvaluation)}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={chartBar}
                                                          size={24}
                                                          className="ahr-record-row__icon"
                                                          style={{ color: statusColor }}/>
                                                </FlexItem>
                                                <FlexBlock>
                                                    {/* Wraps: on a narrow row Edit moves below the whole title rather than being squeezed past the card's edge. */}
                                                    <Flex align="center" justify="space-between" wrap>
                                                        <FlexItem className="ahr-record-row__main">
                                                            <Text className="ahr-record-row__title">
                                                                {displayTitle}
                                                            </Text>
                                                            {immunizationEvaluation.series && (
                                                                <Text variant="muted" className="ahr-record-row__line">
                                                                    Series: {immunizationEvaluation.series}
                                                                    {immunizationEvaluation.doseNumberPositiveInt &&
                                                                        ` (Dose ${immunizationEvaluation.doseNumberPositiveInt}${
                                                                            immunizationEvaluation.seriesDosesPositiveInt ?
                                                                                ` of ${immunizationEvaluation.seriesDosesPositiveInt}` :
                                                                                ''
                                                                        })`}
                                                                </Text>
                                                            )}
                                                            {doseStatusText && (
                                                                <Text variant="muted" className="ahr-record-row__line" style={{ color: doseStatusColor }}>
                                                                    Dose Status: {doseStatusText}
                                                                </Text>
                                                            )}
                                                            <Text variant="muted" className="ahr-record-row__line"><SourcePractice resource={immunizationEvaluation} /></Text>
                                                        </FlexItem>
                                                        {isAuthorizedToEdit() && (
                                                            <FlexItem className="ahr-record-row__action">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-blue-ghost-sm"
                                                                    onClick={(event: React.MouseEvent) => editImmunizationEvaluation(event, immunizationEvaluation)}
                                                                >
                                                                    <Pencil />
                                                                    Edit
                                                                </button>
                                                            </FlexItem>
                                                        )}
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
            </>

            {selectedImmunizationEvaluation && (
                <FhirImmunizationEvaluationDisplay
                    immunizationEvaluation={selectedImmunizationEvaluation}
                    isOpen={showDisplayModal}
                    onClose={() => {
                        setShowDisplayModal(false);
                        setSelectedImmunizationEvaluation(null);
                    }}
                />
            )}
        </div>
    );
};

export default ImmunizationEvaluations;
