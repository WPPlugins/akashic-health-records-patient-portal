import { useState } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import { Link, useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
// `calendar` and `shield` still feed WordPress icon components on each row - a separate sweep.
import { Pencil, Plus, Calendar as calendar, Shield as shield } from 'lucide-react';
import { Immunization } from 'fhir/r4';
import { AppSpinner, FhirImmunizationDisplay, ScrollableTab } from '../../../../components';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
import { formatDate } from '../../../../utils/dateUtils.ts';
import { immunizationsNewestFirst } from '../../../../utils/immunizationOrder';
import {
    useFhirImmunizationBroadcast,
    useFhirImmunizations,
    useFhirImmunizationRecommendations,
    useFhirImmunizationTargetedBroadcast
} from '../../../../hooks';
import { useAuthServiceContext, useImmunizationServiceContext } from '../../../../services';
import '../medicationRecords.css';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';
import { recentVaccines } from '../../../../utils/recordHeadings';
import { doseChecksFor } from '../../../../utils/vaccineDoseCheck';
import { vaccinationsDue } from '../../../../utils/patientHealthSummary';
import { useFhirImmunizationEvaluations } from '../../../../hooks/useFhirImmunizationEvaluations';
import RecordTabs, { type RecordTab } from '../../PatientsPage/PatientPage/RecordStream/RecordTabs';
import { RecordNameFilter, matchesRecordName } from '../../../../components/RecordNameFilter/RecordNameFilter';

const VaccinesDue = () => {
    const { immunizationRecommendationsList, loading, error, freshness, incomplete } = useFhirImmunizationRecommendations();
    const practiceView = useRecordPracticeView(immunizationRecommendationsList ?? [], recordPracticeId);
    if (loading || error || freshness !== 'fresh' || incomplete) return null;

    const due = vaccinationsDue(practiceView.shown);
    return due ? (
        <p className="mb-3">
            <Link className="ak-link" to="../immunization-recommendations" relative="path">
                See vaccine recommendations ({due})
            </Link>
        </p>
    ) : null;
};

const Immunizations = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const { getImmunizationDisplay } = useImmunizationServiceContext();
    const { loading, error, clearError, immunizationsList, attempted } = useFhirImmunizations();
    const [selectedImmunization, setSelectedImmunization] = useState<Immunization | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
    // The record's practice context: its own immunizations under a named practice; the empty state speaks for the whole record.
    const practiceView = useRecordPracticeView(immunizationsList, recordPracticeId);
    useRetireOnPracticeChange(() => { setShowDisplayModal(false); setSelectedImmunization(null); });
    // The patient's page has Last 12 months and History tabs; the first counts what the Vaccines heading counts.
    const viewerIsPatientSide = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const [tab, setTab] = useState<RecordTab>('current');
    const [nameQuery, setNameQuery] = useState('');
    const searching = Boolean(nameQuery.trim());
    const { recent } = recentVaccines(practiceView.shown, Date.now());
    const older = practiceView.shown.filter((immunization) => !recent.includes(immunization));
    const listed = !viewerIsPatientSide ? practiceView.shown
        : searching ? practiceView.shown.filter(immunization => matchesRecordName(nameQuery, getImmunizationDisplay(immunization, false)))
            : tab === 'current' ? recent : older;
    // Each dose says whether a recorded check found it counts toward its series. The checks keep their own page.
    const { immunizationEvaluationsList } = useFhirImmunizationEvaluations({ autoLoad: viewerIsPatientSide });

    useFhirImmunizationBroadcast();
    useFhirImmunizationTargetedBroadcast({
        immunization: selectedImmunization || undefined,
        isOpen: showDisplayModal,
        onUpdate: (updatedImmunization) => {
            setSelectedImmunization(updatedImmunization);
        },
        onDelete: () => {
            setShowDisplayModal(false);
            setSelectedImmunization(null);
        }
    });

    const viewImmunization = (immunization: Immunization) => {
        setSelectedImmunization(immunization);
        setShowDisplayModal(true);
    };

    const editImmunization = (event: React.MouseEvent, immunization: Immunization) => {
        event.stopPropagation();
        navigate(immunization.id as string, { relative: 'path' });
    };

    const addImmunization = () => {
        navigate('new', { relative: 'path' });
    };

    const isAuthorizedToEdit = () => {
        return userRole && [USER_ROLES.PRACTITIONER].includes(userRole as string);
    };

    const getStatusDisplay = (immunization: Immunization): { text: string, color?: string } => {
        if (!immunization) return { text: 'Unknown' };

        switch (immunization.status) {
            case 'completed':
                return { text: 'Completed', color: '#00a32a' };
            case 'entered-in-error':
                return { text: 'Error', color: '#cc1818' };
            case 'not-done':
                // Not given is not a fault, so it takes no alarm colour.
                return { text: 'Not given' };
            default:
                return { text: immunization.status.charAt(0).toUpperCase() + immunization.status.slice(1).replace('-', ' ') };
        }
    };

    return (
        <div>

            {/* Only someone who can add gets this row; an empty one left a gap above the list. */}
            {isAuthorizedToEdit() && (<>
            <Flex align="center" justify="space-between">
                <FlexBlock>
                </FlexBlock>
                    <FlexItem>
                        <button
                            type="button"
                            className="btn btn-blue"
                            onClick={addImmunization}
                        >
                            <Plus />
                            Add
                        </button>
                    </FlexItem>
            </Flex>
            <Spacer margin="8"/>
            </>)}

            {viewerIsPatientSide && <VaccinesDue />}

            <ResourceListStatus
                loading={loading}
                error={error}
                isEmpty={immunizationsList.length === 0}

                /* - without this the empty message is a claim about the patient's
 record made before the server was ever asked. */
                attempted={attempted}
                resourceLabel="vaccines"
                emptyMessage="No vaccines recorded"
                onDismissError={clearError}
            />

            <>
                {loading ? (
                    <AppSpinner/>
                ) : (
                    <ScrollableTab>
                        <RecordPracticeNote view={practiceView} />
                        {viewerIsPatientSide && practiceView.shown.length !== 0 && (
                            <RecordNameFilter label="Filter vaccines by name" value={nameQuery} onChange={setNameQuery} />
                        )}
                        {viewerIsPatientSide && practiceView.shown.length !== 0 && !searching && (
                            <RecordTabs
                                tab={tab}
                                onChange={setTab}
                                label="Which vaccines to show"
                                currentLabel="Last 12 months"
                                currentCount={recent.length}
                                historyCount={older.length}
                            />
                        )}
                        {viewerIsPatientSide && listed.length === 0 && practiceView.shown.length !== 0 && (
                            <p className="text-sm text-secondary" role="status">{searching ? 'No vaccines match that name.' : tab === 'current' ? 'No vaccines in the last 12 months.' : 'No older vaccines recorded.'}</p>
                        )}
                        {listed.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {immunizationsNewestFirst(listed).map((immunization: Immunization) => {
                                    const displayTitle = getImmunizationDisplay(immunization, false);
                                    const { text: statusText, color: statusColor } = getStatusDisplay(immunization);
                                    const site = formatFhirCodeableConcept(immunization.site);
                                    const route = formatFhirCodeableConcept(immunization.route);
                                    const occurrenceDate = immunization.occurrenceDateTime ? formatDate(immunization.occurrenceDateTime) : '';
                                    const doseChecks = viewerIsPatientSide ? doseChecksFor(immunizationEvaluationsList ?? [], immunization.id) : [];

                                    return (
                                        <Item key={immunization.id}
                                              onClick={() => viewImmunization(immunization)}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={shield}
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
                                                            {(site || route) && (
                                                                <Text variant="muted" className="ahr-record-row__line">
                                                                    {site && `Site: ${site}`}
                                                                    {site && route && ' • '}
                                                                    {route && `Route: ${route}`}
                                                                </Text>
                                                            )}
                                                            {occurrenceDate && (
                                                                <Text variant="muted" className="ahr-record-row__line">
                                                                    <Icon icon={calendar}
                                                                          size={16}
                                                                          className="ahr-record-row__line-icon"/>
                                                                    {occurrenceDate}
                                                                </Text>
                                                            )}
                                                            {doseChecks.map((words) => (
                                                                <Text key={words} variant="muted" className="ahr-record-row__line">{words}</Text>
                                                            ))}
                                                            <Text variant="muted" className="ahr-record-row__line"><SourcePractice resource={immunization} /></Text>
                                                        </FlexItem>
                                                        {isAuthorizedToEdit() && (
                                                            <FlexItem className="ahr-record-row__action">
                                                                <button
                                                                    type="button"
                                                                    className="btn btn-blue-ghost-sm"
                                                                    onClick={(event: React.MouseEvent) => editImmunization(event, immunization)}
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

            {selectedImmunization && (
                <FhirImmunizationDisplay
                    immunization={selectedImmunization}
                    isOpen={showDisplayModal}
                    onClose={() => {
                        setShowDisplayModal(false);
                        setSelectedImmunization(null);
                    }}
                />
            )}
        </div>
    );
};

export default Immunizations;
