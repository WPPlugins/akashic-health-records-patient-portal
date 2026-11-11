import React from 'react';
import { Immunization } from 'fhir/r4';
import { FhirCodeableConceptDisplay } from '../../utils/fhirCodeableConcept';
import { FhirCodeDisplay } from '../../utils/fhirCode';
import { FhirQuantityDisplay } from '../../utils/fhirQuantity';
import { FhirAnnotationDisplay } from '../../utils/fhirAnnotation';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { FhirReferenceDisplay } from '../../utils/fhirReference';
import { renderField } from '../../utils/renderField';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import { Card, CardHeader, CardContent } from '../ui/card';
import { FieldHistoryProvider, FieldHistoryScope } from '../FieldHistory/FieldHistoryProvider';
import { ShowFieldHistoryToggle } from '../FieldHistory/ShowFieldHistoryToggle';
import { PrintRecord } from '../ui/print-record';
import { RecordEditedMarker } from '../FieldHistory/RecordEditedMarker';
import { FieldGroup, Section } from '../FieldHistory/FieldLayout';

interface FhirImmunizationDisplayProps {
    immunization: Immunization;
    isOpen: boolean;
    onClose: () => void;
    title?: string;
}

export const FhirImmunizationDisplay: React.FC<FhirImmunizationDisplayProps> = ({
                                                                                    immunization,
                                                                                    isOpen,
                                                                                    onClose,
                                                                                    title = "Immunization Details"
                                                                                }) => {
    const renderDoseNumberValue = (protocol: any) => {
        if (protocol.doseNumberPositiveInt) {
            return protocol.doseNumberPositiveInt.toString();
        }
        if (protocol.doseNumberString) {
            return protocol.doseNumberString;
        }
        return '-';
    };

    const renderSeriesDosesValue = (protocol: any) => {
        if (protocol.seriesDosesPositiveInt) {
            return protocol.seriesDosesPositiveInt.toString();
        }
        if (protocol.seriesDosesString) {
            return protocol.seriesDosesString;
        }
        return '-';
    };

    const renderPerformers = () => {
        if (!immunization.performer || immunization.performer.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No performers recorded
                </p>
            );
        }

        return (
            <div className="space-y-4">
                {immunization.performer.map((performer, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h6 className="text-sm font-semibold">Performer {index + 1}</h6>
                        </CardHeader>
                        <CardContent>
                            <div className="bg-surface">
                                <FieldGroup>
                                    {renderField('Role', <FhirCodeableConceptDisplay code={performer.function} />)}
                                    {renderField('Who gave it', <FhirReferenceDisplay references={performer.actor} />)}
                                </FieldGroup>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    const renderReactions = () => {
        if (!immunization.reaction || immunization.reaction.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No reactions recorded
                </p>
            );
        }

        return (
            <div className="space-y-4">
                {immunization.reaction.map((reaction, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h6 className="text-sm font-semibold">Reaction {index + 1}</h6>
                        </CardHeader>
                        <CardContent>
                            <div className="bg-surface">
                                <FieldGroup>
                                    {renderField('Date', formatDateTime(reaction.date))}
                                    {renderField('Reaction notes', <FhirReferenceDisplay references={reaction.detail} />)}
                                    {renderField('Reported', reaction.reported === true ? 'Yes' : 'No')}
                                </FieldGroup>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    const renderProtocolApplied = () => {
        if (!immunization.protocolApplied || immunization.protocolApplied.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No protocols recorded
                </p>
            );
        }

        return (
            <div className="space-y-4">
                {immunization.protocolApplied.map((protocol, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h6 className="text-sm font-semibold">Protocol {index + 1}</h6>
                        </CardHeader>
                        <CardContent>
                            <div className="bg-surface">
                                <FieldGroup>
                                    {renderField('Vaccine series', protocol.series)}
                                    {renderField('Disease targeted', <FhirCodeableConceptDisplay code={protocol.targetDisease} multiple={true} />)}
                                    {renderField('Dose number in series', renderDoseNumberValue(protocol))}
                                    {renderField('Doses in series', renderSeriesDosesValue(protocol))}
                                    {renderField('Authority', <FhirReferenceDisplay references={protocol.authority} />)}
                                </FieldGroup>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    const renderEducation = () => {
        if (!immunization.education || immunization.education.length === 0) {
            return (
                <p className="text-sm italic text-muted-foreground">
                    No educational materials recorded
                </p>
            );
        }

        return (
            <div className="space-y-4">
                {immunization.education.map((education, index) => (
                    <Card key={index}>
                        <CardHeader>
                            <h6 className="text-sm font-semibold">Educational Material {index + 1}</h6>
                        </CardHeader>
                        <CardContent>
                            <div className="bg-surface">
                                <FieldGroup>
                                    {renderField('Material type', education.documentType)}
                                    {renderField('Link to the material', education.reference ? (
                                        <a href={education.reference} target="_blank" rel="noopener noreferrer"
                                           className="text-sky-700 underline">
                                            {education.reference}
                                        </a>
                                    ) : '-')}
                                    {renderField('Date published', formatDateTime(education.publicationDate))}
                                    {renderField('Date given to patient', formatDateTime(education.presentationDate))}
                                </FieldGroup>
                            </div>
                        </CardContent>
                    </Card>
                ))}
            </div>
        );
    };

    // `immunization` is frequently a forced cast over a union of resource types (several callers
    // keep one `selectedItem`/`selected.resource` and multiplex it across many `Fhir*Display`
    // modals, gating only via `isOpen`) -- it can be the wrong resource shape, or undefined,
    // whenever `isOpen` is false. This guard must run before anything below touches
    // `immunization.*` so a non-Immunization/absent value while closed never throws (mirrors the
    // original `if (!isOpen) return null;` that ran before WP's `<Modal>` was ever constructed).
    if (!isOpen) return null;

    return (
        <Dialog
            open={isOpen}
            onOpenChange={(next) => {
                if (!next) onClose();
            }}
        >
            <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto" data-print-region="true">
                <FieldHistoryProvider>
                    <FieldHistoryScope resourceType="Immunization" id={immunization.id}>
                        <DialogHeader className="flex-row items-center justify-between gap-4 text-left sm:text-left">
                            <div className="flex items-center gap-2">
                                <DialogTitle>{title}</DialogTitle>
                                <RecordEditedMarker resource={immunization} />
                            </div>
                            <ShowFieldHistoryToggle />
            <PrintRecord/>
                        </DialogHeader>

                        <FieldGroup>
                            {renderField('Vaccine', <FhirCodeableConceptDisplay code={immunization.vaccineCode} />, 'vaccineCode.coding[0].display')}
                            {renderField('Status', <FhirCodeDisplay code={immunization.status} />, 'status')}
                            {immunization.status === 'not-done' && renderField('Reason not done', <FhirCodeableConceptDisplay code={immunization.statusReason} />, 'statusReason.coding[0].display')}
                            {renderField('Lot number', immunization.lotNumber, 'lotNumber')}
                            {renderField('Manufacturer', immunization.manufacturer?.display || immunization.manufacturer?.identifier?.value, 'manufacturer')}
                            {renderField('Expiration date', formatDate(immunization.expirationDate), 'expirationDate')}
                            {renderField('Date given', formatDateTime(immunization.occurrenceDateTime), 'occurrenceDateTime')}
                            {renderField('Date recorded', formatDateTime(immunization.recorded), 'recorded')}
                            {renderField('Reported by the person who gave it', immunization.primarySource === true ? 'Yes' : 'No', 'primarySource')}
                            {immunization.primarySource === false && renderField('Where the report came from', <FhirCodeableConceptDisplay code={immunization.reportOrigin} />, 'reportOrigin.coding[0].display')}
                            {renderField('Visit', <FhirReferenceDisplay references={immunization.encounter} />)}
                            {renderField('Location', <FhirReferenceDisplay references={immunization.location} />)}
                        </FieldGroup>

                        <Section title="Administration">
                            <FieldGroup>
                                {renderField('Body site', <FhirCodeableConceptDisplay code={immunization.site} />, 'site.coding[0].display')}
                                {renderField('Route', <FhirCodeableConceptDisplay code={immunization.route} />, 'route.coding[0].display')}
                                {renderField('Dose amount', <FhirQuantityDisplay quantity={immunization.doseQuantity} />, 'doseQuantity.value')}
                                {renderField('Lower dose than recommended', immunization.isSubpotent === true ? 'Yes' : 'No', 'isSubpotent')}
                                {immunization.isSubpotent && renderField('Why the dose was below the recommended amount', <FhirCodeableConceptDisplay code={immunization.subpotentReason} multiple={true} />)}
                            </FieldGroup>
                        </Section>

                        <Section title="Reasons">
                            <FieldGroup>
                                {renderField('Reason', <FhirCodeableConceptDisplay code={immunization.reasonCode} multiple={true} />)}
                                {renderField('Program eligibility', <FhirCodeableConceptDisplay code={immunization.programEligibility} multiple={true} />)}
                                {renderField('Funding source', <FhirCodeableConceptDisplay code={immunization.fundingSource} />, 'fundingSource.coding[0].display')}
                                {renderField('Record that explains the reason', <FhirReferenceDisplay references={immunization.reasonReference} />)}
                            </FieldGroup>
                        </Section>

                        <Section title="Protocol followed">
                            {renderProtocolApplied()}
                        </Section>

                        <Section title="Reactions">
                            {renderReactions()}
                        </Section>

                        <Section title="Performers">
                            {renderPerformers()}
                        </Section>

                        <Section title="Education given">
                            {renderEducation()}
                        </Section>

                        <Section title="Notes">
                            <FieldGroup>
                                {renderField('Notes', <FhirAnnotationDisplay annotation={immunization.note} multiple={true} />)}
                            </FieldGroup>
                        </Section>
                    </FieldHistoryScope>
                </FieldHistoryProvider>
            </DialogContent>
        </Dialog>
    );
};

export default FhirImmunizationDisplay;
