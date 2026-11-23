import { useState } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import { useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
// `warning` still feeds the WordPress icon component on the severity marker below -
// a separate sweep. The three Button icons moved to lucide.
import { Pencil, Plus, TriangleAlert as warning } from 'lucide-react';
import { AdverseEvent } from 'fhir/r4';
import { AppSpinner, FhirAdverseEventDisplay, ScrollableTab } from '../../../../components';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
import {
    useFhirAdverseEventBroadcast,
    useFhirAdverseEvents,
    useFhirAdverseEventTargetedBroadcast
} from '../../../../hooks';
import { useAuthServiceContext, useAdverseEventServiceContext } from '../../../../services';
import { mayEditRecord } from '../../../../utils/recordEditability';
import { useSeatStanding } from '../../../../utils/seatStanding';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';

const AdverseEvents = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES, practitionerRoles } = useAuthServiceContext();
    const isPatientOrProxy = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const seatStanding = useSeatStanding();
    const { getAdverseEventDisplay } = useAdverseEventServiceContext();
    const { loading, error, clearError, adverseEventsList, attempted } = useFhirAdverseEvents();
    const [selectedAdverseEvent, setSelectedAdverseEvent] = useState<AdverseEvent | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
    // The record's practice context: its own adverse events under a named practice; the empty state speaks for the whole record.
    const practiceView = useRecordPracticeView(adverseEventsList, recordPracticeId);
    useRetireOnPracticeChange(() => { setShowDisplayModal(false); setSelectedAdverseEvent(null); });

    useFhirAdverseEventBroadcast();
    useFhirAdverseEventTargetedBroadcast({
        adverseEvent: selectedAdverseEvent || undefined,
        isOpen: showDisplayModal,
        onUpdate: (updatedAdverseEvent) => {
            setSelectedAdverseEvent(updatedAdverseEvent);
        },
        onDelete: () => {
            setShowDisplayModal(false);
            setSelectedAdverseEvent(null);
        }
    });

    const viewAdverseEvent = (adverseEvent: AdverseEvent) => {
        setSelectedAdverseEvent(adverseEvent);
        setShowDisplayModal(true);
    };

    const editAdverseEvent = (event: React.MouseEvent, adverseEvent: AdverseEvent) => {
        event.stopPropagation();
        navigate(adverseEvent.id as string, { relative: 'path' });
    };

    const addAdverseEvent = () => {
        navigate('new', { relative: 'path' });
    };

    const roleAllowsEdit = () => {
        return userRole && [USER_ROLES.PRACTITIONER, USER_ROLES.RECEPTIONIST].includes(userRole as string);
    };

    /*
     * AND THE ROLE IS NOT THE RULE THE SERVER APPLIES.
     *
     * Writing a AdverseEvent needs a paid clinician seat, resolved per request by `callerMayWrite`. The role
     * check above passes for an unseated practitioner - a medical assistant, a nurse rooming patients,
     * somebody whose seat was turned off this morning - so the page offered Add and Edit, and the save
     * came back refused. A refusal that arrives after the typing has already spent the work.
     */
    const seat = mayEditRecord({ seatStanding,
        resourceType: 'AdverseEvent',
        viewerIsStaff: Boolean(userRole)
            && ![USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string),
        practitionerRoles,
    });

    const isAuthorizedToEdit = () => roleAllowsEdit() && seat.mayEdit;

    const getSeriousnessDisplay = (adverseEvent: AdverseEvent): { text: string, color?: string } => {
        if (!adverseEvent || !adverseEvent.seriousness) return { text: '' };

        const seriousness = formatFhirCodeableConcept(adverseEvent.seriousness);

        if (seriousness.toLowerCase().includes('serious') || seriousness.toLowerCase().includes('severe') || seriousness.toLowerCase().includes('is life-threatening')) {
            return { text: seriousness, color: '#cc1818' };
        } else if (seriousness.toLowerCase().includes('moderate')) {
            return { text: seriousness, color: '#e39700' };
        } else if (seriousness.toLowerCase().includes('mild')) {
            return { text: seriousness, color: '#00a32a' };
        } else {
            return { text: seriousness };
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
                            onClick={addAdverseEvent}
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
                isEmpty={adverseEventsList.length === 0}

                /* - without this the empty message is a claim about the patient's
 record made before the server was ever asked. */
                attempted={attempted}
                resourceLabel={isPatientOrProxy ? "bad reactions" : "adverse events"}
                emptyMessage={isPatientOrProxy ? "No bad reactions recorded." : "No adverse events found."}
                onDismissError={clearError}
            />

            <>
                {loading ? (
                    <AppSpinner />
                ) : (
                    <ScrollableTab>
                        <RecordPracticeNote view={practiceView} />
                        {practiceView.shown.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {practiceView.shown.map((adverseEvent: AdverseEvent) => {
                                    const displayTitle = getAdverseEventDisplay(adverseEvent);
                                    const { text: seriousnessText, color: seriousnessColor } = getSeriousnessDisplay(adverseEvent);
                                    const category = adverseEvent.category && adverseEvent.category.length > 0
                                        ? formatFhirCodeableConcept(adverseEvent.category[0])
                                        : '';

                                    return (
                                        <Item key={adverseEvent.id}
                                              onClick={() => viewAdverseEvent(adverseEvent)}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={warning}
                                                          size={24}
                                                          style={{
                                                              marginRight: 12,
                                                              color: adverseEvent.actuality === 'actual' ? 'var(--danger)' : '#e39700'
                                                          }}/>
                                                </FlexItem>
                                                <FlexBlock>
                                                    <Flex align="center" justify="space-between">
                                                        <FlexItem>
                                                            <Text style={{ fontWeight: 500 }}>
                                                                {displayTitle}
                                                            </Text>
                                                            {category && (
                                                                <Text variant="muted" style={{ display: 'block' }}>
                                                                    Category: {category}
                                                                </Text>
                                                            )}
                                                            {seriousnessText && (
                                                                <Text variant="muted" style={{ display: 'block', color: seriousnessColor }}>
                                                                    Seriousness: {seriousnessText}
                                                                </Text>
                                                            )}
                                                            <Text variant="muted" style={{ display: 'block' }}><SourcePractice resource={adverseEvent} /></Text>
                                                        </FlexItem>
                                                        {isAuthorizedToEdit() && (
                                                            <FlexItem>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-blue-ghost-sm"
                                                                    onClick={(event: React.MouseEvent) => editAdverseEvent(event, adverseEvent)}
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

            {selectedAdverseEvent && (
                <FhirAdverseEventDisplay adverseEvent={selectedAdverseEvent}
                                         isOpen={showDisplayModal}
                                         onClose={() => {
                                             setShowDisplayModal(false);
                                             setSelectedAdverseEvent(null);
                                         }}/>
            )}
        </div>
    );
};

export default AdverseEvents;
