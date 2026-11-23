import { useState } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import { useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
// `tag` still feeds the WordPress icon component on each row - a separate sweep.
import { Pencil, Plus, Tag as tag } from 'lucide-react';
import { EpisodeOfCare } from 'fhir/r4';
import { AppSpinner, FhirEpisodeOfCareDisplay, ScrollableTab } from '../../../../components';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import {
    useFhirEpisodeOfCareBroadcast,
    useFhirEpisodeOfCareTargetedBroadcast,
    useFhirEpisodesOfCare
} from '../../../../hooks';
import { useAuthServiceContext, useEpisodeOfCareServiceContext } from '../../../../services';

const EpisodesOfCare = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const { getEpisodeOfCareDisplay } = useEpisodeOfCareServiceContext();
    const { loading, error, clearError, episodesOfCareList, attempted } = useFhirEpisodesOfCare();
    const [selectedEpisodeOfCare, setSelectedEpisodeOfCare] = useState<EpisodeOfCare | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);

    useFhirEpisodeOfCareBroadcast();
    useFhirEpisodeOfCareTargetedBroadcast({
        episodeOfCare: selectedEpisodeOfCare || undefined,
        isOpen: showDisplayModal,
        onUpdate: (updatedEpisodeOfCare) => {
            setSelectedEpisodeOfCare(updatedEpisodeOfCare);
        },
        onDelete: () => {
            setShowDisplayModal(false);
            setSelectedEpisodeOfCare(null);
        }
    });

    const viewEpisodeOfCare = (episodeOfCare: EpisodeOfCare) => {
        setSelectedEpisodeOfCare(episodeOfCare);
        setShowDisplayModal(true);
    };

    const editEpisodeOfCare = (event: React.MouseEvent, episodeOfCare: EpisodeOfCare) => {
        event.stopPropagation();
        navigate(episodeOfCare.id as string, { relative: 'route' });
    };

    const addEpisodeOfCare = () => {
        navigate('new', { relative: 'route' });
    };

    const isAuthorizedToEdit = () => {
        return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
    };

    const getStatusDisplay = (episodeOfCare: EpisodeOfCare): { text: string, color?: string } => {
        if (!episodeOfCare) return { text: 'Unknown' };

        switch (episodeOfCare.status) {
            case 'active':
                return { text: 'Active', color: '#4CAF50' };
            case 'finished':
                return { text: 'Finished', color: '#2196F3' };
            case 'cancelled':
                return { text: 'Cancelled', color: '#F44336' };
            case 'entered-in-error':
                return { text: 'Error', color: '#FF9800' };
            case 'onhold':
                return { text: 'On Hold', color: '#FFC107' };
            case 'planned':
                return { text: 'Planned', color: '#9C27B0' };
            case 'waitlist':
                return { text: 'Waitlist', color: '#607D8B' };
            default:
                return { text: episodeOfCare.status?.charAt(0).toUpperCase() + episodeOfCare.status?.slice(1) || 'Unknown', color: '#757575' };
        }
    };

    return (
        <div>

            <Flex align="center" justify="space-between">
                <FlexBlock>
                </FlexBlock>
                
                {isAuthorizedToEdit() && (
                    <FlexItem>
                        <button
                            type="button"
                            className="btn btn-blue"
                            onClick={addEpisodeOfCare}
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
                isEmpty={episodesOfCareList.length === 0}

                /* - without this the empty message is a claim about the patient's
 record made before the server was ever asked. */
                attempted={attempted}
                resourceLabel="episodes of care"
                emptyMessage="No episodes of care found."
                onDismissError={clearError}
            />

            <>
                {loading ? (
                    <AppSpinner />
                ) : (
                    <ScrollableTab>
                        {episodesOfCareList.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {episodesOfCareList.map((episodeOfCare: EpisodeOfCare) => {
                                    const displayTitle = getEpisodeOfCareDisplay(episodeOfCare);
                                    const { text: statusText, color: statusColor } = getStatusDisplay(episodeOfCare);
                                    const diagnosisCount = episodeOfCare.diagnosis?.length || 0;

                                    return (
                                        <Item key={episodeOfCare.id}
                                              onClick={() => viewEpisodeOfCare(episodeOfCare)}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={tag}
                                                          size={24}
                                                          style={{
                                                              marginRight: 12,
                                                              color: statusColor
                                                          }}/>
                                                </FlexItem>
                                                <FlexBlock>
                                                    <Flex align="center" justify="space-between">
                                                        <FlexItem>
                                                            <Text style={{ fontWeight: 500 }}>
                                                                {displayTitle}
                                                            </Text>
                                                            {diagnosisCount > 0 && (
                                                                <Text variant="muted" style={{ display: 'block' }}>
                                                                    {diagnosisCount} diagnosis{diagnosisCount !== 1 ? 'es' : ''}
                                                                </Text>
                                                            )}
                                                        </FlexItem>
                                                        {isAuthorizedToEdit() && (
                                                            <FlexItem>
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-blue-ghost-sm"
                                                                    onClick={(event: React.MouseEvent) => editEpisodeOfCare(event, episodeOfCare)}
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

            {selectedEpisodeOfCare && (
                <FhirEpisodeOfCareDisplay
                    episodeOfCare={selectedEpisodeOfCare}
                    isOpen={showDisplayModal}
                    onClose={() => {
                        setShowDisplayModal(false);
                        setSelectedEpisodeOfCare(null);
                    }}
                />
            )}
        </div>
    );
};

export default EpisodesOfCare;
