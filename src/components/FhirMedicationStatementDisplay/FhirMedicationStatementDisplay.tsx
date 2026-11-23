import React from "react";
import { CodeableConcept, Dosage, MedicationStatement } from "fhir/r4";
import { SheetBody, SheetHeader } from "../ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Card, CardContent, CardHeader } from "../ui/card";
import { Clock, Syringe, TriangleAlert, Zap } from "lucide-react";
import { formatDateForDisplay } from "../../lib/utils";
import { FhirCodeableConceptDisplay } from "../../utils/fhirCodeableConcept";
import { FhirReferenceDisplay } from "../../utils/fhirReference";
import { FhirAnnotationDisplay } from "../../utils/fhirAnnotation";
import { FhirPeriodDisplay } from "../../utils/fhirPeriod";
import { FhirQuantityDisplay } from "../../utils/fhirQuantity";
import { FhirRatioDisplay } from "../../utils/fhirRatio";
import {
  FieldHistoryProvider,
  FieldHistoryScope,
} from "../FieldHistory/FieldHistoryProvider";
import { ShowFieldHistoryToggle } from "../FieldHistory/ShowFieldHistoryToggle";
import { RecordEditedMarker } from "../FieldHistory/RecordEditedMarker";
import { Field } from "../FieldHistory/Field";
import { FieldGroup } from "../FieldHistory/FieldLayout";
import { StatusBadge } from "../ui/status";
import { medicationNameOf } from "../../utils/medicationName";
import { statementSource } from "../../utils/medicationMeaning";

interface FhirMedicationStatementDisplayProps {
  medicationStatement: MedicationStatement;
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  details?: React.ReactNode;
  /** The reader is the patient this record is about, so their own report reads "You". */
  viewerIsPatient?: boolean;
}

export const FhirMedicationStatementDisplay: React.FC<
  FhirMedicationStatementDisplayProps
> = ({ medicationStatement, isOpen, title, details, viewerIsPatient = false }) => {
  if (!isOpen) return null;

  // / D5 - was a hand-rolled pill: a local STATUS_STYLES record of hardcoded hex pairs
  // applied as an INLINE STYLE, with the raw FHIR code as the text. Colour-only, non-token, and one
  // of twelve near-identical copies. <StatusBadge> carries the shared word plus D5's colour AND shape.
  const statusPill = <StatusBadge status={medicationStatement.status} />;

  // effective[x] is polymorphic: either a dateTime or a Period, never both.
  const effectiveField: { label: string; value: React.ReactNode } =
    medicationStatement.effectiveDateTime
      ? {
          label: "Date taken",
          value: formatDateForDisplay(medicationStatement.effectiveDateTime),
        }
      : medicationStatement.effectivePeriod
        ? {
            label: "Dates taken",
            value: (
              <FhirPeriodDisplay
                period={medicationStatement.effectivePeriod}
              />
            ),
          }
        : { label: "Date taken", value: undefined };

  // dosage[x].asNeeded[x] is polymorphic: a boolean or a CodeableConcept.
  const renderAsNeeded = (dosage: Dosage): React.ReactNode => {
    if (dosage.asNeededCodeableConcept) {
      return (
        <FhirCodeableConceptDisplay code={dosage.asNeededCodeableConcept} />
      );
    }
    if (dosage.asNeededBoolean !== undefined) {
      return dosage.asNeededBoolean ? "Yes" : "No";
    }
    return undefined;
  };

  const hasConcept = (concept: CodeableConcept | undefined): boolean =>
    Boolean(concept?.text || concept?.coding?.some((coding) => coding.display || coding.code));

  // A source we can read is said in words; any other keeps the linked name.
  const source = statementSource(medicationStatement);
  const reportedBy =
    source.who === "patient" ? (viewerIsPatient ? "You" : "The patient")
    : source.who === "helper" ? source.name || "A family member or caregiver"
    : source.who === "clinician" ? source.name || "A clinician"
    : <FhirReferenceDisplay references={medicationStatement.informationSource} />;

  return (
    <FieldHistoryProvider>
      <FieldHistoryScope
        resourceType="MedicationStatement"
        id={medicationStatement.id}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <SheetHeader className="ak-overlay__header flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-secondary">
                {title || "Medicine details"}
              </span>
              <RecordEditedMarker resource={medicationStatement} />
            </div>
            <ShowFieldHistoryToggle />
          </SheetHeader>
          <SheetBody className="ak-overlay__body space-y-3 overflow-y-auto thin-scrollbar max-h-[calc(100vh-100px)] md:max-h-[calc(100vh-180px)] lg:max-h-[calc(100vh-60px)] py-1">
            <div className="space-y-1">
              <p className="font-bold text-lg break-words">
                {medicationNameOf(medicationStatement) ?? "No name provided"}
              </p>
            </div>
            <Tabs defaultValue="overview">
              <TabsList variant="line" className="mb-3">
                <TabsTrigger
                  className="data-[state=active]:bg-surface data-[state=active]:border-b-[2px] data-[state=active]:border-b-primary rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                  value="overview"
                >
                  Overview
                </TabsTrigger>
                <TabsTrigger
                  className="data-[state=active]:bg-surface data-[state=active]:border-b-[2px] data-[state=active]:border-b-primary rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                  value="dosageDetails"
                >
                  How to take it
                </TabsTrigger>
              </TabsList>
              <TabsContent value="overview" className="space-y-4">
                {details}
                <FieldGroup>
                  <Field label="Status" value={statusPill} path="status" />
                  <Field
                    label="Medication category"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationStatement.category}
                      />
                    }
                    path="category.coding[0].display"
                  />
                  {medicationStatement.statusReason?.length ? (
                    <Field
                      label="Why the status changed"
                      value={
                        <FhirCodeableConceptDisplay
                          code={medicationStatement.statusReason}
                          multiple={true}
                        />
                      }
                    />
                  ) : null}
                  <Field
                    label={effectiveField.label}
                    value={effectiveField.value}
                  />
                  <Field
                    label="Date reported"
                    value={
                      medicationStatement.dateAsserted
                        ? formatDateForDisplay(medicationStatement.dateAsserted)
                        : undefined
                    }
                    path="dateAsserted"
                  />
                  <Field
                    label="Visit or care episode"
                    value={
                      <FhirReferenceDisplay
                        references={medicationStatement.context}
                      />
                    }
                  />
                  <Field
                    label="Who told us"
                    value={reportedBy}
                  />
                  <Field
                    label="Based on records"
                    value={
                      <FhirReferenceDisplay
                        references={medicationStatement.derivedFrom}
                      />
                    }
                  />
                  <Field
                    label="Reason"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationStatement.reasonCode}
                        multiple={true}
                      />
                    }
                  />
                  <Field
                    label="Records that explain the reason"
                    value={
                      <FhirReferenceDisplay
                        references={medicationStatement.reasonReference}
                      />
                    }
                  />
                </FieldGroup>
              </TabsContent>
              <TabsContent value="dosageDetails" className="space-y-4">
                <div className="space-y-3">
                  {medicationStatement.dosage &&
                  medicationStatement.dosage.length > 0 ? (
                    medicationStatement.dosage.map((dos, index, all) => {
                      const tiles = [
                        { Icon: Clock, label: "How often", value: hasConcept(dos.timing?.code) ? <FhirCodeableConceptDisplay code={dos.timing?.code} /> : undefined },
                        { Icon: Syringe, label: "How it is taken", value: hasConcept(dos.route) ? <FhirCodeableConceptDisplay code={dos.route} /> : undefined },
                        { Icon: Zap, label: "Only when needed", value: renderAsNeeded(dos) },
                      ].filter((tile) => tile.value !== undefined);
                      const rows = [
                        dos.text && <Field key="text" label="Directions" value={dos.text} />,
                        dos.additionalInstruction?.length && (
                          <Field key="extra" label="Extra directions" value={<FhirCodeableConceptDisplay code={dos.additionalInstruction} multiple={true} />} />
                        ),
                        dos.patientInstruction && <Field key="patient" label="Directions for the patient" value={dos.patientInstruction} />,
                        hasConcept(dos.method) && <Field key="method" label="How to give it" value={<FhirCodeableConceptDisplay code={dos.method} />} />,
                        hasConcept(dos.site) && <Field key="site" label="Body part" value={<FhirCodeableConceptDisplay code={dos.site} />} />,
                      ].filter(Boolean);
                      const limits = [
                        dos.maxDosePerPeriod && <Field key="period" label="In a set time" value={<FhirRatioDisplay ratio={dos.maxDosePerPeriod} />} />,
                        dos.maxDosePerAdministration && <Field key="once" label="At one time" value={<FhirQuantityDisplay quantity={dos.maxDosePerAdministration} />} />,
                        dos.maxDosePerLifetime && <Field key="lifetime" label="In a lifetime" value={<FhirQuantityDisplay quantity={dos.maxDosePerLifetime} />} />,
                      ].filter(Boolean);
                      return (
                        <Card key={index}>
                          {all.length > 1 && (
                            <CardHeader>
                              <h5 className="text-sm font-semibold">
                                Directions {index + 1}
                              </h5>
                            </CardHeader>
                          )}
                          <CardContent className="space-y-4">
                            {tiles.length > 0 && (
                              <div className="flex gap-2 w-full items-center">
                                {tiles.map(({ Icon, label, value }) => (
                                  <div key={label} className="space-y-2 bg-[var(--sunken)] p-2 rounded border border-[var(--line)] w-full text-center items-center justify-center">
                                    <span>
                                      <Icon size={16} className="text-ink-muted mx-auto" />
                                    </span>
                                    <p className="text-xs text-ink-muted">{label}</p>
                                    <p className="text-ink-strong">{value}</p>
                                  </div>
                                ))}
                              </div>
                            )}
                            {rows.length > 0 && <FieldGroup>{rows}</FieldGroup>}
                            {limits.length > 0 && (
                              <div className="space-y-2">
                                <p className="text-destructive flex gap-2 text-lg items-center">
                                  <TriangleAlert size={18} /> Do not take more than
                                </p>
                                <FieldGroup>{limits}</FieldGroup>
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      );
                    })
                  ) : (
                    <p className="text-sm text-secondary italic">
                      No directions recorded
                    </p>
                  )}
                </div>
                <FieldGroup>
                  <Field
                    label="Part of"
                    value={
                      <FhirReferenceDisplay references={medicationStatement.partOf} />
                    }
                  />
                  <Field
                    label="Based on"
                    value={
                      <FhirReferenceDisplay
                        references={medicationStatement.basedOn}
                      />
                    }
                  />
                  <Field
                    label="Notes"
                    value={
                      <FhirAnnotationDisplay
                        annotation={medicationStatement.note}
                        multiple={true}
                      />
                    }
                  />
                </FieldGroup>
              </TabsContent>
            </Tabs>
          </SheetBody>
        </div>
      </FieldHistoryScope>
    </FieldHistoryProvider>
  );
};

export default FhirMedicationStatementDisplay;
