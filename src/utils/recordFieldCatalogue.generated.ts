/**
 * What fields each kind of record item has, so the overlay can build its form on the fly.
 *
 * GENERATED FROM THE FORMS THEMSELVES by `npm run catalogue`. Do not edit it by hand - edit the
 * form component and regenerate, because the form is what a clinician actually fills in and this
 * is only a description of it. `npm run catalogue:check` fails when the two disagree.
 *
 * `required` is read off the field, which is where the forms already carry it. A field the note
 * filled goes in the first band whether or not it is required; only a required field with nothing
 * in it goes in the second.
 */

import type { RecordField } from './composeRecordForm';
import type { ProposalKind } from './recordProposals';

/** The kinds that compose from a resource form. */
export type CataloguedKind =
    | 'allergy'
    | 'condition'
    | 'diet'
    | 'immunization'
    | 'medication'
    | 'observation'
    | 'procedure'
    | 'risk'
    | 'vision';

/**
 * The kinds a clinician can add that have no resource form to compose from.
 *
 * Both are served by their own purpose-built dialog instead. Whether the note-led flow opens those
 * prefilled or they grow a form like the rest is a design question, so the absence is stated rather
 * than filled in with a guess.
 */
export const KINDS_WITHOUT_A_FORM: readonly ProposalKind[] = [
    'referral',
    'labOrder',
];

export const RECORD_FIELD_CATALOGUE: Record<CataloguedKind, readonly RecordField[]> = {
    // src/components/FhirAllergyIntolerance/FhirAllergyIntolerance.tsx
    allergy: [
        { name: "code", label: "Allergy or Intolerance", shape: "codeableConcept", valueSet: "usCoreAllergyIntoleranceCode", required: true },
        { name: "clinicalStatus", label: "Clinical Status", shape: "codeableConcept", valueSet: "allergyIntoleranceClinical", required: true },
        { name: "verificationStatus", label: "Verification Status", shape: "codeableConcept", valueSet: "allergyIntoleranceVerification" },
        { name: "type", label: "Type", shape: "code", valueSet: "allergyIntoleranceType" },
        { name: "category", label: "Category", shape: "code", valueSet: "allergyIntoleranceCategory", list: true },
        { name: "criticality", label: "Criticality", shape: "code", valueSet: "allergyIntoleranceCriticality" },
        { name: "onsetType", label: "When allergy or intolerance was identified", shape: "choiceSelector" },
        { name: "onsetAge", label: "Age when the allergy began", shape: "quantity" },
        { name: "onsetPeriod", label: "Onset Period", shape: "unfileable" },
        { name: "onsetRange", label: "Onset Range", shape: "unfileable" },
        { name: "encounter", label: "Encounter when the allergy or intolerance was asserted", shape: "unfileable" },
        { name: "note", label: "Additional notes not captured in other fields", shape: "annotation" },
    ],
    // src/components/FhirCondition/FhirCondition.tsx
    condition: [
        { name: "code", label: "Identification of the condition, problem or diagnosis", shape: "codeableConcept", valueSet: "conditionCode", required: true },
        { name: "category", label: "Category", shape: "codeableConcept", valueSet: "conditionCategory", list: true, required: true },
        { name: "severity", label: "Subjective severity of condition", shape: "codeableConcept", valueSet: "conditionSeverity" },
        { name: "clinicalStatus", label: "Clinical Status", shape: "codeableConcept", valueSet: "conditionClinical" },
        { name: "verificationStatus", label: "Verification Status", shape: "codeableConcept", valueSet: "conditionVerStatus" },
        { name: "bodySite", label: "Anatomical location, if relevant", shape: "codeableConcept", valueSet: "bodySite", list: true },
        { name: "encounter", label: "Encounter created as part of", shape: "unfileable" },
        { name: "onsetType", label: "Estimated or actual date, date-time, or age", shape: "choiceSelector" },
        { name: "onsetAge", label: "Age when the condition began", shape: "quantity" },
        { name: "onsetPeriod", label: "Onset Period", shape: "unfileable" },
        { name: "onsetRange", label: "Onset Range", shape: "unfileable" },
        { name: "abatementType", label: "When in resolution/remission", shape: "choiceSelector" },
        { name: "abatementAge", label: "Age when the condition resolved", shape: "quantity" },
        { name: "abatementPeriod", label: "Abatement Period", shape: "unfileable" },
        { name: "abatementRange", label: "Abatement Range", shape: "unfileable" },
        { name: "note", label: "Additional information about the Condition", shape: "annotation" },
    ],
    // src/components/FhirNutritionOrder/FhirNutritionOrder.tsx
    diet: [
        { name: "status", label: "Status", shape: "code", valueSet: "requestStatus", required: true },
        { name: "intent", label: "Intent", shape: "code", valueSet: "requestIntent", required: true },
        { name: "dateTime", label: "When the nutrition order was requested", shape: "dateTime", dayAllowed: true, required: true },
        { name: "allergyIntolerance", label: "List of the patient's food and nutrition-related allergies and intolerances", shape: "unfileable", list: true },
        { name: "encounter", label: "The encounter associated with this nutrition order", shape: "unfileable" },
        { name: "oralDiet.type", label: "Type of oral diet or diet restrictions that describe what can be consumed orally", shape: "codeableConcept", valueSet: "dietType", list: true },
        { name: "oralDiet.fluidConsistencyType", label: "The required consistency of fluids and liquids provided to the patient", shape: "codeableConcept", valueSet: "consistencyType", list: true },
        { name: "enteralFormula.baseFormulaType", label: "Type of enteral or infant formula", shape: "codeableConcept", valueSet: "entformulaType" },
        { name: "enteralFormula.additiveType", label: "Type of modular component to add to the feeding", shape: "codeableConcept", valueSet: "entformulaAdditive" },
        { name: "enteralFormula.caloricDensity", label: "Caloric Density", shape: "quantity" },
        { name: "enteralFormula.routeofAdministration", label: "How the formula should enter the patient's gastrointestinal tract", shape: "codeableConcept", valueSet: "enteralRoute" },
        { name: "enteralFormula.maxVolumeToDeliver", label: "Upper limit on formula volume per unit of time", shape: "quantity" },
        { name: "foodPreferenceModifier", label: "Order-specific modifier about the type of food that should be given", shape: "codeableConcept", valueSet: "encounterDiet", list: true },
        { name: "excludeFoodModifier", label: "Order-specific modifier about the type of food that should NOT be given", shape: "codeableConcept", valueSet: "foodType", list: true },
        { name: "note", label: "Comments", shape: "annotation" },
    ],
    // src/components/FhirImmunization/FhirImmunization.tsx
    immunization: [
        { name: "vaccineCode", label: "Vaccine product administered", shape: "codeableConcept", valueSet: "usCoreVaccineCode", required: true },
        { name: "status", label: "Status", shape: "code", valueSet: "immunizationStatus", required: true },
        { name: "statusReason", label: "Reason not done", shape: "codeableConcept", valueSet: "immunizationStatusReason" },
        { name: "manufacturer", label: "Manufacturer", shape: "codeableConcept", valueSet: "mvxManufacturer" },
        { name: "occurrenceDateTime", label: "Vaccine administration date", shape: "dateTime", dayAllowed: true, required: true },
        { name: "primarySource", label: "Where this vaccine information comes from", shape: "choice", choices: [{ value: true, label: "From the person or provider who gave the vaccine" }, { value: false, label: "Reported by the patient, family or another source" }], required: true },
        { name: "reportOrigin", label: "Source of a secondarily reported record", shape: "codeableConcept", valueSet: "immunizationOrigin", onlyWhen: { name: "primarySource", equals: false } },
        { name: "encounter", label: "Encounter immunization was part of", shape: "unfileable" },
        { name: "location", label: "Where immunization occurred", shape: "unfileable" },
        { name: "site", label: "Body site vaccine was administered", shape: "codeableConcept", valueSet: "immunizationSite" },
        { name: "route", label: "How vaccine entered body", shape: "codeableConcept", valueSet: "immunizationRoute" },
        { name: "doseQuantity", label: "Dose Quantity", shape: "quantity" },
        { name: "subpotentReason", label: "Reason for being subpotent", shape: "codeableConcept", valueSet: "immunizationSubpotentReason", list: true },
        { name: "reasonCode", label: "Why immunization occurred", shape: "codeableConcept", valueSet: "immunizationReason", list: true },
        { name: "programEligibility", label: "Patient eligibility for a vaccination program", shape: "codeableConcept", valueSet: "immunizationProgramEligibility", list: true },
        { name: "fundingSource", label: "Funding source for the vaccine", shape: "codeableConcept", valueSet: "immunizationFundingSource" },
        { name: "reasonReference", label: "Why immunization occurred", shape: "unfileable" },
        { name: "note", label: "Additional immunization notes", shape: "annotation" },
    ],
    // src/components/FhirMedicationRequest/FhirMedicationRequest.tsx
    medication: [
        { name: "medicationCodeableConcept", label: "Medication to be taken", shape: "codeableConcept", valueSet: "medicationCodes", required: true },
        { name: "priorPrescription", label: "An order/prescription that is being replaced", shape: "unfileable" },
        { name: "status", label: "Status", shape: "stamped", required: true },
        { name: "statusReason", label: "Reason for current status", shape: "codeableConcept", valueSet: "medicationrequestStatusReason" },
        { name: "intent", label: "Intent", shape: "stamped", required: true },
        { name: "category", label: "Type of medication usage", shape: "codeableConcept", valueSet: "medicationrequestCategory", list: true },
        { name: "priority", label: "Priority", shape: "code", valueSet: "requestPriority" },
        { name: "courseOfTherapyType", label: "Overall pattern of medication administration", shape: "codeableConcept", valueSet: "medicationrequestCourseOfTherapy" },
        { name: "authoredOn", label: "When request was initially authored", shape: "stamped", required: true },
        { name: "requester", label: "Who/What requested the Request", shape: "stamped", required: true },
        { name: "detectedIssue", label: "Clinical issue with action", shape: "unfileable", list: true },
        { name: "encounter", label: "Encounter created as part of encounter/admission/stay", shape: "unfileable" },
        { name: "reasonCode", label: "Reason for Medication", shape: "codeableConcept", valueSet: "conditionCode", list: true },
        { name: "reasonReference", label: "Condition or observation that supports why the prescription is being written", shape: "unfileable" },
        { name: "substitution.allowedCodeableConcept", label: "Substitution Code", shape: "codeableConcept", valueSet: "actSubstanceAdminSubstitutionCode" },
        { name: "substitution.reason", label: "Substitution Reason", shape: "codeableConcept", valueSet: "substanceAdminSubstitutionReason" },
        { name: "dosageInstruction", label: "How the medication should be taken", shape: "text", required: true },
        { name: "dispenseRequest.quantity", label: "Amount of medication to supply per dispense", shape: "quantity", required: true },
        { name: "dispenseRequest.expectedSupplyDuration", label: "Number of days supply per dispense", shape: "quantity" },
        { name: "dispenseRequest.dispenseInterval", label: "Minimum period of time between dispenses", shape: "quantity" },
        { name: "dispenseRequest.numberOfRepeatsAllowed", label: "Number of refills authorized", shape: "text", required: true },
        { name: "dispenseRequest.validityPeriod", label: "Time period supply is authorized for", shape: "unfileable" },
        { name: "dispenseRequest.initialFill.quantity", label: "Initial fill quantity", shape: "quantity" },
        { name: "dispenseRequest.initialFill.duration", label: "Initial fill duration", shape: "quantity" },
        { name: "basedOn", label: "What request fulfills", shape: "unfileable" },
        { name: "performerType", label: "Desired kind of performer of the medication administration", shape: "codeableConcept", valueSet: "performerRole" },
        { name: "performer", label: "Intended performer of administration", shape: "unfileable" },
        { name: "note", label: "Information about the prescription", shape: "annotation" },
    ],
    // src/components/FhirObservation/FhirObservation.tsx
    observation: [
        { name: "status", label: "Status", shape: "code", valueSet: "observationStatus", required: true },
        { name: "code", label: "What was observed", shape: "codeableConcept", valueSet: "observationCodes", required: true },
        { name: "category", label: "Classification of type of observation", shape: "codeableConcept", valueSet: "observationCategory", list: true, required: true },
        { name: "effectiveType", label: "Clinically relevant time/time-period for observation", shape: "choiceSelector" },
        { name: "effectiveDateTime", label: "When it was taken", shape: "dateTime", required: true },
        { name: "effectivePeriod", label: "Clinically relevant period for observation", shape: "unfileable" },
        { name: "effectiveTiming", label: "When the observation applies", shape: "unfileable" },
        { name: "encounter", label: "Healthcare event during which this observation is made", shape: "unfileable" },
        { name: "valueQuantity", label: "Measured value", shape: "quantity" },
        { name: "valueCodeableConcept", label: "Coded value", shape: "unsearchable", conditional: true },
        { name: "valueRange", label: "Value Range", shape: "unfileable" },
        { name: "valueRatio", label: "Value Ratio", shape: "unfileable" },
        { name: "valuePeriod", label: "Value Period", shape: "unfileable" },
        { name: "dataAbsentReason", label: "Why the result is missing", shape: "codeableConcept", valueSet: "dataAbsentReason" },
        { name: "interpretation", label: "Interpretation", shape: "codeableConcept", valueSet: "observationInterpretation", list: true },
        { name: "bodySite", label: "Observed body part", shape: "codeableConcept", valueSet: "bodySite" },
        { name: "method", label: "Method", shape: "codeableConcept", valueSet: "observationMethods" },
        { name: "device", label: "(Measurement) Device", shape: "unfileable" },
        { name: "performer", label: "Who is responsible for the observation", shape: "unfileable", list: true },
        { name: "basedOn", label: "Fulfils plan, proposal or order", shape: "unfileable" },
        { name: "partOf", label: "Part of referenced event", shape: "unfileable" },
        { name: "note", label: "Comments about the observation", shape: "annotation" },
    ],
    // src/components/FhirProcedure/FhirProcedure.tsx
    procedure: [
        { name: "code", label: "Identification of the procedure", shape: "codeableConcept", valueSet: "procedureCode", required: true },
        { name: "category", label: "Classification of the procedure", shape: "codeableConcept", valueSet: "procedureCategory" },
        { name: "status", label: "Status", shape: "code", valueSet: "eventStatus", required: true },
        { name: "performedType", label: "When the procedure was performed", shape: "choiceSelector", required: true },
        { name: "performedDateTime", label: "Performed Date", shape: "dateTime", conditional: true, dayAllowed: true },
        { name: "performedPeriod", label: "Performed Period", shape: "unfileable" },
        { name: "performedString", label: "Performed Description", shape: "text", conditional: true },
        { name: "performedRange", label: "Performed Range", shape: "unfileable" },
        { name: "bodySite", label: "Target body sites", shape: "codeableConcept", valueSet: "bodySite", list: true },
        { name: "outcome", label: "The result of procedure", shape: "codeableConcept", valueSet: "procedureOutcome" },
        { name: "followUp", label: "Instructions for follow up", shape: "codeableConcept", valueSet: "procedureFollowup", list: true },
        { name: "encounter", label: "Encounter created as part of", shape: "unfileable" },
        { name: "location", label: "Where the procedure happened", shape: "unfileable" },
        { name: "reasonCode", label: "Coded reason procedure performed", shape: "codeableConcept", valueSet: "procedureReason", list: true },
        { name: "reasonReference", label: "The justification that the procedure was performed", shape: "unfileable", list: true },
        { name: "complication", label: "Complication following the procedure", shape: "codeableConcept", valueSet: "conditionCode", list: true },
        { name: "complicationDetail", label: "A condition that is a result of the procedure", shape: "unfileable", list: true },
        { name: "usedCode", label: "Coded items used during the procedure", shape: "codeableConcept", valueSet: "deviceKind", list: true },
        { name: "usedReference", label: "Items used during procedure", shape: "unfileable", list: true },
        { name: "basedOn", label: "A request for this procedure", shape: "unfileable" },
        { name: "partOf", label: "Part of referenced event", shape: "unfileable" },
        { name: "note", label: "Additional Notes", shape: "annotation" },
    ],
    // src/components/FhirRiskAssessment/FhirRiskAssessment.tsx
    risk: [
        { name: "status", label: "Status", shape: "code", valueSet: "observationStatus", required: true },
        { name: "performer", label: "Who did assessment?", shape: "stamped", required: true },
        { name: "occurrence", label: "When was assessment made?", shape: "choiceSelector" },
        { name: "occurrencePeriod", label: "Assessment Period", shape: "unfileable" },
        { name: "condition", label: "Condition assessed", shape: "unfileable" },
        { name: "encounter", label: "Where was assessment performed?", shape: "unfileable" },
        { name: "reasonReference", label: "Why the assessment was necessary?", shape: "unfileable" },
        { name: "note", label: "Comments on the risk assessment", shape: "annotation" },
    ],
    // src/components/FhirVisionPrescription/FhirVisionPrescription.tsx
    vision: [
        { name: "status", label: "Status", shape: "code", valueSet: "fmStatus", required: true },
        { name: "created", label: "Response creation date", shape: "dateTime", dayAllowed: true, required: true },
        { name: "dateWritten", label: "When prescription was authorized", shape: "dateTime", dayAllowed: true, required: true },
        { name: "encounter", label: "Created during encounter / admission / stay", shape: "unfileable" },
    ],
};

/**
 * Shapes a clinician is never shown, and the reason each one is absent.
 *
 * `stamped` is filled by the service: the signed-in practitioner, or the active order a
 * prescription is, written at save. Asking somebody to type these in is
 * friction, not safety. `choiceSelector` picks WHICH arm of a FHIR
 * choice is in use and is never carried by the resource at all. `unsearchable` is a coded
 * field with no value set to search - the only thing left to render would be the free-text
 * box that was ruled against, so the full form remains the way to record one.
 *
 * BOTH INCLUDE REQUIRED FIELDS, which is what makes this load-bearing rather than tidy:
 * left in the form they would sit in "Still needed" as something nobody can answer, and
 * Save could never be reached past them.
 */
const NOT_OFFERED: readonly RecordField['shape'][] = [
    'stamped', 'choiceSelector', 'unsearchable',
];

/**
 * The fields of one kind that the overlay offers, or nothing when it has no form.
 *
 * The CATALOGUE above stays complete - it describes the form. This is the subset a person
 * is asked to answer, and the difference between the two is stated rather than implied.
 */
export const fieldsForKind = (kind: ProposalKind): readonly RecordField[] | undefined =>
    RECORD_FIELD_CATALOGUE[kind as CataloguedKind]
        ?.filter((field) => !NOT_OFFERED.includes(field.shape));
