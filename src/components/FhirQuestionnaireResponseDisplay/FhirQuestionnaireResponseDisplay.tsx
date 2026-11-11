import React, { useEffect, useState } from 'react';
import { FhirReferenceDisplay } from '../../utils/fhirReference';
import { formatDateTime } from '../../utils/dateUtils';
import { renderField } from '../../utils/renderField';
import { QuestionnaireResponse } from 'fhir/r4';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { FieldHistoryProvider, FieldHistoryScope } from '../FieldHistory/FieldHistoryProvider';
import { ShowFieldHistoryToggle } from '../FieldHistory/ShowFieldHistoryToggle';
import { PrintRecord } from '../ui/print-record';
import { RecordEditedMarker } from '../FieldHistory/RecordEditedMarker';
import { FieldGroup, Section } from '../FieldHistory/FieldLayout';
import { useQuestionnaireServiceContext } from '../../services';
import { QuestionnaireAnswers } from '../QuestionnaireAnswers/QuestionnaireAnswers';
import { changedAnswerCount, previousSentVersion } from '../../utils/changedAnswers';
import { statusLabel } from '../../utils/fhirStatusVocabulary';

interface FhirQuestionnaireResponseDisplayProps {
    questionnaireResponse: QuestionnaireResponse;
    isOpen: boolean;
    onClose: () => void;
    title?: string;
}

// Closed, it renders nothing and asks for no services, so surfaces that mount it closed need no provider.
export const FhirQuestionnaireResponseDisplay: React.FC<FhirQuestionnaireResponseDisplayProps> = (props) =>
    props.isOpen ? <QuestionnaireResponseDialog {...props} /> : null;

const QuestionnaireResponseDialog: React.FC<FhirQuestionnaireResponseDisplayProps> = ({
    questionnaireResponse,
    isOpen,
    onClose,
    title = "Form answers"
}) => {
    const { fetchQuestionnaireResponseHistory } = useQuestionnaireServiceContext();
    const [previous, setPrevious] = useState<QuestionnaireResponse | undefined>();
    const [historyFailed, setHistoryFailed] = useState(false);
    const [historyPending, setHistoryPending] = useState(false);
    const [historyAttempt, setHistoryAttempt] = useState(0);
    const responseId = questionnaireResponse?.id;
    const versionId = questionnaireResponse?.meta?.versionId;

    // The previous sent version, so each changed answer is read beside what it said before.
    useEffect(() => {
        setPrevious(undefined);
        setHistoryFailed(false);
        setHistoryPending(false);

        if (!responseId) return;

        let cancelled = false;

        fetchQuestionnaireResponseHistory(responseId, 20)
            .then((history) => {
                if (cancelled) return;
                const versions = (history.entry ?? [])
                    .map((entry) => entry.resource)
                    .filter((resource): resource is QuestionnaireResponse => Boolean(resource));

                setPrevious(previousSentVersion(versions, versionId));
            })
            .catch((error: unknown) => {
                if (cancelled) return;
                const failure = error as { status?: unknown; body?: { code?: unknown } } | null | undefined;
                if (failure?.status === 503 && failure.body?.code === 'ANSWER_HISTORY_PENDING') {
                    setHistoryPending(true);
                } else {
                    setHistoryFailed(true);
                }
            });

        return () => { cancelled = true; };
    }, [responseId, versionId, historyAttempt, fetchQuestionnaireResponseHistory]);

    const changedCount = changedAnswerCount(questionnaireResponse, previous);

    return (
        <Dialog
            open={isOpen}
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
        >
            <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto" data-print-region="true">
                <FieldHistoryProvider>
                    <FieldHistoryScope resourceType="QuestionnaireResponse" id={questionnaireResponse.id}>
                        <DialogHeader className="flex-row items-center justify-between gap-4 text-left sm:text-left">
                            <div className="flex items-center gap-2">
                                <DialogTitle>{title}</DialogTitle>
                                {changedCount > 0 && <RecordEditedMarker resource={questionnaireResponse} />}
                            </div>
                            <ShowFieldHistoryToggle />
            <PrintRecord/>
                        </DialogHeader>

                        <FieldGroup>
                            {renderField('Who the answers are about', <FhirReferenceDisplay references={questionnaireResponse.subject} />)}
                            {renderField('Status', statusLabel(questionnaireResponse.status) ?? 'Unknown', 'status')}
                            {renderField('Date answered', formatDateTime(questionnaireResponse.authored), 'authored')}
                            {renderField('Visit', <FhirReferenceDisplay references={questionnaireResponse.encounter} />)}
                            {renderField('Recorded by', <FhirReferenceDisplay references={questionnaireResponse.author} />)}
                            {renderField('Answered by', <FhirReferenceDisplay references={questionnaireResponse.source} />)}
                        </FieldGroup>

                        <Section title="Answers">
                            {changedCount > 0 && (
                                <p className="mb-2 text-sm" data-testid="answers-changed-count">
                                    {`${changedCount} ${changedCount === 1 ? 'answer was' : 'answers were'} changed after the form was first sent.`}
                                </p>
                            )}
                            {historyFailed && (
                                <p className="mb-2 text-sm" data-testid="answers-history-failed">
                                    We could not load earlier versions of these answers, so changes are not shown.
                                </p>
                            )}
                            {historyPending && (
                                <div className="mb-2 text-sm" data-testid="answers-history-pending">
                                    <p>Earlier versions are not ready yet.</p>
                                    <button type="button" className="btn btn-blue-ghost" onClick={() => setHistoryAttempt(attempt => attempt + 1)}>
                                        Try again
                                    </button>
                                </div>
                            )}
                            <QuestionnaireAnswers
                                response={questionnaireResponse}
                                previous={previous}
                                heading="What was sent"
                                changedOn={changedCount > 0 ? formatDateTime(questionnaireResponse.meta?.lastUpdated ?? questionnaireResponse.authored) : undefined}
                                previousOn={previous ? formatDateTime(previous.meta?.lastUpdated ?? previous.authored) : undefined}
                            />
                        </Section>

                        <Section title="Care plan">
                            <FieldGroup>
                                {renderField('Care plan these answers are for', <FhirReferenceDisplay references={questionnaireResponse.basedOn} />)}
                            </FieldGroup>
                        </Section>

                        <Section title="Part of">
                            <FieldGroup>
                                {renderField('Observation or procedure these answers belong to', <FhirReferenceDisplay references={questionnaireResponse.partOf} />)}
                            </FieldGroup>
                        </Section>
                    </FieldHistoryScope>
                </FieldHistoryProvider>
            </DialogContent>
        </Dialog>
    );
};

export default FhirQuestionnaireResponseDisplay;
