import React from 'react';
import { AllergyIntolerance } from 'fhir/r4';
import { FhirCodeableConceptDisplay } from '../../utils/fhirCodeableConcept';
import { mixedAllergyName, originalAllergyWording } from '../../utils/allergyPlaceholder';
import { FhirCodeDisplay } from '../../utils/fhirCode';
import { FhirAgeDisplay } from '../../utils/fhirAge';
import { FhirPeriodDisplay } from '../../utils/fhirPeriod';
import { FhirRangeDisplay } from '../../utils/fhirRange';
import { FhirAnnotationDisplay } from '../../utils/fhirAnnotation';
import { formatDateTime } from '../../utils/dateUtils';
import { renderField } from '../../utils/renderField';
import { FhirReferenceDisplay } from '../../utils/fhirReference';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Card, CardHeader, CardContent } from '../ui/card';
import { FieldHistoryProvider, FieldHistoryScope } from '../FieldHistory/FieldHistoryProvider';
import { ShowFieldHistoryToggle } from '../FieldHistory/ShowFieldHistoryToggle';
import { RecordEditedMarker } from '../FieldHistory/RecordEditedMarker';
import { FieldGroup, Section } from '../FieldHistory/FieldLayout';
import { ArchivedNotice } from '../ArchivedNotice/ArchivedNotice';
import { codeableStatusLabel } from '../../utils/fhirStatusVocabulary';
import { ALLERGY_VERIFICATION_WORDS, standardVerificationCode } from '../../utils/allergyVerification';

const CRITICALITY_WORDS: Record<string, string> = { low: "Low", high: "High", "unable-to-assess": "Not known" };

interface FhirAllergyIntoleranceDisplayProps {
    allergyIntolerance: AllergyIntolerance;
    isOpen: boolean;
    onClose: () => void;
    title?: string;
}

export const FhirAllergyIntoleranceDisplay: React.FC<FhirAllergyIntoleranceDisplayProps> = ({
                                                                                                allergyIntolerance,
                                                                                                isOpen,
                                                                                                onClose,
                                                                                                title = "Allergy details"
                                                                                            }) => {
    const renderOnsetValue = () => {
        if (allergyIntolerance.onsetDateTime) {
            return formatDateTime(allergyIntolerance.onsetDateTime);
        }
        if (allergyIntolerance.onsetAge) {
            return <FhirAgeDisplay age={allergyIntolerance.onsetAge} />;
        }
        if (allergyIntolerance.onsetPeriod) {
            return <FhirPeriodDisplay period={allergyIntolerance.onsetPeriod} />;
        }
        if (allergyIntolerance.onsetRange) {
            return <FhirRangeDisplay range={allergyIntolerance.onsetRange} />;
        }
        if (allergyIntolerance.onsetString) {
            return allergyIntolerance.onsetString;
        }
        return '-';
    };

    const renderCategoryValue = () => {
        if (!allergyIntolerance.category || allergyIntolerance.category.length === 0) {
            return '-';
        }

        return (
            <div>
                {allergyIntolerance.category.map((cat, index) => (
                    <div key={index} style={{ marginBottom: index < allergyIntolerance.category!.length - 1 ? '4px' : '0' }}>
                        <FhirCodeDisplay code={cat} />
                    </div>
                ))}
            </div>
        );
    };

    const renderReactions = () => {
        if (!allergyIntolerance.reaction || allergyIntolerance.reaction.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No reactions recorded
                </p>
            );
        }

        return (
            <div className="space-y-4">
                {allergyIntolerance.reaction.map((reaction, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h5 className="text-sm font-semibold">Reaction {index + 1}</h5>
                        </CardHeader>
                        <CardContent>
                            <div className="bg-surface">
                                <FieldGroup>
                                    {reaction.substance && renderField("Cause", <FhirCodeableConceptDisplay code={reaction.substance} />)}
                                    {renderField("What happened", <FhirCodeableConceptDisplay code={reaction.manifestation} multiple={true} />)}
                                    {reaction.description && renderField("Description", reaction.description)}
                                    {reaction.onset && renderField("Date", formatDateTime(reaction.onset))}
                                    {reaction.severity && renderField("Severity", <FhirCodeDisplay code={reaction.severity} />)}
                                    {reaction.exposureRoute && renderField("How it got into the body", <FhirCodeableConceptDisplay code={reaction.exposureRoute} />)}
                                    {reaction.note?.length ? renderField("Notes", <FhirAnnotationDisplay annotation={reaction.note} multiple={true} />) : null}
                                </FieldGroup>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    // `allergyIntolerance` is frequently a forced cast over a union of resource types (several
    // callers keep one `selectedItem`/`selected.resource` and multiplex it across many
    // `Fhir*Display` modals, gating only via `isOpen`) -- it can be the wrong resource shape, or
    // undefined, whenever `isOpen` is false. This guard must run before anything below touches
    // `allergyIntolerance.*` so a non-AllergyIntolerance/absent value while closed never throws
    // (mirrors the original `if (!isOpen) return null;` that ran before WP's `<Modal>` was ever
    // constructed).
    if (!isOpen) return null;
    const mixedName = mixedAllergyName(allergyIntolerance);
    const verificationCode = standardVerificationCode(allergyIntolerance);
    const verificationWords = verificationCode === "confirmed" ? "Confirmed"
        : (verificationCode && ALLERGY_VERIFICATION_WORDS[verificationCode]) || <FhirCodeableConceptDisplay code={allergyIntolerance.verificationStatus} />;
    const hasOnset = Boolean(allergyIntolerance.onsetDateTime || allergyIntolerance.onsetAge || allergyIntolerance.onsetPeriod
        || allergyIntolerance.onsetRange || allergyIntolerance.onsetString);

    return (
        <Dialog
            open={isOpen}
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
        >
            <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto">
                <FieldHistoryProvider>
                    <FieldHistoryScope resourceType="AllergyIntolerance" id={allergyIntolerance.id}>
                        <DialogHeader className="flex-row items-center justify-between gap-4 text-left sm:text-left">
                            <div className="flex items-center gap-2">
                                <DialogTitle>{title}</DialogTitle>
                                <RecordEditedMarker resource={allergyIntolerance} />
                            </div>
                            <ShowFieldHistoryToggle />
                        </DialogHeader>
                        <ArchivedNotice resource={allergyIntolerance} />

                        <FieldGroup>
                            {renderField("Allergy or intolerance", mixedName ?? <FhirCodeableConceptDisplay code={allergyIntolerance.code} />, "code.coding[0].display")}
                            {renderField("Status", codeableStatusLabel(allergyIntolerance.clinicalStatus) ?? <FhirCodeableConceptDisplay code={allergyIntolerance.clinicalStatus} />, "clinicalStatus.coding[0].code")}
                            {renderField("Confirmation", verificationWords, "verificationStatus.coding[0].code")}
                            {allergyIntolerance.type && renderField("Kind", <FhirCodeDisplay code={allergyIntolerance.type} />, "type")}
                            {allergyIntolerance.category?.length ? renderField("Category", renderCategoryValue()) : null}
                            {allergyIntolerance.criticality && renderField("Risk of a serious reaction", CRITICALITY_WORDS[allergyIntolerance.criticality] ?? allergyIntolerance.criticality, "criticality")}
                            {allergyIntolerance.recordedDate && renderField("Date recorded", formatDateTime(allergyIntolerance.recordedDate), "recordedDate")}
                            {allergyIntolerance.lastOccurrence && renderField("Last reaction", formatDateTime(allergyIntolerance.lastOccurrence), "lastOccurrence")}
                        </FieldGroup>
                        {mixedName && <details>
                            <summary>Original allergy wording</summary>
                            <ul aria-label="Source wording" className="my-1 list-disc pl-5">
                                {originalAllergyWording(allergyIntolerance.code).map(wording => <li key={wording}>{wording}</li>)}
                            </ul>
                        </details>}

                        {(hasOnset || allergyIntolerance.encounter) && <Section title="When it started">
                            <FieldGroup>
                                {hasOnset && renderField("First noticed", renderOnsetValue())}
                                {allergyIntolerance.encounter && renderField("Visit", <FhirReferenceDisplay references={allergyIntolerance.encounter} />)}
                            </FieldGroup>
                        </Section>}

                        <Section title="Reactions">
                            {renderReactions()}
                        </Section>

                        {allergyIntolerance.note?.length ? <Section title="Notes">
                            <FieldGroup>
                                {renderField("Note", <FhirAnnotationDisplay annotation={allergyIntolerance.note} multiple={true} />)}
                            </FieldGroup>
                        </Section> : null}
                    </FieldHistoryScope>
                </FieldHistoryProvider>
            </DialogContent>
        </Dialog>
    );
};

export default FhirAllergyIntoleranceDisplay;
