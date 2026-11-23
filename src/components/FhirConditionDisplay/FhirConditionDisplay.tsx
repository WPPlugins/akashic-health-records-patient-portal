import React from 'react';
import type { CodeableConcept, Condition } from 'fhir/r4';
import { FhirCodeableConceptDisplay, formatFhirCodeableConcept } from '../../utils/fhirCodeableConcept';
import { FhirIdentifierDisplay } from '../../utils/fhirIdentifier';
import { FhirReferenceDisplay } from '../../utils/fhirReference';
import { FhirAnnotationDisplay } from '../../utils/fhirAnnotation';
import { FhirAgeDisplay } from '../../utils/fhirAge';
import { FhirRangeDisplay } from '../../utils/fhirRange';
import { formatDateTime } from '../../utils/dateUtils';
import { FhirPeriodDisplay } from '../../utils/fhirPeriod';
import { renderField } from '../../utils/renderField';
import { ICD10_CM_SYSTEM } from '../../utils/visitBillingDiagnosis';
import { conditionStatusText } from '../../utils/conditionStatus';
import { conditionKindWords } from '../../utils/conditionKind';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Card, CardHeader, CardContent } from '../ui/card';
import { FieldHistoryProvider, FieldHistoryScope } from '../FieldHistory/FieldHistoryProvider';
import { ShowFieldHistoryToggle } from '../FieldHistory/ShowFieldHistoryToggle';
import { RecordEditedMarker } from '../FieldHistory/RecordEditedMarker';
import type { ScopedSendRecovery } from '../../hooks/useScopedSendRecovery';
import { CorrectionRequestButton, CorrectionRequestComposer, useCorrectionRequest, type SendCorrectionRequest } from '../CorrectionRequest/CorrectionRequest';
import { FieldGroup, Section } from '../FieldHistory/FieldLayout';

const CATEGORY_WORDS = new Map([
    ['encounter-diagnosis', 'Visit diagnosis'],
    ['problem-list-item', 'Problem list'],
    ['health-concern', 'Health concern'],
]);
const detailCategoryWords = (code: string | undefined) => CATEGORY_WORDS.get(code ?? '');

function categoryLabel(category: CodeableConcept): string {
    const recorded = formatFhirCodeableConcept(category);
    const standard = conditionKindWords({ category: [category] }, detailCategoryWords);
    if (!standard || category.text?.trim()) return recorded;

    const displayCode = recorded.toLowerCase().replace(/\s+/g, '-');
    return !recorded || detailCategoryWords(displayCode) === standard ? standard : recorded;
}

// Use plain wording for known verification statuses and keep the recorded fallback.
const VERIFICATION_WORDS = new Map([
    ['confirmed', 'Confirmed'], ['provisional', 'Not yet confirmed'], ['unconfirmed', 'Not yet confirmed'],
    ['differential', 'One of several possible diagnoses'], ['refuted', 'Ruled out'], ['entered-in-error', 'Entered by mistake'],
]);
const VER_STATUS_SYSTEM = 'http://terminology.hl7.org/CodeSystem/condition-ver-status';
const verificationWords = (condition: Condition): string => {
    const code = condition.verificationStatus?.coding?.find((c) => c.system === VER_STATUS_SYSTEM)?.code;
    return VERIFICATION_WORDS.get(code ?? '') ?? conditionStatusText(condition.verificationStatus, 'verification');
};
import { SourcePractice } from '../ui/source-practice';

interface FhirConditionDisplayProps {
    condition: Condition;
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    /** Offered to a patient for a provider-authored record, which they can ask to correct but never edit. */
    onRequestCorrection?: SendCorrectionRequest;
    correctionError?: string;
    correctionRecovery?: ScopedSendRecovery;
    /** The patient's own view: the record is theirs, so who it is about and the source system's ids are left out. */
    forPatient?: boolean;
}

export const FhirConditionDisplay: React.FC<FhirConditionDisplayProps> = ({
                                                                              condition,
                                                                              isOpen,
                                                                              onClose,
                                                                              title = "Condition Details",
                                                                              onRequestCorrection,
                                                                              correctionError,
                                                                              correctionRecovery,
                                                                              forPatient = false,
                                                                          }) => {
    const renderOnsetDetails = () => {
        if (condition.onsetDateTime) {
            return formatDateTime(condition.onsetDateTime);
        }
        if (condition.onsetAge) {
            return <FhirAgeDisplay age={condition.onsetAge} />;
        }
        if (condition.onsetPeriod) {
            return <FhirPeriodDisplay period={condition.onsetPeriod} />;
        }
        if (condition.onsetRange) {
            return <FhirRangeDisplay range={condition.onsetRange} />;
        }
        if (condition.onsetString) {
            return condition.onsetString;
        }
        return '-';
    };

    const renderAbatementDetails = () => {
        if (condition.abatementDateTime) {
            return formatDateTime(condition.abatementDateTime);
        }
        if (condition.abatementAge) {
            return <FhirAgeDisplay age={condition.abatementAge} />;
        }
        if (condition.abatementPeriod) {
            return <FhirPeriodDisplay period={condition.abatementPeriod} />;
        }
        if (condition.abatementRange) {
            return <FhirRangeDisplay range={condition.abatementRange} />;
        }
        if (condition.abatementString) {
            return condition.abatementString;
        }
        if (condition.abatementBoolean === true) {
            return 'Yes';
        }
        if (condition.abatementBoolean === false) {
            return 'No';
        }
        return '-';
    };

    const renderStages = () => {
        if (!condition.stage || condition.stage.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No stages recorded
                </p>
            );
        }

        return (
            <div className="flex flex-col gap-4">
                {condition.stage.map((stage, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h5 className="text-sm font-semibold">Stage {index + 1}</h5>
                        </CardHeader>
                        <CardContent>
                            <FieldGroup>
                                {renderField('Stage type', <FhirCodeableConceptDisplay code={stage.type} />)}
                                {renderField('Stage', <FhirCodeableConceptDisplay code={stage.summary} />)}
                                {renderField('Assessment', <FhirReferenceDisplay references={stage.assessment} />)}
                            </FieldGroup>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    const renderEvidence = () => {
        if (!condition.evidence || condition.evidence.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No evidence recorded
                </p>
            );
        }

        return (
            <div className="flex flex-col gap-4">
                {condition.evidence.map((evidence, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h5 className="text-sm font-semibold">Evidence {index + 1}</h5>
                        </CardHeader>
                        <CardContent>
                            <FieldGroup>
                                {renderField('Finding or symptom', <FhirCodeableConceptDisplay code={evidence.code} multiple={true} />)}
                                {renderField('Related records', <FhirReferenceDisplay references={evidence.detail} />)}
                            </FieldGroup>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    // `condition` is frequently a forced cast over a union of resource types (several callers keep
    // one `selectedItem`/`selected.resource` and multiplex it across many `Fhir*Display` modals,
    // gating only via `isOpen`) -- it can be the wrong resource shape, or undefined, whenever
    // `isOpen` is false. This guard must run before anything below touches `condition.*` so a
    // non-Condition/absent value while closed never throws (mirrors the original `if (!isOpen)
    // return null;` that ran before WP's `<Modal>` was ever constructed).
    const correction = useCorrectionRequest(condition?.id);
    if (!isOpen) return null;
    const kind = conditionKindWords(condition, detailCategoryWords);
    const categories = condition.category?.map(categoryLabel).filter(Boolean).join(', ');
    const onset = renderOnsetDetails();
    const abatement = renderAbatementDetails();
    const billingCodes = kind === 'Visit diagnosis' && !forPatient
        ? condition.code?.coding?.filter(coding => coding.system === ICD10_CM_SYSTEM && coding.code) ?? []
        : [];

    return (
        <Dialog
            open={isOpen}
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
        >
            <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto">
                <FieldHistoryProvider>
                    <FieldHistoryScope resourceType="Condition" id={condition.id}>
                        <DialogHeader className="flex-row items-center justify-between gap-4 text-left sm:text-left">
                            <div className="flex items-center gap-2">
                                <DialogTitle>{title}</DialogTitle>
                                <RecordEditedMarker resource={condition} />
                            </div>
                            <ShowFieldHistoryToggle />
                            {onRequestCorrection && <CorrectionRequestButton request={correction} />}
                        </DialogHeader>

                        {onRequestCorrection && (
                            <CorrectionRequestComposer request={correction} onSend={onRequestCorrection} error={correctionError} idPrefix="condition" earlier={correctionRecovery} />
                        )}

                        <Card>
                            <CardHeader>
                                <h4 className="text-lg font-semibold">
                                    {condition?.code?.text || condition?.code?.coding?.[0]?.display || 'Condition'}
                                </h4>
                                <p className="text-sm text-muted-foreground">
                                    {kind ? `${condition?.resourceType} - ${kind}` : condition?.resourceType}
                                </p>
                            </CardHeader>
                        </Card>

                        <FieldGroup>
                            {renderField('Condition', <FhirCodeableConceptDisplay code={condition.code} />, 'code.coding[0].display')}
                            {billingCodes.length > 0 && renderField('ICD-10-CM billing diagnosis', (
                                <span>{billingCodes.map(coding => [coding.code, coding.display].filter(Boolean).join(' — ')).join(', ')}</span>
                            ))}
                            {categories && renderField('Category', categories)}
                            {condition.severity && renderField('Severity', <FhirCodeableConceptDisplay code={condition.severity} />, 'severity.coding[0].display')}
                            {condition.clinicalStatus && renderField('Status', <span>{conditionStatusText(condition.clinicalStatus, 'clinical')}</span>, 'clinicalStatus.coding[0].code')}
                            {condition.verificationStatus && renderField('Diagnosis status', <span>{verificationWords(condition)}</span>, 'verificationStatus.coding[0].code')}
                            {!!condition.bodySite?.length && renderField('Body part', <FhirCodeableConceptDisplay code={condition.bodySite} multiple={true} />)}
                            {!forPatient && renderField('Patient', <FhirReferenceDisplay references={condition.subject} />)}
                            {(!forPatient || condition.encounter?.display?.trim()) && renderField('Visit', <FhirReferenceDisplay references={condition.encounter} />)}
                            {condition.recordedDate && renderField('First recorded', formatDateTime(condition.recordedDate), 'recordedDate')}
                            {forPatient
                                ? renderField('Recorded at', <SourcePractice resource={condition} full />)
                                : renderField('Identifiers', <FhirIdentifierDisplay identifier={condition.identifier} />)}
                        </FieldGroup>

                        {onset !== '-' && (
                            <Section title="When did the condition begin?">
                                <FieldGroup>
                                    {renderField('Started', onset)}
                                </FieldGroup>
                            </Section>
                        )}

                        {abatement !== '-' && (
                            <Section title="When did the condition resolve?">
                                <FieldGroup>
                                    {renderField('Resolved or in remission', abatement)}
                                </FieldGroup>
                            </Section>
                        )}

                        {!!condition.stage?.length && (
                            <Section title="Stages">
                                {renderStages()}
                            </Section>
                        )}

                        {!!condition.evidence?.length && (
                            <Section title="Evidence">
                                {renderEvidence()}
                            </Section>
                        )}

                        {!!condition.note?.length && <Section title="Notes">
                            <FieldGroup>
                                {renderField('Note', <FhirAnnotationDisplay annotation={condition.note} multiple={true} />)}
                            </FieldGroup>
                        </Section>}
                    </FieldHistoryScope>
                </FieldHistoryProvider>
            </DialogContent>
        </Dialog>
    );
};

export default FhirConditionDisplay;
