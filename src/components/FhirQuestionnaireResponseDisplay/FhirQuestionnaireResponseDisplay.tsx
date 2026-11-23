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
import { QuestionnaireAnswers } from '../QuestionnaireAnswers/QuestionnaireAnswers';
import { changedAnswerCount } from '../../utils/changedAnswers';
import { useQuestionnaireAnswerHistory } from '../../hooks/useQuestionnaireAnswerHistory';
import { AnswerHistoryNotice } from '../QuestionnaireAnswers/AnswerHistoryNotice';
import { statusLabel } from '../../utils/fhirStatusVocabulary';
import { ANSWERS_WITHHELD_MESSAGE, answersWithheld } from '../../utils/answersWithheld';
import { useOptionalEncounterServiceContext } from '../../services/EncounterService';
import { describeEncounterForPicker } from '../../utils/encounterPickerLabel';

// A linked visit carries only its reference, so the row names it from the visit itself, and stays hidden
// when the visit cannot be read rather than saying "No name recorded".
const useVisitLabel = (visit: QuestionnaireResponse['encounter'], enabled: boolean): string | undefined => {
    const fetchEncounter = useOptionalEncounterServiceContext()?.fetchEncounter;
    const named = visit?.display?.trim();
    const id = visit?.reference?.startsWith('Encounter/') ? visit.reference.slice('Encounter/'.length) : undefined;
    const [resolved, setResolved] = useState<{ id: string; reader: typeof fetchEncounter; label: string }>();
    useEffect(() => {
        setResolved(undefined);
        if (!enabled || named || !id || !fetchEncounter) return;
        let live = true;
        fetchEncounter(id).then(
            (encounter) => { if (live) setResolved({ id, reader: fetchEncounter, label: describeEncounterForPicker(encounter) }); },
            () => undefined,
        );
        return () => { live = false; };
    }, [enabled, named, id, fetchEncounter]);
    return enabled ? named || (resolved && resolved.id === id && resolved.reader === fetchEncounter ? resolved.label : undefined) : undefined;
};

interface FhirQuestionnaireResponseDisplayProps {
    questionnaireResponse: QuestionnaireResponse;
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    /** Why a withheld response has no answers here; the role reason when not given. */
    withheldMessage?: string;
}

// Closed, it renders nothing and asks for no services, so surfaces that mount it closed need no provider.
export const FhirQuestionnaireResponseDisplay: React.FC<FhirQuestionnaireResponseDisplayProps> = (props) =>
    props.isOpen ? <QuestionnaireResponseDialog {...props} /> : null;

const QuestionnaireResponseDialog: React.FC<FhirQuestionnaireResponseDisplayProps> = ({
    questionnaireResponse,
    isOpen,
    onClose,
    title = "Form answers",
    withheldMessage = ANSWERS_WITHHELD_MESSAGE,
}) => {
    const withheld = answersWithheld(questionnaireResponse);
    const { previous, status: historyStatus, retry: retryHistory } = useQuestionnaireAnswerHistory(questionnaireResponse, !withheld);

    const changedCount = changedAnswerCount(questionnaireResponse, previous);
    const visitLabel = useVisitLabel(questionnaireResponse.encounter, !withheld);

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
                            <ShowFieldHistoryToggle showLabel="Show edit history" hideLabel="Hide edit history" />
            <PrintRecord/>
                        </DialogHeader>

                        <FieldGroup>
                            {!withheld && renderField('Patient', <FhirReferenceDisplay references={questionnaireResponse.subject} />)}
                            {renderField('Status', statusLabel(questionnaireResponse.status) ?? 'Unknown', 'status')}
                            {renderField('Date answered', formatDateTime(questionnaireResponse.authored), 'authored')}
                            {/* Only a form assigned during a visit names one; an empty row reads as a missed link. */}
                            {!withheld && visitLabel && renderField('Visit', visitLabel)}
                            {!withheld && renderField('Entered by', <FhirReferenceDisplay references={questionnaireResponse.author} />)}
                            {!withheld && renderField('Answered by', <FhirReferenceDisplay references={questionnaireResponse.source} />)}
                        </FieldGroup>

                        {withheld ? (
                            <Section title="Answers">
                                <p className="text-sm" data-testid="answers-withheld">
                                    {withheldMessage}. You can see whether and when this form was answered, but not the answers.
                                </p>
                            </Section>
                        ) : (
                        <Section title="Answers">
                            {changedCount > 0 && (
                                <p className="mb-2 text-sm" data-testid="answers-changed-count">
                                    {`${changedCount} ${changedCount === 1 ? 'answer was' : 'answers were'} changed after the form was first sent.`}
                                </p>
                            )}
                            <AnswerHistoryNotice status={historyStatus} onRetry={retryHistory} />
                            <QuestionnaireAnswers
                                response={questionnaireResponse}
                                previous={previous}
                                heading="What was sent"
                                changedOn={changedCount > 0 ? formatDateTime(questionnaireResponse.meta?.lastUpdated ?? questionnaireResponse.authored) : undefined}
                                previousOn={previous ? formatDateTime(previous.meta?.lastUpdated ?? previous.authored) : undefined}
                            />
                        </Section>
                        )}

                        {questionnaireResponse.basedOn?.length ? <Section title="Related care">
                            <FieldGroup>
                                {renderField('Care plan', <FhirReferenceDisplay references={questionnaireResponse.basedOn} />)}
                            </FieldGroup>
                        </Section> : null}

                        {questionnaireResponse.partOf?.length ? <Section title="Related test or procedure">
                            <FieldGroup>
                                {renderField('Test or procedure', <FhirReferenceDisplay references={questionnaireResponse.partOf} />)}
                            </FieldGroup>
                        </Section> : null}
                    </FieldHistoryScope>
                </FieldHistoryProvider>
            </DialogContent>
        </Dialog>
    );
};

export default FhirQuestionnaireResponseDisplay;
