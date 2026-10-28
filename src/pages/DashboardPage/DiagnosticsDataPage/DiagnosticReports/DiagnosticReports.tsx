import { useState, useEffect, useCallback } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import { useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
// `chartBar`/`calendar` still feed WordPress's <Icon> here - the separate icon sweep.
import { Plus, ChartNoAxesColumn as chartBar, Calendar as calendar } from 'lucide-react';
import { DiagnosticReport } from 'fhir/r4';
import { useDiagnosticReportServiceContext, usePatientServiceContext } from '../../../../services';
import { AppSpinner } from '../../../../components';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
import { formatDate } from '../../../../utils/dateUtils.ts';
import { useViewerIsPatient } from '../../../../hooks/useViewerIsPatient';
import { patientCacheGuard } from '../../../../utils/cacheOwner';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';

const DiagnosticReports = () => {
    const navigate = useNavigate();
    // A patient reads their results; filing a report is the lab's and the practice's.
    const viewerIsPatient = useViewerIsPatient();
    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId: diagnosticReportsOwner,
        fetchDiagnosticReportsWithPolling,
        shouldReload,
        setShouldReload,
        diagnosticReportsBundle: rawDiagnosticReportsBundle,
        diagnosticReportsList: rawDiagnosticReportsList,
        setUnsaved,
    } = useDiagnosticReportServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const diagnosticReportsGuard = patientCacheGuard(diagnosticReportsOwner, patientState?.id);
    const diagnosticReportsBundle = diagnosticReportsGuard.bundle(rawDiagnosticReportsBundle, null);
    const diagnosticReportsList = diagnosticReportsGuard.list(rawDiagnosticReportsList);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    // The record's practice context: its own reports under a named practice; the empty state speaks for the whole record.
    const practiceView = useRecordPracticeView(diagnosticReportsList, recordPracticeId);
    // A report opens on its own page, so nothing on this list is left open to close.
    useRetireOnPracticeChange(() => undefined);

    const loadData = useCallback(async () => {
        if (!patientState) {
            return;
        }

        setLoading(true);

        try {
            await fetchDiagnosticReportsWithPolling(patientState);
        } catch (error) {
            console.error('Failed to load diagnostic reports:', error);
            setError(`Could not load diagnostic reports. Try again.`);
        } finally {
            setLoading(false);

            if (shouldReload) {
                setShouldReload(false);
            }
        }
    }, [patientState, shouldReload, fetchDiagnosticReportsWithPolling, setShouldReload]);

    useEffect(() => {
        if (!diagnosticReportsBundle || shouldReload) {
            loadData();
        }

        setUnsaved(false);
    }, [loadData, diagnosticReportsBundle, shouldReload, setUnsaved]);

    const viewDiagnosticReport = (diagnosticReport: DiagnosticReport) => {
        navigate(diagnosticReport.id as string, {
            relative: 'path',
            state: {
                diagnosticReport: diagnosticReport
            }
        });
    };

    const addDiagnosticReport = () => {
        navigate('new', {
            relative: 'path',
            state: {
                diagnosticReport: null
            }
        });
    };

    const getStatusDisplay = (diagnosticReport: DiagnosticReport): { text: string, color?: string } => {
        if (!diagnosticReport) return { text: 'Unknown' };

        switch (diagnosticReport.status) {
            case 'registered':
                return { text: 'Registered', color: '#e39700' };
            case 'partial':
                return { text: 'Partial', color: '#e39700' };
            case 'preliminary':
                return { text: 'Preliminary', color: '#e39700' };
            case 'final':
                return { text: 'Final', color: '#00a32a' };
            case 'amended':
                return { text: 'Amended', color: '#4f94d4' };
            case 'corrected':
                return { text: 'Corrected', color: '#4f94d4' };
            case 'appended':
                return { text: 'Appended', color: '#4f94d4' };
            case 'cancelled':
                return { text: 'Cancelled', color: '#cc1818' };
            case 'entered-in-error':
                return { text: 'Error', color: '#cc1818' };
            case 'unknown':
                return { text: 'Unknown', color: '#757575' };
            default:
                return { text: diagnosticReport.status.charAt(0).toUpperCase() + diagnosticReport.status.slice(1).replace(/-/g, ' ') };
        }
    };

    const getCategoryDisplay = (diagnosticReport: DiagnosticReport): string => {
        if (diagnosticReport.category && diagnosticReport.category.length > 0) {
            return diagnosticReport.category.map(cat => formatFhirCodeableConcept(cat)).join(', ');
        }
        return '';
    };

    const getResultsCount = (diagnosticReport: DiagnosticReport): number => {
        return diagnosticReport.result?.length || 0;
    };

    return (
        <div>
            <Flex>
                <FlexItem>
                </FlexItem>
                {!viewerIsPatient && (
                    <FlexItem>
                        <button type="button"
                                className="btn btn-blue"
                                onClick={addDiagnosticReport}>
                            <Plus className="w-4 h-4" />
                            Add
                        </button>
                    </FlexItem>
                )}
            </Flex>
            <Spacer margin="8"/>

            <ResourceListStatus
                loading={loading}
                error={error}
                isEmpty={diagnosticReportsList.length === 0}
                /* - this page has BOTH ways of never asking: `loadData` returns early while
 `patientState` is unresolved, AND its own `loading` opens false so the first paint
 precedes the load either way. Both were reaching "No diagnostic reports found."
 The bundle answers both at once - it is undefined until a fetch has actually come
 back, so it is strictly stronger than testing `patientState` here. */
                attempted={Boolean(diagnosticReportsBundle)}
                resourceLabel="diagnostic reports"
                emptyMessage="No diagnostic reports found."
                onDismissError={() => setError(undefined)}
            />
            <>
                {loading ? (
                    <AppSpinner/>
                ) : (
                    <>
                        <RecordPracticeNote view={practiceView} />
                        {practiceView.shown.length !== 0 && (
                            <ItemGroup isBordered isSeparated isRounded size='large'>
                                {practiceView.shown.map((diagnosticReport: DiagnosticReport) => {
                                    const reportName = formatFhirCodeableConcept(diagnosticReport.code);
                                    const category = getCategoryDisplay(diagnosticReport);
                                    const { text: statusText, color: statusColor } = getStatusDisplay(diagnosticReport);
                                    const resultsCount = getResultsCount(diagnosticReport);
                                    const effectiveDate = diagnosticReport.effectiveDateTime
                                        ? formatDate(diagnosticReport.effectiveDateTime)
                                        : diagnosticReport.effectivePeriod?.start
                                            ? formatDate(diagnosticReport.effectivePeriod.start)
                                            : '';
                                    const issuedDate = diagnosticReport.issued ? formatDate(diagnosticReport.issued) : '';
                                    const displayDate = effectiveDate || issuedDate;

                                    return (
                                        <Item key={diagnosticReport.id}
                                              onClick={() => viewDiagnosticReport(diagnosticReport)}>
                                            <Flex>
                                                <FlexItem>
                                                    <Icon icon={chartBar}
                                                          size={24}
                                                          style={{ marginRight: 12 }}/>
                                                </FlexItem>
                                                <FlexBlock>
                                                    <Flex align="center" justify="space-between">
                                                        <FlexItem>
                                                            <Text style={{ fontWeight: 500 }}>
                                                                {reportName}
                                                            </Text>
                                                            {category && (
                                                                <Text variant="muted">
                                                                    {` ${category}`}
                                                                </Text>
                                                            )}
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <Flex>
                                                                {resultsCount > 0 && (
                                                                    <FlexItem style={{ marginRight: 16 }}>
                                                                        <Text>
                                                                            {resultsCount} result{resultsCount !== 1 ? 's' : ''}
                                                                        </Text>
                                                                    </FlexItem>
                                                                )}
                                                                <FlexItem>
                                                                    <Text style={{ color: statusColor }}>
                                                                        {statusText}
                                                                    </Text>
                                                                </FlexItem>
                                                            </Flex>
                                                        </FlexItem>
                                                    </Flex>
                                                    <Flex align="center" style={{ marginTop: 4 }}>
                                                        {displayDate && (
                                                            <FlexItem style={{ marginRight: 16 }}>
                                                                <Flex align="center">
                                                                    <Icon icon={calendar}
                                                                          size={16}
                                                                          style={{ marginRight: 4 }}/>
                                                                    <Text variant="muted">
                                                                        {displayDate}
                                                                    </Text>
                                                                </Flex>
                                                            </FlexItem>
                                                        )}
                                                        <FlexItem><Text variant="muted"><SourcePractice resource={diagnosticReport} /></Text></FlexItem>
                                                    </Flex>
                                                </FlexBlock>
                                            </Flex>
                                        </Item>
                                    );
                                })}
                            </ItemGroup>
                        )}
                    </>
                )}
            </>
        </div>
    );
};

export default DiagnosticReports;
