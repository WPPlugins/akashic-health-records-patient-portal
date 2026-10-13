import React, { useState, useEffect, useCallback } from 'react';
import { SearchControl } from "../ui/search-control";
import { Spinner } from "../ui/spinner";
import { Item, ItemGroup } from "../ui/item-group";
import { Truncate } from "../ui/truncate";
import { Card, CardBody, CardHeader } from '../ui/wp-card';
import { Flex, FlexItem, FlexBlock } from '../ui/flex';
import { Text } from '../ui/text';
import { Modal } from '../ui/wp-modal-shim';
import { debounce } from 'lodash';
import { ExtendedQuestionnaireItem, useQuestionnaireServiceContext, useValueSetServiceContext } from '../../services';
import { v4 as uuidv4 } from 'uuid';
import { Coding, Questionnaire } from 'fhir/r4';
import { FormProvider, useForm } from 'react-hook-form';
import QuestionnairePreview from '../../pages/DashboardPage/QuestionnairesPage/QuestionnairePage/QuestionnairePreview/QuestionnairePreview.tsx';
import { useNavigate } from 'react-router-dom';

interface LoincSearchProps {
    label: string;
    type: 'question' | 'questionnaire' | 'panel';
    onSelectItem: (item: any) => void;
    /** A panel is handed back once loaded, for the caller's own review, instead of opening the preview modal. */
    reviewPanels?: boolean;
}

interface LoincItem {
    code: string;
    text?: string;
    display?: string;
    datatype?: string;
    answerList?: any[];
    units?: any[];
}

const LoincSearch: React.FC<LoincSearchProps> = ({ label, type = 'question', onSelectItem, reviewPanels = false }) => {
    const navigate = useNavigate();
    const [searchTerm, setSearchTerm] = useState('');
    const [results, setResults] = useState<LoincItem[]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [loadingPreview, setLoadingPreview] = useState<Record<number, boolean>>({});
    const [showPreviewModal, setShowPreviewModal] = useState<boolean>(false);
    const { searchQuestions, searchQuestionnaires, getLoincPanel, fetchFromLoinc } = useValueSetServiceContext();
    const {
        transformFromFhirQuestionnaire,
        convertFromLFormsToQuestionnaire,
        convertLFormsItemsToFHIR,
        getLoincFhirType,
        convertUnitsToExtensions
    } = useQuestionnaireServiceContext();

    const methods = useForm({
        defaultValues: {}
    });

    const { reset, getValues } = methods;

    const debouncedSearch = useCallback(
        debounce(async (term: string) => {
            if (!term.trim()) {
                setResults([]);
                return;
            }

            setIsLoading(true);
            try {
                let response;
                if (type === 'questionnaire') {
                    response = await searchQuestionnaires(term);
                } else {
                    response = await searchQuestions(term, type === 'panel' ? 'panel' : 'question');
                }

                let mappedResults: LoincItem[] = [];

                if (type === 'questionnaire') {
                    mappedResults = (response[3] || []).map(([code, display]: [string, string]) => ({ code, display }));
                } else {
                    if (Array.isArray(response)) {
                        const loincNums: string[] = response[1] || [];
                        const extraFields: any = response[2] || {};
                        const descriptions: string[][] = response[3] || [];

                        loincNums.forEach((loincNum, index) => {
                            const answers = extraFields.answers ? extraFields.answers[index] : null;
                            const units = extraFields.units ? extraFields.units[index] : null;
                            const datatype = extraFields.datatype ? extraFields.datatype[index] : null;
                            const text = descriptions[index] ? descriptions[index][0] : '';

                            mappedResults.push({
                                code: loincNum,
                                text,
                                datatype: datatype || null,
                                answerList: answers || null,
                                units: units || null
                            });
                        });
                    }
                }

                setResults(mappedResults);
            } catch (error) {
                console.error('Error searching:', error);
                setResults([]);
            } finally {
                setIsLoading(false);
            }
        }, 300),
        [type, searchQuestions, searchQuestionnaires]
    );

    const handleSearchChange = (value: string) => {
        setSearchTerm(value);
        if (value.trim()) {
            debouncedSearch(value);
        } else {
            setResults([]);
        }
    };

    const preview = async (event: React.MouseEvent, index: number, code: string) => {
        event.stopPropagation();

        if (type === 'questionnaire') {
            handleQuestionnairePreview(index, code);
        } else if (type === 'panel') {
            handlePanelPreview(index, code);
        }
    };

    const handleQuestionnairePreview = async (index: number, code: string) => {
        setLoadingPreview(prev => ({ ...prev, [index]: true }));
        let questionnaire;

        try {
            questionnaire = await fetchFromLoinc(code);
        } catch (error: any) {
            console.error(error);
        } finally {
            setLoadingPreview(prev => ({ ...prev, [index]: false }));
        }

        if (!questionnaire) {
            return;
        }

        if ((questionnaire as { type?: string }).type === 'LOINC') {
            questionnaire = convertFromLFormsToQuestionnaire(questionnaire) as Questionnaire;
        }

        reset({
            id: questionnaire.id,
            ...transformFromFhirQuestionnaire(questionnaire)
        });
        setShowPreviewModal(true);
    };

    const handlePanelPreview = async (index: number, code: string) => {
        setLoadingPreview(prev => ({ ...prev, [index]: true }));
        let panel;
        let loincPanel;

        try {
            loincPanel = await getLoincPanel(code);
        } catch (error: any) {
            console.error(error);
        } finally {
            setLoadingPreview(prev => ({ ...prev, [index]: false }));
        }

        if (!loincPanel) {
            return;
        }

        panel = convertFromLFormsToPanel(loincPanel);
        panel.item?.forEach((item) => {
            item.code?.forEach((code: Coding) => {
                if (!code.system) {
                    code.system = loincPanel.codeSystem;
                }
            });
        });

        const transformed = transformFromFhirQuestionnaire(panel as Questionnaire);
        if (reviewPanels) {
            onSelectItem({ type: 'group', item: transformed.item?.[0] as ExtendedQuestionnaireItem });
            return;
        }
        reset(transformed);
        setShowPreviewModal(true);
    };

    const convertFromLFormsToPanel = (lformsData: any) => {
        const panel = {
            linkId: uuidv4(),
            text: lformsData.name,
            type: 'group',
            code: [
                {
                    system: lformsData.codeSystem || 'http://loinc.org',
                    code: lformsData.code,
                    display: lformsData.name
                }
            ],
            item: convertLFormsItemsToFHIR(lformsData.items || [])
        };

        return {
            title: lformsData.name,
            copyright: lformsData.copyrightNotice,
            item: [panel]
        };
    };

    const convertLoincQToItem = (loincItem: LoincItem) => {
        const { code, text, answerList, units, datatype } = loincItem;

        const item: any = {
            linkId: uuidv4(),
            code: [
                {
                    code,
                    system: 'http://loinc.org',
                    display: text
                }
            ],
            text: text || '',
            type: getLoincFhirType(datatype || '', units)
        };

        if (answerList && answerList.length > 0) {
            item.answerOption = answerList
                .sort((a, b) => a.SequenceNo - b.SequenceNo)
                .map(answer => ({
                    value: {
                        code: answer.AnswerStringID,
                        system: 'http://loinc.org',
                        display: answer.DisplayText,
                        score: answer.Score
                    }
                }));
        }

        if (units && units.length > 0 && ['quantity', 'integer', 'decimal'].includes(item.type)) {
            item.extension = convertUnitsToExtensions(units, item.type);
        }

        return item;
    };

    const handleSelectQuestion = (item: LoincItem) => {
        onSelectItem({
            type,
            item: convertLoincQToItem(item)
        });
    };

    const handleImport = () => {
        setShowPreviewModal(false);

        const q = getValues() as Questionnaire;

        if (type === 'panel') {
            onSelectItem({
                type: 'group',
                item: q.item?.[0] as ExtendedQuestionnaireItem
            });
        } else if (type === 'questionnaire') {
            const { id } = q;

            navigate(`../new/${id}`, {
                relative: 'path',
                state: {
                    questionnaire: null,
                    template: null
                }
            });
        }
    };

    useEffect(() => {
        return () => {
            debouncedSearch.cancel();
        };
    }, [debouncedSearch]);

    return (
        <>
            <Card style={{ maxHeight: 'calc(100% - 64px)', height: '100%', overflow: 'hidden' }}>
                <CardHeader>
                    <SearchControl
                                   className='wp-search-control'
                                   value={searchTerm}
                                   onChange={handleSearchChange}
                                   placeholder="Search"/>
                </CardHeader>
                <CardBody style={{ maxHeight: 'calc(100% - 73px)', overflowY: 'auto' }}>
                    {searchTerm.trim() ? (
                        isLoading ? (
                            <Flex justify="center" style={{ margin: 16 }}>
                                <Spinner/>
                            </Flex>
                        ) : (
                            results.length > 0 ? (
                                <ItemGroup style={{ height: '100%' }} isBordered isSeparated isRounded>
                                    {results.map((item, index) => (
                                        <Item key={index}>
                                            <Flex justify="space-between" align="center">
                                                <FlexBlock>
                                                    <Truncate numberOfLines={1}>
                                                        {type === 'questionnaire' ? item.display : item.text}
                                                    </Truncate>
                                                </FlexBlock>
                                                <FlexItem>
                                                    {type !== 'question' ? (
                                                        <button
                                                            type="button"
                                                            className={`btn btn-blue-ghost${loadingPreview[index] ? ' btn-busy' : ''}`}
                                                            onClick={(event) => preview(event, index, item.code)}
                                                            disabled={loadingPreview[index]}
                                                        >
                                                            {reviewPanels && type === 'panel' ? 'Review' : 'Preview'}
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            className="btn btn-blue-ghost"
                                                            onClick={() => handleSelectQuestion(item)}
                                                        >
                                                            Add
                                                        </button>
                                                    )}
                                                </FlexItem>
                                            </Flex>
                                        </Item>
                                    ))}
                                </ItemGroup>
                            ) : (
                                <Flex justify="center" align="center" style={{ padding: '16px 0' }}>
                                    <Text variant="muted">No results found for "{searchTerm}".</Text>
                                </Flex>
                            )
                        )
                    ) : (
                        <Flex justify="center" align="center" style={{ padding: '16px 0' }}>
                            <Text variant="muted">Type a keyword in the search bar above to find {label}.</Text>
                        </Flex>
                    )}
                </CardBody>
            </Card>

            {/* Preview Modal */}
            {showPreviewModal && (
                <Modal style={{ width: '70%', height: '90%' }}
                       title={<button type="button" className="btn btn-blue" onClick={handleImport}>Import</button>}
                       onRequestClose={() => setShowPreviewModal(false)}>
                    <FormProvider {...methods}>
                        <form>
                            <QuestionnairePreview/>
                        </form>
                    </FormProvider>
                </Modal>
            )}
        </>
    );
};

export default LoincSearch;
