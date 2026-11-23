import React from "react";
import { Dosage, MedicationRequest } from "fhir/r4";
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
import { PrintRecord } from "../ui/print-record";
import { RecordEditedMarker } from "../FieldHistory/RecordEditedMarker";
import { Field } from "../FieldHistory/Field";
import { FieldGroup } from "../FieldHistory/FieldLayout";
import { StatusBadge } from "../ui/status";
import { medicationNameOf } from "../../utils/medicationName";
import { isFormalOrder, medicationSourcePerson } from "../../utils/medicationMeaning";
import { isFromAnotherHealthSystem } from "../../utils/personalRecordSource";
import { PersonalRecordSource } from "../ui/personal-record-source";
import { useSubjectBirthDate } from "../../services/PatientService";
import { isPlaceholderDate } from "../../utils/placeholderDate";
import { formatDateTime } from "../../utils/dateUtils";

interface FhirMedicationRequestDisplayProps {
  medicationRequest: MedicationRequest;
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  details?: React.ReactNode;
}

// What kind of order this is, in plain words; an unlisted code shows as sent.
const INTENT_WORDS: Record<string, string> = {
  order: "Prescription", "original-order": "Prescription", "reflex-order": "Prescription", "filler-order": "Prescription",
  "instance-order": "Prescription", proposal: "Proposed", plan: "Planned", option: "An option",
};

// How soon it is needed, in plain words; an unlisted code shows as sent.
const PRIORITY_WORDS: Record<string, string> = {
  routine: "Routine", urgent: "Urgent", asap: "As soon as possible", stat: "Right away",
};

// A detail row, or a section of rows, shows only when the record holds something for it.
const has = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== "";

const Row: React.FC<React.ComponentProps<typeof Field> & { when: unknown }> = ({ when, ...field }) =>
  has(when) ? <Field {...field} /> : null;

export const FhirMedicationRequestDisplay: React.FC<
  FhirMedicationRequestDisplayProps
> = ({ medicationRequest, isOpen, title, details }) => {
  const birthDate = useSubjectBirthDate(medicationRequest);
  if (!isOpen) return null;

  // / D5 - was a hand-rolled pill: a local STATUS_STYLES record of hardcoded hex pairs
  // applied as an INLINE STYLE, with the raw FHIR code as the text. Colour-only, non-token, and one
  // of twelve near-identical copies. <StatusBadge> carries the shared word plus D5's colour AND shape.
  const statusPill = <StatusBadge status={medicationRequest.status} />;
  const imported = isFromAnotherHealthSystem(medicationRequest);

  // reported[x] is polymorphic: a boolean flag or a reference to who/what reported it.
  const renderReported = (): React.ReactNode => {
    if (medicationRequest.reportedBoolean !== undefined) {
      return medicationRequest.reportedBoolean ? "Yes" : "No";
    }
    if (medicationRequest.reportedReference) {
      return (
        <FhirReferenceDisplay
          references={medicationRequest.reportedReference}
        />
      );
    }
    return undefined;
  };

  // dosage.asNeeded[x] is polymorphic: a boolean or a CodeableConcept.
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

  // substitution.allowed[x] is polymorphic: a boolean or a CodeableConcept.
  const renderSubstitutionAllowed = (): React.ReactNode => {
    if (medicationRequest.substitution?.allowedBoolean !== undefined) {
      return medicationRequest.substitution.allowedBoolean ? "Yes" : "No";
    }
    if (medicationRequest.substitution?.allowedCodeableConcept) {
      return (
        <FhirCodeableConceptDisplay
          code={medicationRequest.substitution.allowedCodeableConcept}
        />
      );
    }
    return undefined;
  };

  const dispenseRequest = medicationRequest.dispenseRequest;

  return (
    <FieldHistoryProvider>
      <FieldHistoryScope
        resourceType="MedicationRequest"
        id={medicationRequest.id}
      >
        <div className="flex min-h-0 flex-1 flex-col" data-print-region="true">
          <SheetHeader className="ak-overlay__header flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-2">
              <span className="text-secondary">
                {/* A proposal, plan or option is not a prescription, here or from another health system. */}
                {title || (isFormalOrder(medicationRequest.intent) ? "Prescription details" : "Medicine details")}
              </span>
              <RecordEditedMarker resource={medicationRequest} />
            </div>
            <ShowFieldHistoryToggle />
            <PrintRecord/>
          </SheetHeader>
          <SheetBody className="ak-overlay__body space-y-3 overflow-y-auto thin-scrollbar max-h-[calc(100vh-100px)] md:max-h-[calc(100vh-180px)] lg:max-h-[calc(100vh-60px)] py-1">
            <div className="space-y-1">
              <p className="font-bold text-lg break-words">
                {medicationNameOf(medicationRequest) ?? "No name provided"}
              </p>
            </div>
            <Tabs defaultValue="overview">
              <TabsList data-print-hidden="true" variant="line" className="mb-3">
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
              <TabsContent forceMount value="overview" className="space-y-4">
                {imported && <PersonalRecordSource resource={medicationRequest} showClinicalDetails={false} />}
                {details}
                <FieldGroup>
                  <Field label={imported ? "Status in this chart" : "Status"} value={statusPill} path="status" />
                  <Row
                    when={medicationRequest.intent}
                    label="Type"
                    value={medicationRequest.intent ? INTENT_WORDS[medicationRequest.intent] ?? medicationRequest.intent : undefined}
                    path="intent"
                  />
                  <Row
                    when={medicationRequest.statusReason}
                    label="Why the status changed"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationRequest.statusReason}
                      />
                    }
                    path="statusReason.coding[0].display"
                  />
                  <Row
                    when={medicationRequest.priorPrescription}
                    label="Replaces an earlier prescription"
                    value={
                      <FhirReferenceDisplay
                        references={medicationRequest.priorPrescription}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.category}
                    label="Medication category"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationRequest.category}
                        multiple={true}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.priority}
                    label="Priority"
                    value={
                      medicationRequest.priority
                        ? PRIORITY_WORDS[medicationRequest.priority] ?? medicationRequest.priority
                        : undefined
                    }
                    path="priority"
                  />
                  <Row
                    when={medicationRequest.courseOfTherapyType}
                    label="Course of treatment"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationRequest.courseOfTherapyType}
                      />
                    }
                    path="courseOfTherapyType.coding[0].display"
                  />
                  <Row
                    when={medicationRequest.authoredOn}
                    label="Date written"
                    value={
                      medicationRequest.authoredOn
                        ? imported && isPlaceholderDate(medicationRequest.authoredOn, birthDate)
                          ? "Not given"
                          : imported
                            ? formatDateTime(medicationRequest.authoredOn)
                            : formatDateForDisplay(medicationRequest.authoredOn)
                        : undefined
                    }
                    path="authoredOn"
                  />
                  <Row
                    when={medicationRequest.encounter}
                    label="Visit"
                    value={
                      <FhirReferenceDisplay
                        references={medicationRequest.encounter}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.detectedIssue}
                    label="Safety warning"
                    value={
                      <FhirReferenceDisplay
                        references={medicationRequest.detectedIssue}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.requester}
                    label={isFormalOrder(medicationRequest.intent) ? "Ordered by" : "Named on record"}
                    value={
                      <FhirReferenceDisplay
                        references={imported ? medicationSourcePerson(medicationRequest.requester) : medicationRequest.requester}
                      />
                    }
                  />
                  <Row
                    when={(imported ? medicationSourcePerson(medicationRequest.recorder) : medicationRequest.recorder)?.display?.trim()}
                    label="Recorded by"
                    value={
                      <FhirReferenceDisplay
                        references={imported ? medicationSourcePerson(medicationRequest.recorder) : medicationRequest.recorder}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.doNotPerform || undefined}
                    label={isFormalOrder(medicationRequest.intent) ? "Order not to use this medicine" : "Says not to use this medicine"}
                    value={
                      medicationRequest.doNotPerform !== undefined
                        ? medicationRequest.doNotPerform
                          ? "Yes"
                          : "No"
                        : undefined
                    }
                    path="doNotPerform"
                  />
                  <Row
                    when={medicationRequest.reportedBoolean ?? medicationRequest.reportedReference}
                    label={medicationRequest.reportedReference ? "Reported by" : "Reported by someone else"}
                    value={renderReported()}
                  />
                </FieldGroup>
              </TabsContent>
              <TabsContent forceMount value="dosageDetails" className="space-y-4">
                {(has(medicationRequest.reasonCode) || has(medicationRequest.reasonReference)) && (
                <div className="space-y-2">
                  <p className="text-sm font-bold">Reason</p>
                  <FieldGroup>
                    <Row
                      when={medicationRequest.reasonCode}
                      label="Why it was prescribed"
                      value={
                        <FhirCodeableConceptDisplay
                          code={medicationRequest.reasonCode}
                          multiple={true}
                        />
                      }
                    />
                    <Row
                      when={medicationRequest.reasonReference}
                      label="Records that explain the reason"
                      value={
                        <FhirReferenceDisplay
                          references={medicationRequest.reasonReference}
                        />
                      }
                    />
                  </FieldGroup>
                </div>
                )}
                <div className="space-y-3">
                  <p className="text-sm font-bold">Dosages</p>
                  {medicationRequest.dosageInstruction &&
                  medicationRequest.dosageInstruction.length > 0 ? (
                    medicationRequest.dosageInstruction.map((dos, index) => (
                      <Card key={index}>
                        <CardHeader>
                          <h5 className="text-sm font-semibold">
                            Dosage Instruction {index + 1}
                          </h5>
                        </CardHeader>
                        <CardContent className="space-y-4">
                          <div className="flex gap-2 w-full items-center">
                            <div className="space-y-2 bg-[var(--sunken)] p-2 rounded border border-[var(--line)] w-full text-center items-center justify-center">
                              <span>
                                <Clock
                                  size={16}
                                  className="text-ink-muted mx-auto"
                                />
                              </span>
                              <p className="text-xs text-ink-muted">Timing</p>
                              <p className="text-ink-strong">
                                <FhirCodeableConceptDisplay
                                  code={dos?.timing?.code}
                                />
                              </p>
                            </div>
                            <div className="space-y-2 bg-[var(--sunken)] p-2 rounded border border-[var(--line)] w-full text-center items-center justify-center">
                              <span>
                                <Syringe
                                  size={16}
                                  className="text-ink-muted mx-auto"
                                />
                              </span>
                              <p className="text-xs text-ink-muted">Route</p>
                              <p className="text-ink-strong">
                                <FhirCodeableConceptDisplay code={dos?.route} />
                              </p>
                            </div>
                            <div className="space-y-2 bg-[var(--sunken)] p-2 rounded border border-[var(--line)] w-full text-center items-center justify-center">
                              <span>
                                <Zap
                                  size={16}
                                  className="text-ink-muted mx-auto"
                                />
                              </span>
                              <p className="text-xs text-ink-muted">As Needed</p>
                              <p className="text-ink-strong font-bold">
                                {renderAsNeeded(dos)}
                              </p>
                            </div>
                          </div>
                          <FieldGroup>
                            <Row when={dos.text} label="Instructions" value={dos.text} />
                            <Row
                              when={dos.additionalInstruction}
                              label="Additional instructions"
                              value={
                                <FhirCodeableConceptDisplay
                                  code={dos.additionalInstruction}
                                  multiple={true}
                                />
                              }
                            />
                            <Row
                              when={dos.patientInstruction}
                              label="Instructions for the patient"
                              value={dos.patientInstruction}
                            />
                            <Row
                              when={dos.method}
                              label="Method"
                              value={
                                <FhirCodeableConceptDisplay code={dos.method} />
                              }
                            />
                            <Row
                              when={dos.site}
                              label="Body part"
                              value={
                                <FhirCodeableConceptDisplay code={dos.site} />
                              }
                            />
                          </FieldGroup>
                          {(has(dos.maxDosePerPeriod) || has(dos.maxDosePerAdministration) || has(dos.maxDosePerLifetime)) && (
                          <div className="space-y-2">
                            <p className="text-destructive flex gap-2 text-lg items-center">
                              <TriangleAlert size={18} /> Maximum dose
                            </p>
                            <FieldGroup>
                              <Row
                                when={dos.maxDosePerPeriod}
                                label="Per period"
                                value={
                                  <FhirRatioDisplay
                                    ratio={dos.maxDosePerPeriod}
                                  />
                                }
                              />
                              <Row
                                when={dos.maxDosePerAdministration}
                                label="Per dose"
                                value={
                                  <FhirQuantityDisplay
                                    quantity={dos.maxDosePerAdministration}
                                  />
                                }
                              />
                              <Row
                                when={dos.maxDosePerLifetime}
                                label="Lifetime"
                                value={
                                  <FhirQuantityDisplay
                                    quantity={dos.maxDosePerLifetime}
                                  />
                                }
                              />
                            </FieldGroup>
                          </div>
                          )}
                        </CardContent>
                      </Card>
                    ))
                  ) : (
                    <p className="text-sm text-secondary italic">
                      No dosage instructions recorded
                    </p>
                  )}
                </div>
                {medicationRequest.substitution && (
                <div className="space-y-2">
                  <p className="font-bold text-sm">Substitution</p>
                  <FieldGroup>
                    <Row
                      when={medicationRequest.substitution?.allowedBoolean ?? medicationRequest.substitution?.allowedCodeableConcept}
                      label="Substitute allowed"
                      value={renderSubstitutionAllowed()}
                    />
                    <Row
                      when={medicationRequest.substitution?.reason}
                      label="Substitution reason"
                      value={
                        <FhirCodeableConceptDisplay
                          code={medicationRequest.substitution?.reason}
                        />
                      }
                      path="substitution.reason.coding[0].display"
                    />
                  </FieldGroup>
                </div>
                )}
                {dispenseRequest && (
                <div className="space-y-2">
                  <p className="font-bold text-sm">
                    Pharmacy supply
                  </p>
                  <FieldGroup>
                    <Row
                      when={dispenseRequest?.quantity}
                      label="Amount to supply per dispense"
                      value={
                        <FhirQuantityDisplay
                          quantity={dispenseRequest?.quantity}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.expectedSupplyDuration}
                      label="Days supply per dispense"
                      value={
                        <FhirQuantityDisplay
                          quantity={dispenseRequest?.expectedSupplyDuration}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.dispenseInterval}
                      label="Minimum period between dispenses"
                      value={
                        <FhirQuantityDisplay
                          quantity={dispenseRequest?.dispenseInterval}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.numberOfRepeatsAllowed}
                      label="Refills"
                      value={
                        dispenseRequest?.numberOfRepeatsAllowed !== undefined
                          ? dispenseRequest.numberOfRepeatsAllowed.toString()
                          : undefined
                      }
                      path="dispenseRequest.numberOfRepeatsAllowed"
                    />
                    <Row
                      when={dispenseRequest?.validityPeriod}
                      label="Valid from and to"
                      value={
                        <FhirPeriodDisplay
                          period={dispenseRequest?.validityPeriod}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.initialFill?.quantity}
                      label="First fill quantity"
                      value={
                        <FhirQuantityDisplay
                          quantity={dispenseRequest?.initialFill?.quantity}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.initialFill?.duration}
                      label="First fill length"
                      value={
                        <FhirQuantityDisplay
                          quantity={dispenseRequest?.initialFill?.duration}
                        />
                      }
                    />
                    <Row
                      when={dispenseRequest?.performer}
                      label="Intended dispenser"
                      value={
                        <FhirReferenceDisplay
                          references={dispenseRequest?.performer}
                        />
                      }
                    />
                  </FieldGroup>
                </div>
                )}
                <FieldGroup>
                  <Row
                    when={medicationRequest.basedOn}
                    label="Based on"
                    value={
                      <FhirReferenceDisplay
                        references={medicationRequest.basedOn}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.performerType}
                    label="Type of person who should give it"
                    value={
                      <FhirCodeableConceptDisplay
                        code={medicationRequest.performerType}
                      />
                    }
                    path="performerType.coding[0].display"
                  />
                  <Row
                    when={medicationRequest.performer}
                    label="Who should give it"
                    value={
                      <FhirReferenceDisplay
                        references={imported ? medicationSourcePerson(medicationRequest.performer) : medicationRequest.performer}
                      />
                    }
                  />
                  <Row
                    when={medicationRequest.note}
                    label="Notes"
                    value={
                      <FhirAnnotationDisplay
                        annotation={medicationRequest.note}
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

export default FhirMedicationRequestDisplay;
