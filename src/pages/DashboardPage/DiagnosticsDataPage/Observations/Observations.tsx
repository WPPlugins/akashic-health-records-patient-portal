import { useProxyCannotAddToRecord } from '../../../../hooks/useProxyCannotAddToRecord';
import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { dayKeyOf } from "../../../../utils/patientRecordStream";
import { Observation } from "fhir/r4";
import {
  useForm,
  FormProvider,
  Controller,
  useFieldArray,
} from "react-hook-form";
import { AppSpinner, FhirObservationDisplay, LoincCodeSearch } from "../../../../components";
import {
  formatFhirCodeableConcept,
  getCodeableConceptDisplay,
} from "../../../../utils/fhirCodeableConcept.tsx";
import { formatDate, formatDateTime, formatPeriod, toLocalDateTimeInput } from "../../../../utils/dateUtils.ts";
import {
  useFhirObservationBroadcast,
  useFhirObservations,
  useFhirObservationTargetedBroadcast,
  useFhirEncounters,
  useFhirPractitioners,
  useFhirDevices,
} from "../../../../hooks";
import {
  useObservationServiceContext,
  usePatientServiceContext,
  IValueSet,
  useValueSetServiceContext,
  useAuthServiceContext,
} from "../../../../services";
import type { SelfReport } from "../../../../utils/selfReport";
import {
  Calendar,
  Clock,
  Edit,
  FileText,
  Heart,
  Plus,
  Stethoscope,
  Trash2,
  AlertCircle,
  User,
} from "lucide-react";
import { Button } from "../../../../components/ui/button.tsx";
import { Card } from "../../../../components/ui/card.tsx";
import {
  formatDateForDisplay,
  formatTimeForDisplay,
} from "../../../../lib/utils.ts";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../../../components/ui/sheet.tsx";
import { Checkbox } from "../../../../components/ui/checkbox.tsx";
import { Label } from "../../../../components/ui/label.tsx";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "../../../../components/ui/select.tsx";
import { OBSERVATION_UNIT_GROUPS, unitGroupsFor } from "./observationUnits";
import { Input } from "../../../../components/ui/input.tsx";
import { Textarea } from "../../../../components/ui/textarea.tsx";
import {
  TabsContent,
  TabsList,
  TabsTrigger,
  Tabs,
} from "../../../../components/ui/tabs.tsx";
import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { formatFhirHumanName } from "../../../../utils/fhirHumanName.tsx";
import SimpleReadingForm from "./SimpleReadingForm.tsx";
import { withObservationSite } from "../../../../utils/observationBodySite";
import {
  PATIENT_MEASUREMENTS,
  type PatientReadingInput,
} from "./patientObservationCatalog.ts";
import { relayServerFailure } from '../../../../utils/fetchFailureMessage';
import { isSaveRetired, useSaveScope, type SaveOperation } from '../../../../utils/saveOperation';
import type { StaleReason } from '../../../../hooks/useEditBaseline';
import { StaleRecordNotice } from '../../../../components/StaleRecordNotice/StaleRecordNotice';
import { EarlierSaveNotice } from '../../../../components/EarlierSaveNotice/EarlierSaveNotice';
import { operationPartiesOf, useObservationOperation, type EarlierOutcome } from '../../../../hooks/useObservationOperation';
import { OPERATION_NOT_SAVED_MESSAGE, OPERATION_REUSED_MESSAGE, OPERATION_UNAVAILABLE_MESSAGE, operationNotYetAdmitted, operationReused, operationUnconfirmed } from '../../../../utils/observationOperation';
import { RecoveryFull, RecoveryUnavailable } from '../../../../utils/messaging/sendRecovery';
import { readingName, readingsSavedSoFar } from "../../../../utils/readingSave";
import { staleReasonOf } from "../../../../utils/saveOverBaseline";
import { olderThan } from "../../../../utils/versionOrder";
import { describeEncounterForPicker } from '../../../../utils/encounterPickerLabel';
import { keepStoredCode, keepStoredInstant, keepStoredQuantity, readingTakenAt, readingWhenWords, unitChoice } from '../../../../utils/observationEdit';
import {
  bloodPressureFormStart, bloodPressureReading, clearsStoredValue, componentLabel, componentsForSave, componentValueText, componentsWithoutUnit,
  enteredNumber, hasComponentValue, isBloodPressurePanel, MEASUREMENT_CHANGE_REFUSED, numberOverOtherValue, patientPairEdit, plainReadingName, quantityText, resultValueText, smokingComponentDisplay,
} from '../../../../utils/observationPanelValue';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { isFromAnotherHealthSystem } from '../../../../utils/personalRecordSource';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';
import { SELF_REPORTED_SOURCE_WORDS, selfReportedSourceOf } from '../../../../utils/selfReportedSource';
import { laterThan } from '../../../../utils/writeThroughHold';
import { GENERIC_ENTRY_HELD_NOTE, editDropsSourceNote, releasableOriginOf } from '../../../../utils/releaseOrigin';
import { OwnEntryQuestion } from '../../../../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../../../../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../../../../utils/conditionContentClass';
import { VitalsForm } from '../../ClinicianOverviewPage/VitalsForm';
import { vitalsVisit, vitalsVisitLine } from '../../../../utils/vitalsVisit';
import { observationPractice } from '../../../../utils/observationPractice';
import { pickableInterpretations } from '../../../../utils/observationInterpretation';
import { shownUnit } from "../../../../utils/plainUnit";
import { DATE_NOT_GIVEN, datedFirst, isDateNotGiven, newestFirst } from "../../../../utils/placeholderDate";

// Observation profile options
// Picker values: the All choice and each kind never share one, whatever a kind is called.
const ALL_READING_KINDS = "all";
const readingKindValue = (kind: string): string => "kind:" + kind;
// Short names health systems use for a standard category, so the pair is named once.
const CATEGORY_ALIASES: Record<string, string> = { lab: "laboratory" };

const OBSERVATION_PROFILES = [
  { value: "none", label: "No type selected" },
  { value: "us-core-average-blood-pressure", label: "Average Blood Pressure" },
  {
    value: "us-core-care-experience-preference",
    label: "Care Experience Preference",
  },
  {
    value: "us-core-observation-adi-documentation",
    label: "Advance Directive",
  },
  {
    value: "us-core-observation-pregnancyintent",
    label: "Pregnancy Intent",
  },
  {
    value: "us-core-observation-pregnancystatus",
    label: "Pregnancy Status",
  },
  {
    value: "us-core-observation-screening-assessment",
    label: "Screening or Assessment",
  },
  {
    value: "us-core-observation-sexual-orientation",
    label: "Sexual Orientation",
  },
  { value: "us-core-smokingstatus", label: "Smoking Status" },
  {
    value: "us-core-treatment-intervention-preference",
    label: "Treatment Intervention Preference",
  },
  {
    value: "pediatric-bmi-for-age",
    label: "Pediatric BMI for Age",
  },
  {
    value: "pediatric-weight-for-height",
    label: "Pediatric Weight for Height",
  },
  { value: "us-core-blood-pressure", label: "Blood Pressure" },
  { value: "us-core-bmi", label: "BMI" },
  { value: "us-core-body-height", label: "Body Height" },
  { value: "us-core-body-temperature", label: "Body Temperature" },
  { value: "us-core-body-weight", label: "Body Weight" },
  { value: "us-core-head-circumference", label: "Head Circumference" },
  { value: "us-core-heart-rate", label: "Heart Rate" },
  { value: "us-core-respiratory-rate", label: "Respiratory Rate" },
  {
    value: "head-occipital-frontal-circumference-percentile",
    label: "Pediatric Head Occipital Frontal Circumference Percentile",
  },
];

// Hide the edit route until the role resolves; writes remain server-authorized.
export const mayOpenObservationRecord = (
    userRole: string | undefined,
    roles: { PATIENT: string; RELATED_PERSON: string },
): boolean => {
    if (!userRole) return false;
    return userRole !== roles.PATIENT && userRole !== roles.RELATED_PERSON;
};

const Observations = () => {
  const navigate = useNavigate();
  // A History row for one day of readings opens this list on that day (item 49).
  const [searchParams, setSearchParams] = useSearchParams();
  const day = searchParams.get("day") ?? undefined;
  const dayIds = searchParams.get("ids")?.split(",").filter(Boolean);
  /**
 * THE OBSERVATION BEING EDITED, and it was reading the PATIENT.
 *
 * `App.tsx` mounts this at `observations/:observationId` beneath `/dashboard/patients/:id`, so
 * `useParams().id` here is the patient - always present on a chart, never an observation. The comment
 * that used to sit on this line said "For edit mode", which is what everybody read instead of the
 * route.
 *
 * It broke two things that looked unrelated:
 * - edit-by-URL never seeded, because `observationsList.find(obs => obs.id === id)` compared an
 * observation id to a patient id and could not match;
 * - every save from a chart ran `if (id) navigate(...)`, since the patient id is always truthy.
 */
  const { observationId, encounterStateId } = useParams<{ observationId: string; encounterStateId: string }>();
  const { loading, error, refused, observationsList: listedObservations, refreshObservations } = useFhirObservations();
  const { patientState, encounterState } = usePatientServiceContext();
  // Vitals recorded while a visit is open belong to that visit.
  const vitalsEncounter = vitalsVisit(encounterState, patientState?.id, encounterStateId);
  // An own report this patient just saved, as the server admitted it, stands in for its row until the list holds that
  // version or a later one. The list's own read again is quiet and no broadcast reaches a patient with no practice, so
  // without this the old row stays open to edit at the old value and version. Kept for this patient only.
  const [savedReports, setSavedReports] = useState<{ patientId?: string; byId: Record<string, Observation> }>({ byId: {} });
  const observationsList = useMemo(() => {
    if (!savedReports.patientId || savedReports.patientId !== patientState?.id) return listedObservations;
    return listedObservations.map((listed) => {
      const saved = listed.id ? savedReports.byId[listed.id] : undefined;
      return saved && laterThan(saved, listed) ? saved : listed;
    });
  }, [listedObservations, savedReports, patientState?.id]);
  const { createObservationOnce, updateObservation, fetchObservation, recordSelfReport, editSelfReport } =
    useObservationServiceContext();
  const { fetchValueSet, valueSetUrls } = useValueSetServiceContext();
  const { userRole, USER_ROLES, currentUser, currentOrganization, wpOrganization, actingAs } = useAuthServiceContext();
  // Only the patient adding a reading about themself may make it their own report; a caregiver or a helper acting
  // for them, and every edit, keep the ordinary path.
  const patientReportsForSelf = userRole === USER_ROLES.PATIENT && !actingAs;
  // With no practice the patient's ordinary update is refused, so a patient there is offered an edit only on a reading
  // they reported themself, which has its own typed edit. At a practice the ordinary edit stands.
  const patientHasPractice = Boolean(currentOrganization?.id ?? wpOrganization?.current?.id);
  const patientMayEdit = (observation: Observation) =>
    !patientReportsForSelf || patientHasPractice || Boolean(selfReportedSourceOf(observation));
  const proxyCannotAdd = useProxyCannotAddToRecord();
  // A form opened before the helper's tier was known closes once it is known to be below full access.
  useEffect(() => {
    if (proxyCannotAdd) setOpenSheet(false);
  }, [proxyCannotAdd]);
  // Presentation only - the server still authorizes every write.
  const isSimple =
    userRole === USER_ROLES.PATIENT || userRole === USER_ROLES.RELATED_PERSON;
  // The practice a staff reader acts in: another practice's reading is read here, not changed.
  const readerOrganizationId = isSimple ? undefined : currentOrganization?.id ?? wpOrganization?.current?.id;

  // Who is recording the reading: the acting logged-in user (the patient
  // themselves, or a proxy/RelatedPerson acting for them). Used as the
  // Observation.performer so proxy entries are attributed correctly. Falls back
  // to the patient subject when the acting resource isn't resolved yet.
  const actingPerformerReference =
    currentUser?.fhir?.resourceType && currentUser?.fhir?.id
      ? `${currentUser.fhir.resourceType}/${currentUser.fhir.id}`
      : undefined;

  const [selectedObservation, setSelectedObservation] =
    useState<Observation | null>(null);
  const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
  // The record's practice context: its own readings under a named practice; the empty state speaks for the whole record.
  const practiceView = useRecordPracticeView(observationsList, recordPracticeId);
  // A day link lists the readings it names that are still on that day; any that moved or went are counted, not shown.
  const onDay = (each: Observation) => dayKeyOf(readingTakenAt(each)) === day && (!dayIds?.length || Boolean(each.id && dayIds.includes(each.id)));
  const dayMissing = day && dayIds?.length ? dayIds.length - observationsList.filter(onDay).length : 0;
  // A health system can send thousands of readings, so the list shows them in steps, newest first.
  const READINGS_STEP = 50;
  const [readingLimit, setReadingLimit] = useState(READINGS_STEP);
  // One kind of reading at a time, so a single reading is not buried under hundreds of another kind.
  const [readingKind, setReadingKind] = useState(ALL_READING_KINDS);
  useEffect(() => { setReadingLimit(READINGS_STEP); setReadingKind(ALL_READING_KINDS); }, [day, patientState?.id]);
  // A coded name can carry its code list's type in brackets, "Cigarette pack-years (observable entity)".
  // Only a coding's display is cleaned; text someone typed is shown as written.
  const CODE_TAGS = new RegExp(" [(](observable entity|finding|disorder|procedure|qualifier value|regime/therapy|situation|substance|body structure)[)]", "g");
  const codedWords = (concept?: Observation["code"]): string | undefined =>
    concept?.text || concept?.coding?.find((coding) => coding.display)?.display?.replace(CODE_TAGS, "") || undefined;
  const partWords = (component: NonNullable<Observation["component"]>[number]): string => {
    const smoking = smokingComponentDisplay(component);
    if (smoking?.measurement !== undefined) return smoking.measurement;
    const name = smoking?.label ?? codedWords(component.code) ?? "A recorded detail";
    const value = component.valueCodeableConcept ? codedWords(component.valueCodeableConcept) ?? "recorded" : componentValueText(component);
    if (value !== undefined) return name + " " + value;
    const reason = codedWords(component.dataAbsentReason);
    return reason ? name + " unavailable (" + reason + ")" : name + " not recorded";
  };
  useRetireOnPracticeChange(() => { setShowDisplayModal(false); setSelectedObservation(null); setReadingLimit(READINGS_STEP); });
  const [openSheet, setOpenSheet] = useState(false);
  // The usual unit of the test last picked from the search, kept with its code so another code shows the full list.
  const [usualUnit, setUsualUnit] = useState<{ code: string; unit: string } | undefined>();
  // Staff recording vital signs they took: the typed native route that asks where they came from.
  const [openVitals, setOpenVitals] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // An opening of the sheet that can save nothing more: refused, out of date, unconfirmed, or stopped part way. Only
  // Reload record (an edit) or closing the sheet moves on.
  const [sheetEnded, setSheetEnded] = useState<{ reason: StaleReason; message?: string }>();
  const sheetEndedRef = useRef(sheetEnded);
  sheetEndedRef.current = sheetEnded;
  const [reloading, setReloading] = useState(false);
  // Each opening of the sheet owns its saves: closing it, opening another, or another patient or person retires them,
  // so a late answer neither closes, navigates nor clears the opening that came after.
  const sheetScope = useSaveScope(patientState?.id, () => {
    setSheetEnded(undefined);
    setIsSaving(false);
    setReloading(false);
    setOpenSheet(false);
  });
  // A new reading from this sheet is one save under one operation id, checked at the next opening if never confirmed.
  const createOperation = useObservationOperation("observation-sheet", operationPartiesOf(useAuthServiceContext(), patientState?.id), useObservationServiceContext());
  const newOpening = () => {
    sheetScope.renew();
    ownEntry.clear();
    createOperation.retire();
    setSheetEnded(undefined);
    setSaveError(null);
    setIsSaving(false);
    setReloading(false);
  };
  const setSheetOpen = (open: boolean) => {
    if (!open) newOpening();
    setOpenSheet(open);
  };
  const [loadingValueSets, setLoadingValueSets] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [editingObservationId, setEditingObservationId] = useState<
    string | null
  >(null);
  // Full Observation being edited - only needed to prefill the patient/proxy
  // SimpleReadingForm; the full staff form re-derives its fields via react-hook-form's
  // `reset(formValues)` in loadObservationForEdit and doesn't need this.
  const [editingObservation, setEditingObservation] =
    useState<Observation | null>(null);
  const ownEntry = useOwnEntryAnswer(`${patientState?.id ?? ''}:${editingObservationId ?? 'new'}`, editingObservation ?? undefined, !isEditMode, OWN_ENTRY_PRODUCERS.Observation);
  // The patient's own report being changed, and where they said it came from; only that reading has the typed edit.
  const editingOwnReport = isEditMode && patientReportsForSelf ? selfReportedSourceOf(editingObservation ?? undefined) : undefined;
  const [observationStatus, setObservationStatus] = useState<IValueSet[]>([]);
  const [observationCategory, setObservationCategory] = useState<IValueSet[]>(
    [],
  );
  const [observationInterpretation, setObservationInterpretation] = useState<
    IValueSet[]
  >([]);

  const methods = useForm<any>({
    defaultValues: {
      observationProfile: "none",
      status: "final",
      category: [],
      code: {
        coding: [{ system: "http://loinc.org", code: "", display: "" }],
        text: "",
      },
      effectiveType: "dateTime",
      effectiveDateTime: toLocalDateTimeInput(new Date()),
      effectivePeriod: { start: "", end: "" },
      effectiveTiming: null,
      issued: toLocalDateTimeInput(new Date()),
      encounter: null,
      valueType: "quantity",
      valueQuantity: {
        value: "",
        unit: "",
        system: "http://unitsofmeasure.org",
        code: "",
      },
      valueCodeableConcept: null,
      valueString: "",
      valueBoolean: false,
      valueInteger: 0,
      valueRange: null,
      valueRatio: null,
      valueTime: "",
      valueDateTime: "",
      valuePeriod: null,
      dataAbsentReason: null,
      interpretation: [],
      note: [],
      bodySite: null,
      method: null,
      device: null,
      component: [],
      performer: [],
      basedOn: [],
      partOf: [],
    },
  });

  const {
    control,
    handleSubmit,
    watch,
    reset,
    setValue,
    getValues,
    clearErrors,
    formState: { errors },
  } = methods;

  const componentFieldArray = useFieldArray({ control, name: "component" });
  const performerFieldArray = useFieldArray({ control, name: "performer" });
  const basedOnFieldArray = useFieldArray({ control, name: "basedOn" });
  const partOfFieldArray = useFieldArray({ control, name: "partOf" });
  const noteFieldArray = useFieldArray({ control, name: "note" });

  const effectiveType = watch("effectiveType");
  const valueType = watch("valueType");
  const observationProfile = watch("observationProfile");

  // A new Blood Pressure reading starts as the panel and its two halves; anything already entered stays.
  useEffect(() => {
    if (isEditMode || observationProfile !== "us-core-blood-pressure") return;
    const start = bloodPressureFormStart();
    if (!getValues("code.coding.0.code")) setValue("code", start.code, { shouldDirty: true });
    if ((getValues("component") ?? []).length === 0) {
      setValue("valueQuantity.value", "");
      start.halves.forEach((half) => componentFieldArray.append({ id: crypto.randomUUID(), ...half, interpretation: [], isMissing: false }));
    }
    // componentFieldArray is a new object each render; the profile is what this answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [observationProfile, isEditMode]);

  useEffect(() => {
    const loadValueSets = async () => {
      setLoadingValueSets(true);
      try {
        const [
          observationStatusValueSet,
          observationCategoryValueSet,
          observationInterpretationValueSet,
        ] = await Promise.all([
          fetchValueSet(valueSetUrls.observationStatus),
          fetchValueSet(valueSetUrls.observationCategory),
          fetchValueSet(valueSetUrls.observationInterpretation),
        ]);

        setObservationStatus(observationStatusValueSet);
        setObservationCategory(observationCategoryValueSet);
        setObservationInterpretation(pickableInterpretations(observationInterpretationValueSet));
      } catch (err) {
        console.error("Error loading value sets:", err);
      } finally {
        setLoadingValueSets(false);
      }
    };

    void loadValueSets();
  }, [fetchValueSet, valueSetUrls]);

  const { encountersList } = useFhirEncounters();
  const { practitionersList } = useFhirPractitioners();
  const { devicesList } = useFhirDevices();

  // Load observation for editing. A newer copy of the one already open refills an untouched form only: the
  // typing stays, and Save, made on the version opened, is refused if it changed.
  const editFormDirty = useRef(false);
  editFormDirty.current = methods.formState.isDirty;
  useEffect(() => {
    if (proxyCannotAdd) return;
    if (observationId && observationsList.length > 0) {
      const observation = observationsList.find((obs) => obs.id === observationId);
      // An ended opening is not refilled either: Reload record is the way on.
      const sameOpening = editingObservationId === observation?.id;
      if (observation && !(sameOpening && (editFormDirty.current || sheetEndedRef.current))) {
        loadObservationForEdit(observation);
      }
    }
  }, [observationId, observationsList, proxyCannotAdd]);

  const loadObservationForEdit = (observation: Observation) => {
    setIsEditMode(true);
    setEditingObservationId(observation.id!);
    setEditingObservation(observation);

    // Map FHIR Observation to form values
    const formValues: any = {
      observationProfile:
        observation.meta?.profile?.[0]?.split("/").pop() || "none",
      status: observation.status || "final",
      category: observation.category || [],
      code: observation.code || {
        coding: [{ system: "http://loinc.org", code: "", display: "" }],
        text: "",
      },
      effectiveType: observation.effectiveDateTime
        ? "dateTime"
        : observation.effectivePeriod
        ? "period"
        : observation.effectiveTiming
        ? "timing"
        : "dateTime",
      effectiveDateTime: observation.effectiveDateTime
        ? toLocalDateTimeInput(new Date(observation.effectiveDateTime))
        : toLocalDateTimeInput(new Date()),
      effectivePeriod: observation.effectivePeriod
        ? {
            start: observation.effectivePeriod.start
              ? toLocalDateTimeInput(new Date(observation.effectivePeriod.start))
              : "",
            end: observation.effectivePeriod.end
              ? toLocalDateTimeInput(new Date(observation.effectivePeriod.end))
              : "",
          }
        : { start: "", end: "" },
      effectiveTiming: observation.effectiveTiming || null,
      issued: observation.issued
        ? toLocalDateTimeInput(new Date(observation.issued))
        : "",
      encounter: observation.encounter || null,
      valueType: observation.valueQuantity
        ? "quantity"
        : observation.valueCodeableConcept
        ? "codeableConcept"
        : observation.valueString
        ? "string"
        : observation.valueBoolean !== undefined
        ? "boolean"
        : observation.valueInteger !== undefined
        ? "integer"
        : observation.valueRange
        ? "range"
        : observation.valueRatio
        ? "ratio"
        : observation.valueTime
        ? "time"
        : observation.valueDateTime
        ? "dateTime"
        : observation.valuePeriod
        ? "period"
        : "quantity",
      valueQuantity: observation.valueQuantity ? { ...observation.valueQuantity, unit: unitChoice(observation.valueQuantity) } : {
        value: "",
        unit: "",
        system: "http://unitsofmeasure.org",
        code: "",
      },
      valueCodeableConcept: observation.valueCodeableConcept || null,
      valueString: observation.valueString || "",
      valueBoolean: observation.valueBoolean || false,
      valueInteger: observation.valueInteger || 0,
      valueRange: observation.valueRange || null,
      valueRatio: observation.valueRatio || null,
      valueTime: observation.valueTime || "",
      valueDateTime: observation.valueDateTime
        ? observation.valueDateTime.slice(0, 16)
        : "",
      valuePeriod: observation.valuePeriod || null,
      dataAbsentReason: observation.dataAbsentReason || null,
      interpretation: observation.interpretation || [],
      bodySite: observation.bodySite || null,
      method: observation.method || null,
      device: observation.device || null,
      note: observation.note || [],
    };

    // Handle components
    if (observation.component && observation.component.length > 0) {
      formValues.component = observation.component.map((comp, storedIndex) => ({
        id: crypto.randomUUID(),
        storedIndex,
        code: comp.code || {
          coding: [{ system: "http://loinc.org", code: "", display: "" }],
          text: "",
        },
        valueType: comp.valueQuantity
          ? "quantity"
          : comp.valueCodeableConcept
          ? "codeableConcept"
          : "quantity",
        valueQuantity: comp.valueQuantity ? { ...comp.valueQuantity, unit: unitChoice(comp.valueQuantity) } : {
          value: "",
          unit: "",
          system: "http://unitsofmeasure.org",
          code: "",
        },
        valueCodeableConcept: comp.valueCodeableConcept || null,
        valueString: comp.valueString || "",
        valueBoolean: comp.valueBoolean || false,
        valueInteger: comp.valueInteger || 0,
        valueRange: comp.valueRange || null,
        valueRatio: comp.valueRatio || null,
        valueTime: comp.valueTime || "",
        valueDateTime: comp.valueDateTime || "",
        valuePeriod: comp.valuePeriod || null,
        dataAbsentReason: comp.dataAbsentReason || null,
        interpretation: comp.interpretation || [],
        isMissing:
          !comp.valueQuantity &&
          !comp.valueCodeableConcept &&
          !comp.valueString &&
          comp.valueBoolean === undefined &&
          comp.valueInteger === undefined,
      }));
    }

    // Handle performers
    if (observation.performer && observation.performer.length > 0) {
      formValues.performer = observation.performer.map((performer) => ({
        reference: {
          reference: performer.reference,
          display: performer.display || "",
        },
        referenceType: "Practitioner",
      }));
    }

    // Handle basedOn
    if (observation.basedOn && observation.basedOn.length > 0) {
      formValues.basedOn = observation.basedOn.map((basedOn) => ({
        reference: {
          reference: basedOn.reference,
          display: basedOn.display || "",
        },
        referenceType: basedOn.type || "CarePlan",
      }));
    }

    // Handle partOf
    if (observation.partOf && observation.partOf.length > 0) {
      formValues.partOf = observation.partOf.map((partOf) => ({
        reference: {
          reference: partOf.reference,
          display: partOf.display || "",
        },
        referenceType: partOf.type || "Procedure",
      }));
    }

    reset(formValues);
    setOpenSheet(true);
  };

  // Empties a reading's unit without validating it, so a changed concept asks for its own unit and shows no error yet;
  // Save still refuses a number with no unit.
  const clearUnit = (quantity: "valueQuantity" | `component.${number}.valueQuantity`) => {
    setValue(`${quantity}.unit`, "", { shouldValidate: false });
    setValue(`${quantity}.code`, "", { shouldValidate: false });
    clearErrors(`${quantity}.unit`);
  };

  const handleAddComponent = () => {
    componentFieldArray.append({
      id: crypto.randomUUID(),
      code: {
        coding: [{ system: "http://loinc.org", code: "", display: "" }],
        text: "",
      },
      valueType: "quantity",
      valueQuantity: {
        value: "",
        unit: "",
        system: "http://unitsofmeasure.org",
        code: "",
      },
      valueCodeableConcept: null,
      valueString: "",
      valueBoolean: false,
      valueInteger: 0,
      valueRange: null,
      valueRatio: null,
      valueTime: "",
      valueDateTime: "",
      valuePeriod: null,
      dataAbsentReason: null,
      interpretation: [],
      isMissing: false,
    });
  };

  const handleRemoveComponent = (index: number) =>
    componentFieldArray.remove(index);
  const handleAddPerformer = () =>
    performerFieldArray.append({
      reference: { reference: "", display: "" },
      referenceType: "Practitioner",
    });
  const handleRemovePerformer = (index: number) =>
    performerFieldArray.remove(index);
  const handleAddBasedOn = () =>
    basedOnFieldArray.append({
      reference: { reference: "", display: "" },
      referenceType: "CarePlan",
    });
  const handleRemoveBasedOn = (index: number) =>
    basedOnFieldArray.remove(index);
  const handleAddPartOf = () =>
    partOfFieldArray.append({
      reference: { reference: "", display: "" },
      referenceType: "Procedure",
    });
  const handleRemovePartOf = (index: number) => partOfFieldArray.remove(index);
  const handleAddNote = () =>
    noteFieldArray.append({ text: "", time: new Date().toISOString() });
  const handleRemoveNote = (index: number) => noteFieldArray.remove(index);

  const formatDateForFHIR = (dateString: string): string => {
    if (!dateString) return new Date().toISOString();
    try {
      if (dateString.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(dateString)) {
        return dateString;
      }
      let normalized = dateString;
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized)) {
        normalized = `${normalized}:00`;
      }
      const date = new Date(normalized);
      if (isNaN(date.getTime())) {
        console.warn("Invalid date:", dateString);
        return new Date().toISOString();
      }
      return date.toISOString();
    } catch (error) {
      console.error("Error formatting date:", error);
      return new Date().toISOString();
    }
  };

  // Helper: build a safe interpretation array - never sends empty coding[]
  const buildInterpretation = (interpArray: any[]): any[] | undefined => {
    if (!interpArray || interpArray.length === 0) return undefined;

    const results = interpArray
      .map((interp: any) => {
        const text = interp?.text || interp?.coding?.[0]?.display || "";
        if (!text) return null;

        const entry: any = { text };

        const coding = interp?.coding;
        if (Array.isArray(coding) && coding.length > 0 && coding[0]?.code) {
          entry.coding = coding;
        }

        return entry;
      })
      .filter(Boolean);

    return results.length > 0 ? results : undefined;
  };

  const onSubmit = async (data: any) => {
    if (sheetEndedRef.current) return;
    // This opening's save only: an answer after the sheet closed or moved on changes nothing here.
    const operation: SaveOperation = sheetScope.start();
    // The operation this press sends under, so its answer settles that operation and no other.
    let createdUnder: string | undefined;
    setIsSaving(true);
    setSaveError(null);

    try {
      if (!patientState?.id) {
        throw new Error(
          "Choose a patient first.",
        );
      }

      const observationData: any = {
        resourceType: "Observation",
        status: data.status || "final",
        ...(isEditMode && editingObservationId
          ? { id: editingObservationId }
          : {}),
        code: keepStoredCode(isEditMode ? editingObservation?.code : undefined, {
          coding: [
            {
              system: "http://loinc.org",
              code: data.code?.coding?.[0]?.code || "",
              display: data.code?.coding?.[0]?.display || "",
            },
          ],
          text: data.code?.coding?.[0]?.display || data.code?.text || "",
        }),
        subject: { reference: `Patient/${patientState.id}` },
      };

      // Add profile if selected and not "none"
      if (data.observationProfile && data.observationProfile !== "none") {
        observationData.meta = {
          profile: [
            `http://hl7.org/fhir/us/core/StructureDefinition/${data.observationProfile}`,
          ],
        };
      }

      const stored = isEditMode ? editingObservation : undefined;
      observationData.effectiveDateTime =
        keepStoredInstant(stored?.effectiveDateTime, data.effectiveDateTime) ??
        (data.effectiveDateTime ? formatDateForFHIR(data.effectiveDateTime) : new Date().toISOString());

      // An edited reading that never had an issued time is not given one.
      const issued =
        keepStoredInstant(stored?.issued, data.issued) ??
        (data.issued ? formatDateForFHIR(data.issued) : stored ? undefined : new Date().toISOString());
      if (issued) observationData.issued = issued;

      // Category
      if (
        data.category &&
        data.category.length > 0 &&
        data.category[0]?.coding?.[0]?.code
      ) {
        const categoryCode = data.category[0].coding[0].code;
        const selectedCategory = observationCategory.find(
          (cat) => cat.code === categoryCode,
        );
        if (selectedCategory) {
          observationData.category = [
            {
              coding: [
                {
                  system:
                    selectedCategory.system ||
                    "http://terminology.hl7.org/CodeSystem/observation-category",
                  code: selectedCategory.code,
                  display: selectedCategory.display || "",
                },
              ],
              text: selectedCategory.display || "",
            },
          ];
        }
      }

      // Interpretation (top-level)
      const topLevelInterp = buildInterpretation(data.interpretation);
      if (topLevelInterp) {
        observationData.interpretation = topLevelInterp;
      }

      // Value: only a number that was entered. A panel read through its components has none of its own.
      const enteredValue = enteredNumber(data.valueQuantity?.value);
      if (data.valueType === "quantity" && enteredValue !== undefined) {
        observationData.valueQuantity = keepStoredQuantity(
          isEditMode ? editingObservation?.valueQuantity : undefined,
          enteredValue,
          data.valueQuantity.unit || "",
        );
      } else if (data.valueType === "string" && data.valueString) {
        observationData.valueString = data.valueString;
      } else if (data.valueType === "boolean") {
        observationData.valueBoolean = data.valueBoolean || false;
      } else if (data.valueType === "integer" && data.valueInteger) {
        observationData.valueInteger = Number(data.valueInteger) || 0;
      } else if (
        data.valueType === "codeableConcept" &&
        data.valueCodeableConcept?.text
      ) {
        observationData.valueCodeableConcept = {
          text: data.valueCodeableConcept.text,
        };
      }

      // Encounter
      if (data.encounter?.reference) {
        observationData.encounter = { reference: data.encounter.reference };
      }

      // Performers
      if (data.performer && data.performer.length > 0) {
        const validPerformers = data.performer
          .filter((p: any) => p?.reference?.reference)
          .map((p: any) => {
            const practitionerId = p.reference.reference.split("/")[1];
            const selectedPractitioner = practitionersList.find(
              (prac) => prac.practitioner?.id === practitionerId,
            );
            return {
              reference: p.reference.reference,
              display:
                formatFhirHumanName(selectedPractitioner?.practitioner?.name) ||
                "Practitioner",
            };
          });
        if (validPerformers.length > 0)
          observationData.performer = validPerformers;
      }

      // Components
      // Each component the edit opened on keeps what is stored and changes only what the form changed.
      const components = componentsForSave(
        data.component,
        isEditMode ? editingObservation?.component : undefined,
        buildInterpretation,
      );
      if (components.length > 0) observationData.component = components;

      // BasedOn
      if (data.basedOn && data.basedOn.length > 0) {
        const validBasedOn = data.basedOn.filter(
          (item: any) => item?.reference?.reference || item?.reference?.display,
        );
        if (validBasedOn.length > 0) {
          observationData.basedOn = validBasedOn.map((item: any) => ({
            reference: item.reference?.reference || "",
            display: item.reference?.display || "",
            type: item.referenceType || "CarePlan",
          }));
        }
      }

      // PartOf
      if (data.partOf && data.partOf.length > 0) {
        const validPartOf = data.partOf.filter(
          (item: any) => item?.reference?.reference || item?.reference?.display,
        );
        if (validPartOf.length > 0) {
          observationData.partOf = validPartOf.map((item: any) => ({
            reference: item.reference?.reference || "",
            display: item.reference?.display || "",
            type: item.referenceType || "Procedure",
          }));
        }
      }

      // Notes
      if (data.note && data.note.length > 0) {
        const validNotes = data.note.filter(
          (note: any) => note.text && note.text.trim() !== "",
        );
        if (validNotes.length > 0) {
          observationData.note = validNotes.map((note: any) => ({
            text: note.text,
            time: note.time || new Date().toISOString(),
          }));
        }
      }

      // Body site
      if (data.bodySite?.text && data.bodySite.text.trim() !== "") {
        observationData.bodySite = { text: data.bodySite.text };
      }

      // Method
      if (data.method?.text && data.method.text.trim() !== "") {
        observationData.method = { text: data.method.text };
      }

      // Device
      if (data.device?.reference) {
        const deviceId = data.device.reference.split("/")[1];
        const selectedDevice = devicesList.find((dev) => dev.id === deviceId);
        observationData.device = {
          reference: data.device.reference,
          display: selectedDevice?.deviceName?.[0]?.name || "Device",
        };
      }

      // Clean up undefined/null values
      const cleanObservation = JSON.parse(JSON.stringify(observationData));
      Object.keys(cleanObservation).forEach((key) => {
        if (
          cleanObservation[key] === undefined ||
          cleanObservation[key] === null ||
          (Array.isArray(cleanObservation[key]) &&
            cleanObservation[key].length === 0)
        ) {
          delete cleanObservation[key];
        }
      });

      if (isEditMode && editingObservationId) {
        // Make sure the ID is in the object
        if (!observationData.id) {
          observationData.id = editingObservationId;
        }
        // Written only over the version this form was opened on.
        await operation.step(() => updateObservation(observationData, editingObservation?.meta?.versionId, operation.transport, ownEntry.source), true);
      } else {
        let operationId: string;
        try {
          operationId = await createOperation.begin();
        } catch (error) {
          if (error instanceof RecoveryUnavailable || error instanceof RecoveryFull) {
            setSaveError(OPERATION_UNAVAILABLE_MESSAGE);
            return;
          }
          throw error;
        }
        createdUnder = operationId;
        // A confirmed answer settles its own operation, even one that arrives after the sheet moved on.
        await operation.step(async () => {
          const created = await createObservationOnce(observationData, operationId, operation.transport, ownEntry.source);
          createOperation.settled(operationId);
          return created;
        }, true);
      }

      ownEntry.clear();
      reset();
      setOpenSheet(false);
      setIsEditMode(false);
      setEditingObservationId(null);

      // Back to the list, but ONLY when this form was opened as its own URL. Saving from the list's
      // own sheet is already back on the list once the sheet closes.
      //
      // RELATIVE, NEVER "/observations". The route is `observations` nested under this patient, so the
      // absolute path matches nothing and the router falls through - which put a clinician on the
      // overview, off the chart they were working in, every time they saved.
      if (observationId) {
        navigate("..", { relative: "path" });
      }
    } catch (err: unknown) {
      if (isSaveRetired(err) || !operation.belongs()) return;
      console.error("Error saving observation:", err);
      if (!isEditMode) {
        // A new reading keeps its operation until its answer is known: checked, finished or deliberately replaced.
        if (operationUnconfirmed(err) || staleReasonOf(err) === "unconfirmed") {
          createOperation.unconfirmed(createdUnder);
          return;
        }
        if (operationReused(err)) {
          setSaveError(OPERATION_REUSED_MESSAGE);
          createOperation.unconfirmed(createdUnder);
          return;
        }
        // Fenced unsaved by the server: the same operation is checked, then finished, never sent again blind.
        if (operationNotYetAdmitted(err)) {
          setSaveError(OPERATION_NOT_SAVED_MESSAGE);
          createOperation.unconfirmed(createdUnder);
          return;
        }
        if (createdUnder) createOperation.settled(createdUnder);
      }
      // Refused, out of date, or sent with no answer of ours: this opening saves nothing more.
      const ended = staleReasonOf(err);
      if (ended) {
        setSheetEnded({ reason: ended });
        return;
      }
      setSaveError(
        relayServerFailure(err, "We could not save the observation. Try again."),
      );
    } finally {
      if (operation.belongs()) setIsSaving(false);
    }
  };

  const addObservation = () => {
    if (!patientState?.id) {
      setSaveError("Choose a patient first.");
      return;
    }
    newOpening();
    void createOperation.opening();
    setIsEditMode(false);
    setEditingObservationId(null);
    setEditingObservation(null);
    reset({
      observationProfile: "none",
      status: "final",
      category: [],
      code: {
        coding: [{ system: "http://loinc.org", code: "", display: "" }],
        text: "",
      },
      effectiveType: "dateTime",
      effectiveDateTime: toLocalDateTimeInput(new Date()),
      issued: toLocalDateTimeInput(new Date()),
      valueType: "quantity",
      valueQuantity: {
        value: "",
        unit: "",
        system: "http://unitsofmeasure.org",
        code: "",
      },
      component: [],
      performer: [],
      basedOn: [],
      partOf: [],
      note: [],
    });
    setSaveError(null);
    setOpenSheet(true);
  };

  const editObservation = (
    event: React.MouseEvent,
    observation: Observation,
  ) => {
    event.stopPropagation();
    if (observationPractice(observation, readerOrganizationId).fromAnotherPractice) return;
    newOpening();
    setIsEditMode(true);
    setEditingObservationId(observation.id!);
    loadObservationForEdit(observation);
  };

  useFhirObservationBroadcast();
  useFhirObservationTargetedBroadcast({
    observation: selectedObservation || undefined,
    isOpen: showDisplayModal,
    onUpdate: (updatedObservation) =>
      setSelectedObservation(updatedObservation),
    onDelete: () => {
      setShowDisplayModal(false);
      setSelectedObservation(null);
    },
  });

  const viewObservation = (observation: Observation) => {
    setSelectedObservation(observation);
    setShowDisplayModal(true);
  };

  const getStatusDisplay = (
    observation: Observation,
  ): { text: string; color?: string } => {
    if (!observation) return { text: "Unknown" };
    switch (observation.status) {
      case "final":
        return { text: "Final", color: "#00a32a" };
      case "preliminary":
        return { text: "Preliminary", color: "#e39700" };
      case "amended":
        return { text: "Amended", color: "#4f94d4" };
      case "corrected":
        return { text: "Corrected", color: "#4f94d4" };
      case "cancelled":
        return { text: "Cancelled", color: "#cc1818" };
      case "entered-in-error":
        return { text: "Error", color: "#cc1818" };
      case "registered":
        return { text: "Registered", color: "#757575" };
      default:
        return {
          text:
            observation.status.charAt(0).toUpperCase() +
            observation.status.slice(1).replace(/-/g, " "),
        };
    }
  };

  // What the reading's own stored value says, or undefined when it holds none this list can word.
  // The list words a reading's parts only when this has nothing to show, so a stored field it cannot word never doubles them.
  const ownValueText = (observation: Observation): string | undefined => {
    // Comparison signs and zeros are part of a result: "<0.1", "0 - 5", "0/10".
    if (observation.valueQuantity) return resultValueText(observation.valueQuantity) || undefined;
    if (observation.valueCodeableConcept) return codedWords(observation.valueCodeableConcept) ?? (formatFhirCodeableConcept(observation.valueCodeableConcept) || undefined);
    if (observation.valueString) return observation.valueString;
    if (observation.valueBoolean !== undefined) return observation.valueBoolean ? "Yes" : "No";
    if (observation.valueInteger !== undefined) return observation.valueInteger.toString();
    if (observation.valueRange) {
      const unit = shownUnit(observation.valueRange.low) || shownUnit(observation.valueRange.high);
      return `${quantityText(observation.valueRange.low, false) ?? ""} - ${quantityText(observation.valueRange.high, false) ?? ""} ${unit}`.trim() || undefined;
    }
    // The shared ratio words, so the list and the detail read alike: "5 mg / 1 mL", or "1:10" without units.
    if (observation.valueRatio) return componentValueText({ code: observation.code, valueRatio: observation.valueRatio }) || undefined;
    if (observation.valueTime) return observation.valueTime;
    if (observation.valueDateTime) return formatDateTime(observation.valueDateTime);
    if (observation.valuePeriod) return formatPeriod(observation.valuePeriod.start, observation.valuePeriod.end) || undefined;
    if (observation.valueSampledData) return "This list cannot show the individual measurements.";
    return undefined;
  };

  const getCategoryDisplay = (observation: Observation): string => {
    if (!observation.category || observation.category.length === 0) return "";
    // Prefer CodeableConcept.text, but fall back to the coding display so
    // observations that only carry coding[].display (e.g. patient self-entered
    // readings) still show a category heading like "Vital Signs" / "Laboratory".
    // The coding's own name comes first: some health systems put the category's whole definition in its text.
    // A category sent twice, under the same code, the same name, or a known short name ("Lab" beside
    // "Laboratory"), is named once. Different categories stay, even when one name starts the other.
    const seenCodes = new Set<string>();
    const seenNames = new Set<string>();
    const names: string[] = [];
    for (const cat of observation.category) {
      const name = getCodeableConceptDisplay(cat) || formatFhirCodeableConcept(cat);
      if (!name) continue;
      const codes = (cat.coding ?? []).filter((coding) => coding.code).map((coding) => `${coding.system ?? ""}|${coding.code}`);
      const key = CATEGORY_ALIASES[name.trim().toLowerCase()] ?? name.trim().toLowerCase();
      const repeat = seenNames.has(key) || codes.some((code) => seenCodes.has(code));
      codes.forEach((code) => seenCodes.add(code));
      seenNames.add(key);
      if (!repeat) names.push(name);
    }
    return names.join(", ");
  };

  // Who recorded this reading, derived from Observation.performer - a patient/proxy
  // self-entry vs. a clinician. Returns "" when no performer is recorded (older data).
  const getRecordedBy = (observation: Observation): string => {
    const performer = observation.performer?.[0];
    const reference = performer?.reference ?? "";
    if (reference.startsWith("Patient/")) return "Patient-entered";
    if (reference.startsWith("RelatedPerson/")) return "Caregiver-entered";
    if (reference.startsWith("Practitioner")) {
      return performer?.display
        ? `Entered by ${performer.display}`
        : "Clinician-entered";
    }
    return "";
  };

  // Most recent height reading (LOINC 8302-2), used to auto-derive BMI when a patient
  // logs a weight. observationsList is NOT guaranteed newest-first - new/updated entries
  // arrive via the WebSocket broadcast handler and are appended to the end of the array
  // (see useFhirObservationBroadcast) - so sort by effectiveDateTime explicitly.
  const recentHeight = (() => {
    const heights = (observationsList ?? [])
      .filter(
        (o) =>
          o.code?.coding?.some(
            (c) => c.system === "http://loinc.org" && c.code === "8302-2",
          ) && o.valueQuantity?.value != null,
      )
      .slice()
      .sort((a, b) => {
        const at = a.effectiveDateTime
          ? new Date(a.effectiveDateTime).getTime()
          : 0;
        const bt = b.effectiveDateTime
          ? new Date(b.effectiveDateTime).getTime()
          : 0;
        return bt - at;
      });
    const latest = heights[0];
    return latest?.valueQuantity
      ? {
          value: latest.valueQuantity.value as number,
          unitCode: (latest.valueQuantity.code as string) ?? "[in_i]",
        }
      : undefined;
  })();

  // Map an existing curated Observation back to the simple form's input shape for edit
  // prefill, matching on LOINC code against PATIENT_MEASUREMENTS. Returns undefined
  // (fresh picker) if it isn't a curated reading - shouldn't happen for patient-created
  // data, but staff-entered data may use codes outside the curated set.
  const toSimpleInitial = (
    obs: Observation | null,
  ): PatientReadingInput | undefined => {
    if (!obs) return undefined;
    const measurement = isBloodPressurePanel(obs)
      ? PATIENT_MEASUREMENTS.find((x) => x.inputType === "bp")
      : PATIENT_MEASUREMENTS.find((x) => obs.code?.coding?.some((c) => c.system === "http://loinc.org" && c.code === x.loinc));
    if (!measurement) return undefined;
    // An edit keeps what was recorded; with no recorded time the form asks for one rather than taking now.
    const eff = obs.effectiveDateTime ?? '';
    if (measurement.inputType === "bp") {
      const sys = obs.component?.find((c) =>
        c.code?.coding?.some((cc) => cc.code === "8480-6") && !c.code?.coding?.some((cc) => cc.code === "8462-4"),
      )?.valueQuantity?.value;
      const dia = obs.component?.find((c) =>
        c.code?.coding?.some((cc) => cc.code === "8462-4") && !c.code?.coding?.some((cc) => cc.code === "8480-6"),
      )?.valueQuantity?.value;
      return {
        measurementKey: measurement.key,
        effectiveDateTime: eff,
        systolic: sys as number,
        diastolic: dia as number,
        note: obs.note?.[0]?.text,
      };
    }
    return {
      measurementKey: measurement.key,
      effectiveDateTime: eff,
      value: obs.valueQuantity?.value as number,
      unitCode: obs.valueQuantity?.code as string,
      note: obs.note?.[0]?.text,
    };
  };

  const simpleInitial = isSimple
    ? toSimpleInitial(editingObservation)
    : undefined;

  // Mirrors onSubmit's try/catch/finally shape and reuses the same create/update calls.
  // No separate list-refresh call is needed: useFhirObservationBroadcast() (wired below,
  // active for the whole component regardless of which form submits) subscribes to the
  // server's observation.created/updated WebSocket events and updates observationsList
  // itself once the server confirms the write - the same mechanism the full onSubmit
  // already relies on.
  // Reload record: an edit reads what is saved now and opens it, discarding the draft (the notice says so first),
  // never older than the list's copy. A new reading has no record to reload: the sheet closes on the list.
  const reloadSheet = async () => {
    const id = editingObservationId;
    if (!isEditMode || !id) {
      setSheetOpen(false);
      return;
    }
    const operation = sheetScope.start();
    setReloading(true);
    setSaveError(null);
    try {
      const fresh = await operation.step(() => fetchObservation(id, true, operation.transport));
      const listed = observationsList.find((obs) => obs.id === id);
      newOpening();
      loadObservationForEdit(listed && olderThan(fresh, listed) ? listed : fresh);
    } catch (reloadError) {
      if (isSaveRetired(reloadError) || !operation.belongs()) return;
      setSaveError("We could not load this record. Select Reload record to try again.");
    } finally {
      if (operation.belongs()) setReloading(false);
    }
  };

  const handleSimpleSave = async (observations: Observation[], report?: SelfReport) => {
    if (!observations.length || sheetEndedRef.current) return;
    // A patient's own report goes to its route for the reading itself, and a change to it to that report's edit; a
    // derived BMI stays an ordinary record.
    const selfReport = report && patientReportsForSelf && (!isEditMode || editingOwnReport) ? report : undefined;
    // This opening's save only: an answer after the sheet closed or moved on changes nothing here.
    const operation: SaveOperation = sheetScope.start();
    setIsSaving(true);
    setSaveError(null);
    // An edited blood pressure is written over its stored record, keeping what this form cannot show, or refused.
    const pairEdit = isEditMode && editingObservation && isBloodPressurePanel(editingObservation)
      ? observations.map((obs) => (isBloodPressurePanel(obs) ? patientPairEdit(editingObservation, obs) : { refused: MEASUREMENT_CHANGE_REFUSED }))
      : undefined;
    const refusedPair = pairEdit?.find((edit): edit is { refused: string } => "refused" in edit);
    if (refusedPair) {
      setSaveError(refusedPair.refused);
      setIsSaving(false);
      return;
    }
    if (pairEdit) observations = pairEdit.map((edit) => (edit as { observation: Observation }).observation);
    // The readings confirmed so far, by name: a later one failing never reads as nothing saved.
    const saved: string[] = [];
    let current: Observation | undefined;
    try {
      for (const obs of observations) {
        current = obs;
        if (
          isEditMode &&
          editingObservationId &&
          selfReport &&
          obs.code?.coding?.[0]?.code !== "39156-5"
        ) {
          const savedReport = await operation.step(() => editSelfReport(editingObservationId, selfReport, editingObservation?.meta?.versionId, operation.transport), true);
          // No broadcast reaches a patient with no practice: the saved version is shown at once, and the list reads again.
          if (operation.belongs()) {
            const forPatient = patientState?.id;
            if (forPatient && savedReport.resourceType === "Observation" && savedReport.id === editingObservationId) {
              setSavedReports((prev) => ({
                patientId: forPatient,
                byId: { ...(prev.patientId === forPatient ? prev.byId : {}), [editingObservationId]: savedReport as Observation },
              }));
            }
            void refreshObservations();
          }
        } else if (
          isEditMode &&
          editingObservationId &&
          obs.code?.coding?.[0]?.code !== "39156-5"
        ) {
          await operation.step(() => updateObservation({ ...obs, id: editingObservationId }, editingObservation?.meta?.versionId, operation.transport), true);
        } else if (selfReport && obs.code?.coding?.[0]?.code !== "39156-5") {
          await operation.step(() => recordSelfReport(patientState?.id as string, selfReport, operation.transport), true);
          // As for an edit: no broadcast reaches a patient with no practice, so the list reads again and shows the held record.
          if (operation.belongs()) void refreshObservations();
        } else {
          // Each new reading is its own save under its own operation id, held in the tab until it is answered.
          let operationId: string;
          try {
            operationId = await createOperation.begin();
          } catch (holdError) {
            if (holdError instanceof RecoveryUnavailable || holdError instanceof RecoveryFull) {
              throw Object.assign(new Error(OPERATION_UNAVAILABLE_MESSAGE), { unheld: true });
            }
            throw holdError;
          }
          try {
            // A confirmed answer settles its own operation, even one that arrives after the sheet moved on.
            await operation.step(async () => {
              const created = await createObservationOnce(obs, operationId, operation.transport);
              createOperation.settled(operationId);
              return created;
            }, true);
          } catch (createError) {
            // Refused with nothing written: no longer held. Unconfirmed, not yet admitted or a reused id: held, and checked next.
            const held = operationNotYetAdmitted(createError) || operationReused(createError);
            if (!isSaveRetired(createError) && !operationUnconfirmed(createError) && staleReasonOf(createError) !== "unconfirmed"
              && !held) createOperation.settled(operationId);
            if (!isSaveRetired(createError) && held) createOperation.unconfirmed(operationId);
            throw createError;
          }
        }
        saved.push(readingName(obs));
      }

      setSheetOpen(false);
      setIsEditMode(false);
      setEditingObservationId(null);
      setEditingObservation(null);

      // Same rule as the full form above: relative, and only when this was its own URL.
      if (observationId) {
        navigate("..", { relative: "path" });
      }
    } catch (err: unknown) {
      if (isSaveRetired(err) || !operation.belongs()) return;
      console.error("Error saving observation:", err);
      if ((err as { unheld?: boolean } | null)?.unheld && !saved.length) {
        setSaveError(OPERATION_UNAVAILABLE_MESSAGE);
        return;
      }
      const ended = staleReasonOf(err) ?? (operationUnconfirmed(err) ? "unconfirmed" : undefined);
      // Something is on record already: name it and what did not finish, and send nothing more from this opening.
      if (saved.length) {
        setSheetEnded({ reason: ended ?? 'unconfirmed', message: readingsSavedSoFar(saved, readingName(current as Observation), ended === 'unconfirmed' || operationReused(err)) });
        return;
      }
      if (ended) {
        setSheetEnded({ reason: ended });
        return;
      }
      if (operationNotYetAdmitted(err)) {
        setSaveError(OPERATION_NOT_SAVED_MESSAGE);
        return;
      }
      if (operationReused(err)) {
        setSaveError(OPERATION_REUSED_MESSAGE);
        return;
      }
      setSaveError(
        relayServerFailure(err, "We could not save your reading. Try again."),
      );
    } finally {
      if (operation.belongs()) setIsSaving(false);
    }
  };

  // An earlier new reading, checked or finished: saved closes the sheet as a save does; refused leaves it open to enter.
  const settleEarlier = async (outcome: Promise<EarlierOutcome>) => {
    const result = await outcome;
    if (result?.saved) {
      reset();
      setOpenSheet(false);
      if (observationId) navigate("..", { relative: "path" });
    } else if (result) {
      setSaveError("Your last save did not go through. Nothing from it was saved.");
    }
  };

  // The one notice for an opening that saves nothing more; a new reading has no record to reload, so it closes instead.
  const sheetNotice = (
    <StaleRecordNotice
      reason={sheetEnded?.reason}
      message={sheetEnded?.message}
      actionLabel={isEditMode ? undefined : "Close and check the list"}
      onReload={() => void reloadSheet()}
      reloading={reloading}
    />
  );

  // The kind is the reading name without its body site, so left and right readings list together.
  const readingKindOf = (observation: Observation): string =>
    codedWords(observation?.code) || getCodeableConceptDisplay(observation?.code) || "Reading";
  const everyReading = datedFirst(newestFirst(day ? practiceView.shown.filter(onDay) : practiceView.shown), (each) => isDateNotGiven(each, readingTakenAt(each), patientState?.birthDate));
  const readingKinds = [...everyReading.reduce((kinds, each) => kinds.set(readingKindOf(each), (kinds.get(readingKindOf(each)) ?? 0) + 1), new Map<string, number>())]
    .sort(([a], [b]) => a.localeCompare(b));
  const shownKind = readingKinds.some(([kind]) => readingKindValue(kind) === readingKind) ? readingKind : ALL_READING_KINDS;
  const orderedReadings = shownKind === ALL_READING_KINDS ? everyReading
    : everyReading.filter((each) => readingKindValue(readingKindOf(each)) === shownKind);

  return (
    <>
      <div className="p-2 space-y-3">
        <div className="flex justify-between items-center gap-2">
          <div className="mb-2 lg:mb-0 sm:mb-0">
            {!isSimple && <h2 className="font-bold text-xl">Results and readings</h2>}
            <p className="text-sm">
              {isSimple
                ? "Readings and measurements in your record, whoever recorded them"
                : "Results and readings for this patient, whoever recorded them"}
            </p>
          </div>
          {!refused && !proxyCannotAdd && (
          <div className="flex gap-2">
            <Button className="rounded btn btn-blue" onClick={addObservation}>
              <Plus /> Add
            </Button>
            {!isSimple && patientState?.id && (
              <Button className="rounded btn btn-green" onClick={() => setOpenVitals(true)}>
                <Plus /> Record vitals
              </Button>
            )}
          </div>
          )}
          {!isSimple && (
            <Sheet open={openVitals && !refused} onOpenChange={setOpenVitals}>
              <SheetContent side="right" className="ak-panel gap-0 w-full sm:max-w-[700px] overflow-y-auto">
                <SheetHeader className="ak-overlay__header">
                  <SheetTitle className="ak-overlay__title flex gap-3"><Stethoscope /> Record vitals</SheetTitle>
                  <SheetDescription>
                    Readings taken here are recorded as this practice&apos;s own when you answer &quot;Measured here&quot;. A reading copied from another record is kept, but a records release leaves it out.
                  </SheetDescription>
                </SheetHeader>
                <div className="ak-overlay__body flex-1">
                  <p className="text-sm mb-3" data-testid="vitals-visit-line">{vitalsVisitLine(vitalsEncounter)}</p>
                  <VitalsForm patient={patientState ?? undefined} encounter={vitalsEncounter} rowKey="chart" askWhen />
                </div>
              </SheetContent>
            </Sheet>
          )}
          <Sheet open={openSheet && !proxyCannotAdd} onOpenChange={setSheetOpen}>
            <SheetContent
              side="right"
              className="ak-panel gap-0 w-full sm:max-w-[700px] overflow-y-auto"
            >
              <SheetHeader className="ak-overlay__header">
                <SheetTitle className="ak-overlay__title flex gap-3">
                  <Stethoscope /> 
                  {isSimple ? (isEditMode ? "Edit reading" : "Add a reading") : isEditMode ? "Edit result" : "Add a result"}
                </SheetTitle>
              </SheetHeader>

              {isSimple ? (
                <div className="ak-overlay__body flex-1">
                {sheetNotice}
                {!isEditMode && createOperation.earlier && (
                  <EarlierSaveNotice
                    earlier={createOperation.earlier}
                    onCheck={() => void settleEarlier(createOperation.check())}
                    onFinish={() => void settleEarlier(createOperation.finish())}
                    onStartNew={() => { setSaveError(null); createOperation.startNew(); }}
                  />
                )}
                <SimpleReadingForm
                  key={`${editingObservationId ?? "new"}:${editingObservation?.meta?.versionId ?? ""}`}
                  ended={Boolean(sheetEnded) || (!isEditMode && Boolean(createOperation.earlier))}
                  patientId={patientState?.id ?? ""}
                  performerReference={actingPerformerReference}
                  // A derived BMI is written only through the ordinary create, which a patient with no practice is
                  // refused: offering one there would turn a saved weight into a partial failure.
                  recentHeight={patientReportsForSelf && !patientHasPractice ? undefined : recentHeight}
                  initial={simpleInitial}
                  editing={isEditMode}
                  saving={isSaving}
                  error={saveError}
                  askSource={patientReportsForSelf && (!isEditMode || !!editingOwnReport)}
                  reportOnly={!!editingOwnReport}
                  sources={editingOwnReport === "from-another-record" ? ["from-another-record"] : undefined}
                  onSave={handleSimpleSave}
                  onCancel={() => setSheetOpen(false)}
                />
                </div>
              ) : (
              <FormProvider {...methods}>
                <form onSubmit={handleSubmit(onSubmit)}>
                  <SheetDescription className="ak-overlay__body space-y-3 overflow-y-auto scrollbar-hidden max-h-[calc(100vh-100px)] md:max-h-[calc(100vh-6px)] lg:max-h-[calc(100vh-60px)] py-1">
                    {/* The record-changed notice is pinned with the actions, under them: pinned on its own it covered Cancel and Update. */}
                    <div className="sticky top-0 z-[2] bg-white pb-2">
                    <div className="flex justify-end gap-3 pt-1">
                      <SheetClose asChild>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isSaving}
                        >
                          Cancel
                        </Button>
                      </SheetClose>
                      <Button
                        type="submit"
                        className="btn btn-blue"
                        disabled={isSaving || loadingValueSets || Boolean(sheetEnded) || (!isEditMode && Boolean(createOperation.earlier))}
                      >
                        {isSaving
                          ? "Saving..."
                          : isEditMode
                          ? "Update result"
                          : "Save result"}
                      </Button>
                    </div>
                    {sheetEnded && <div className="pt-2">{sheetNotice}</div>}
                    {!isEditMode && createOperation.earlier && (
                      <div className="pt-2">
                        <EarlierSaveNotice
                          earlier={createOperation.earlier}
                          onCheck={() => void settleEarlier(createOperation.check())}
                          onFinish={() => void settleEarlier(createOperation.finish())}
                          onStartNew={() => { setSaveError(null); createOperation.startNew(); }}
                        />
                      </div>
                    )}
                    </div>

                    {saveError && (
                      <Alert variant="destructive">
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription>{saveError}</AlertDescription>
                      </Alert>
                    )}
                    {ownEntry.asks && <OwnEntryQuestion name="observation-own-entry" value={ownEntry.source}
                      onChange={ownEntry.setSource} editing={ownEntry.editing}
                      disabled={isSaving || Boolean(sheetEnded) || (!isEditMode && Boolean(createOperation.earlier))}/>}
                    {!ownEntry.asks && (() => {
                      const origin = isEditMode ? releasableOriginOf(editingObservation) : undefined;
                      const note = !isEditMode ? GENERIC_ENTRY_HELD_NOTE : origin ? editDropsSourceNote(origin) : undefined;
                      return note && <p role="note" className="text-sm text-ink-muted">{note}</p>;
                    })()}

                    {/* Observation Profile Selection */}
                    <div className="space-y-2">
                      <Label>Observation Type</Label>
                      <Controller
                        name="observationProfile"
                        control={control}
                        render={({ field }) => (
                          <Select
                            value={field.value || "none"}
                            onValueChange={field.onChange}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="Choose an observation type (optional)" />
                            </SelectTrigger>
                            <SelectContent>
                              {OBSERVATION_PROFILES.map((profile) => (
                                <SelectItem
                                  key={profile.value}
                                  value={profile.value}
                                >
                                  {profile.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                      {(!observationProfile ||
                        observationProfile === "none") && (
                        <p className="text-sm text-amber-ink mt-1">
                          No type chosen. Some fields will not show.
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Status *</Label>
                        <Controller
                          name="status"
                          control={control}
                          rules={{ required: "Status is required" }}
                          render={({ field }) => (
                            <Select
                              value={field.value || ""}
                              onValueChange={field.onChange}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Select status" />
                              </SelectTrigger>
                              <SelectContent>
                                {observationStatus.map((status) => (
                                  <SelectItem
                                    key={status.code}
                                    value={status.code}
                                  >
                                    {status.display}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                        {errors.status && (
                          <p className="text-sm text-destructive">
                            {errors.status.message as string}
                          </p>
                        )}
                      </div>

                      <div className="space-y-2">
                        <Label>Classification</Label>
                        <Controller
                          name="category"
                          control={control}
                          render={({ field }) => (
                            <Select
                              value={field.value?.[0]?.coding?.[0]?.code || ""}
                              onValueChange={(value) => {
                                const selected = observationCategory.find(
                                  (cat) => cat.code === value,
                                );
                                if (selected) {
                                  field.onChange([
                                    {
                                      coding: [
                                        {
                                          system: selected.system || "",
                                          code: selected.code,
                                          display: selected.display || "",
                                        },
                                      ],
                                      text: selected.display || "",
                                    },
                                  ]);
                                } else {
                                  field.onChange([]);
                                }
                              }}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Select category" />
                              </SelectTrigger>
                              <SelectContent>
                                {observationCategory.map((cat) => (
                                  <SelectItem key={cat.code} value={cat.code}>
                                    {cat.display}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label>Test *</Label>
                      <LoincCodeSearch
                        onSelect={(coding) => {
                          // A unit belongs to the concept it was chosen for: another concept starts unchosen.
                          if (coding.code !== getValues("code.coding.0.code")) {
                            clearUnit("valueQuantity");
                            if (coding.unit) setValue("valueQuantity.unit", coding.unit, { shouldDirty: true });
                          }
                          setUsualUnit(coding.unit ? { code: coding.code, unit: coding.unit } : undefined);
                          setValue("code.coding.0.system", coding.system, {
                            shouldDirty: true,
                          });
                          setValue("code.coding.0.code", coding.code, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                          setValue("code.coding.0.display", coding.display, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                        }}
                      />
                      <div className="grid grid-cols-2 gap-4">
                        <Controller
                          name="code.coding.0.code"
                          control={control}
                          rules={{ required: "Code is required" }}
                          render={({ field }) => (
                            <Input
                              placeholder="e.g. 85354-9"
                              {...field}
                              value={field.value || ""}
                            />
                          )}
                        />
                        <Controller
                          name="code.coding.0.display"
                          control={control}
                          rules={{ required: "Display name is required" }}
                          render={({ field }) => (
                            <Input
                              placeholder="e.g. Blood pressure"
                              {...field}
                              value={field.value || ""}
                            />
                          )}
                        />
                      </div>
                      <Controller
                        name="code.text"
                        control={control}
                        render={({ field }) => (
                          <input
                            type="hidden"
                            {...field}
                            value={field.value || ""}
                          />
                        )}
                      />
                      {(() => {
                        const codeErrors = errors.code as
                            | {
                          coding?: Array<{
                            code?: { message?: string };
                            display?: { message?: string };
                          }>;
                        }
                            | undefined;

                        const codeMessage =
                            codeErrors?.coding?.[0]?.code?.message ||
                            codeErrors?.coding?.[0]?.display?.message;

                        return codeMessage ? (
                            <p className="text-sm text-destructive">{codeMessage}</p>
                        ) : null;
                      })()}
                      <p className="text-xs text-muted-foreground">
                        Enter the test's LOINC code and name.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>Time Period</Label>
                        <Controller
                          name="effectiveType"
                          control={control}
                          render={({ field }) => (
                            <Select
                              value={field.value || "dateTime"}
                              onValueChange={field.onChange}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Select time period" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="dateTime">
                                  Date and time
                                </SelectItem>
                                <SelectItem value="period">Period</SelectItem>
                                <SelectItem value="timing">Timing</SelectItem>
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>

                      {effectiveType === "dateTime" && (
                        <div className="space-y-2">
                          <Label>Date and time observed</Label>
                          <Controller
                            name="effectiveDateTime"
                            control={control}
                            render={({ field }) => (
                              <Input
                                type="datetime-local"
                                {...field}
                                value={field.value || ""}
                              />
                            )}
                          />
                        </div>
                      )}

                      {effectiveType === "period" && (
                        <>
                          <div className="space-y-2">
                            <Label>Start Date</Label>
                            <Controller
                              name="effectivePeriod.start"
                              control={control}
                              render={({ field }) => (
                                <Input
                                  type="datetime-local"
                                  {...field}
                                  value={field.value || ""}
                                />
                              )}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label>End Date</Label>
                            <Controller
                              name="effectivePeriod.end"
                              control={control}
                              render={({ field }) => (
                                <Input
                                  type="datetime-local"
                                  {...field}
                                  value={field.value || ""}
                                />
                              )}
                            />
                          </div>
                        </>
                      )}
                    </div>

                    <div className="space-y-2">
                      <Label>Date issued</Label>
                      <Controller
                        name="issued"
                        control={control}
                        render={({ field }) => (
                          <Input
                            type="datetime-local"
                            {...field}
                            value={field.value || ""}
                          />
                        )}
                      />
                    </div>

                    {encountersList.length > 0 && (
                      <div className="space-y-2">
                        <Label>Healthcare Event</Label>
                        <p className="text-step-11">
                          <span className="text-secondary">
                            The visit this reading was taken at. Leave it empty if it was not taken at one.
                          </span>
                        </p>
                        <Controller
                          name="encounter"
                          control={control}
                          render={({ field }) => (
                            <Select
                              value={field.value?.reference?.split("/")[1] || ""}
                              onValueChange={(value) => {
                                const selected = encountersList.find(
                                  (enc) => enc.id === value,
                                );
                                if (selected) {
                                  field.onChange({
                                    reference: `Encounter/${selected.id}`,
                                  });
                                } else {
                                  field.onChange(null);
                                }
                              }}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder="Choose a visit (optional)" />
                              </SelectTrigger>
                              <SelectContent>
                                {encountersList.map((encounter) => (
                                  <SelectItem
                                    key={encounter.id}
                                    value={encounter.id!}
                                  >
                                    {describeEncounterForPicker(encounter)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        />
                      </div>
                    )}

                    <div className="space-y-2">
                      <Label>Interpretation</Label>
                      <Controller
                        name="interpretation"
                        control={control}
                        render={({ field }) => (
                          <Select
                            value={field.value?.[0]?.coding?.[0]?.code || ""}
                            onValueChange={(value) => {
                              const selected = observationInterpretation.find(
                                (interp) => interp.code === value,
                              );
                              if (selected) {
                                field.onChange([
                                  {
                                    coding: [
                                      {
                                        system:
                                          selected.system ||
                                          "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
                                        code: selected.code,
                                        display: selected.display || "",
                                      },
                                    ],
                                    text: selected.display || "",
                                  },
                                ]);
                              } else {
                                field.onChange([]);
                              }
                            }}
                          >
                            <SelectTrigger className="w-full">
                              <SelectValue placeholder="Select interpretation (optional)" />
                            </SelectTrigger>
                            <SelectContent>
                              {observationInterpretation.map((interp) => (
                                <SelectItem
                                  key={interp.code}
                                  value={interp.code}
                                >
                                  {interp.display}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      />
                    </div>

                    <Tabs defaultValue="value&components">
                      <TabsList variant="line" className="flex-wrap">
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="value&components"
                        >
                          Value & Components
                        </TabsTrigger>
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="details"
                        >
                          Details
                        </TabsTrigger>
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="performers"
                        >
                          Performers
                        </TabsTrigger>
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="basedOn"
                        >
                          Based On
                        </TabsTrigger>
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="partOf"
                        >
                          Part Of
                        </TabsTrigger>
                        <TabsTrigger
                          className="data-[state=active]:bg-white data-[state=active]:border-b-[2px] data-[state=active]:border-b-blue-600 rounded-none data-[state=active]:text-primary data-[state=active]:font-bold"
                          value="notes"
                        >
                          Notes
                        </TabsTrigger>
                      </TabsList>

                      <TabsContent
                        value="value&components"
                        className="space-y-3"
                      >
                        <div>
                          <h3 className="font-semibold text-sm">Value</h3>
                          <p className="text-sm text-muted-foreground">
                            Enter the observation value
                          </p>
                        </div>

                        <div className="space-y-2">
                          <Label>Value Type</Label>
                          <Controller
                            name="valueType"
                            control={control}
                            render={({ field }) => (
                              <Select
                                value={field.value || "quantity"}
                                onValueChange={field.onChange}
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue placeholder="Select value type" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="quantity">
                                    Quantity
                                  </SelectItem>
                                  <SelectItem value="codeableConcept">
                                    Coded value
                                  </SelectItem>
                                  <SelectItem value="string">Text</SelectItem>
                                  <SelectItem value="boolean">
                                    Yes or no
                                  </SelectItem>
                                  <SelectItem value="integer">
                                    Whole number
                                  </SelectItem>
                                  <SelectItem value="range">Range</SelectItem>
                                  <SelectItem value="ratio">Ratio</SelectItem>
                                  <SelectItem value="time">Time</SelectItem>
                                  <SelectItem value="dateTime">
                                    Date and time
                                  </SelectItem>
                                  <SelectItem value="period">Period</SelectItem>
                                </SelectContent>
                              </Select>
                            )}
                          />
                        </div>

                        {valueType === "quantity" && (
                          <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-2">
                              <Label>Value *</Label>
                              <Controller
                                name="valueQuantity.value"
                                control={control}
                                rules={{
                                  validate: (value) =>
                                    enteredNumber(value) !== undefined ||
                                    hasComponentValue(getValues("component")) ||
                                    "Enter a value, or a value for a component",
                                }}
                                render={({ field }) => (
                                  <Input
                                    type="number"
                                    step="any"
                                    placeholder="e.g. 120"
                                    {...field}
                                    value={field.value ?? ""}
                                    onChange={(e) =>
                                      field.onChange(
                                        e.target.value,
                                      )
                                    }
                                  />
                                )}
                              />
                              {(() => {
                                const valueErrors = errors.valueQuantity as
                                    | {
                                  value?: { message?: string };
                                }
                                    | undefined;

                                const message = valueErrors?.value?.message;

                                return message ? (
                                    <p className="text-sm text-destructive">{message}</p>
                                ) : null;
                              })()}
                            </div>
                            <div className="space-y-2">
                              <Label>Unit *</Label>
                              <Controller
                                name="valueQuantity.unit"
                                control={control}
                                rules={{
                                  validate: (unit) =>
                                    !!unit ||
                                    enteredNumber(getValues("valueQuantity.value")) === undefined ||
                                    "Unit is required",
                                }}
                                render={({ field }) => (
                                  <Select
                                    value={field.value || ""}
                                    onValueChange={field.onChange}
                                  >
                                    <SelectTrigger className="w-full">
                                      <SelectValue placeholder="Select unit" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {unitGroupsFor(usualUnit && (usualUnit.code === watch("code.coding.0.code") || usualUnit.unit === watch("valueQuantity.unit")) ? usualUnit.unit : undefined).map((group) => (
                                        <SelectGroup key={group.label}>
                                          <SelectLabel>{group.label}</SelectLabel>
                                          {group.units.map((unit) => <SelectItem key={unit.value} value={unit.value}>{unit.label}</SelectItem>)}
                                        </SelectGroup>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                )}
                              />
                              {(errors.valueQuantity as { unit?: { message?: string } } | undefined)?.unit?.message && (
                                <p className="text-sm text-destructive">
                                  {(errors.valueQuantity as { unit?: { message?: string } }).unit?.message}
                                </p>
                              )}
                            </div>
                          </div>
                        )}

                        {valueType === "codeableConcept" && (
                          <div className="space-y-2">
                            <Label>Value</Label>
                            <Controller
                              name="valueCodeableConcept"
                              control={control}
                              render={({ field }) => (
                                <Input
                                  placeholder="Enter value"
                                  {...field}
                                  value={field.value?.text || ""}
                                  onChange={(e) =>
                                    field.onChange({ text: e.target.value })
                                  }
                                />
                              )}
                            />
                          </div>
                        )}

                        {valueType === "string" && (
                          <div className="space-y-2">
                            <Label>Value</Label>
                            <Controller
                              name="valueString"
                              control={control}
                              render={({ field }) => (
                                <Textarea
                                  placeholder="Enter value"
                                  {...field}
                                  value={field.value || ""}
                                />
                              )}
                            />
                          </div>
                        )}

                        {valueType === "boolean" && (
                          <div className="flex items-center gap-2">
                            <Controller
                              name="valueBoolean"
                              control={control}
                              render={({ field }) => (
                                <Checkbox
                                  checked={field.value || false}
                                  onCheckedChange={field.onChange}
                                />
                              )}
                            />
                            <Label>Value is true</Label>
                          </div>
                        )}

                        {valueType === "integer" && (
                          <div className="space-y-2">
                            <Label>Value</Label>
                            <Controller
                              name="valueInteger"
                              control={control}
                              render={({ field }) => (
                                <Input
                                  type="number"
                                  step="1"
                                  {...field}
                                  value={field.value || 0}
                                  onChange={(e) =>
                                    field.onChange(
                                      parseInt(e.target.value) || 0,
                                    )
                                  }
                                />
                              )}
                            />
                          </div>
                        )}

                        <div className="pt-4">
                          <h3 className="font-semibold text-sm">Components</h3>
                          <p className="text-sm text-muted-foreground">
                            Add specific measurements for this observation
                          </p>
                        </div>

                        {componentFieldArray.fields.length === 0 && (
                          <Alert>
                            <AlertDescription>
                              No components added yet. Select Add Component to add a measurement.
                            </AlertDescription>
                          </Alert>
                        )}

                        {componentFieldArray.fields.map((field, index) => (
                          <div
                            key={field.id}
                            className="border rounded-lg p-3 bg-white space-y-3 relative"
                          >
                            <div className="flex justify-between items-center">
                              <h4 className="font-semibold">
                                Component {index + 1}
                              </h4>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemoveComponent(index)}
                                aria-label={`Remove component ${index + 1}`}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>

                            <LoincCodeSearch
                              onSelect={(coding) => {
                                if (coding.code !== getValues(`component.${index}.code.coding.0.code`)) {
                                  clearUnit(`component.${index}.valueQuantity`);
                                }
                                setValue(
                                  `component.${index}.code.coding.0.system`,
                                  coding.system,
                                  { shouldDirty: true },
                                );
                                setValue(
                                  `component.${index}.code.coding.0.code`,
                                  coding.code,
                                  { shouldValidate: true, shouldDirty: true },
                                );
                                setValue(
                                  `component.${index}.code.coding.0.display`,
                                  coding.display,
                                  { shouldValidate: true, shouldDirty: true },
                                );
                              }}
                            />

                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <Label>Code</Label>
                                <Controller
                                  name={`component.${index}.code.coding.0.code`}
                                  control={control}
                                  render={({ field }) => (
                                    <Input
                                      placeholder="e.g. 8480-6"
                                      {...field}
                                      value={field.value || ""}
                                    />
                                  )}
                                />
                              </div>
                              <div className="space-y-2">
                                <Label>Display</Label>
                                <Controller
                                  name={`component.${index}.code.coding.0.display`}
                                  control={control}
                                  render={({ field }) => (
                                    <Input
                                      placeholder="e.g. Systolic blood pressure"
                                      {...field}
                                      value={field.value || ""}
                                    />
                                  )}
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                              <div className="space-y-2">
                                <Label>Value</Label>
                                <Controller
                                  name={`component.${index}.valueQuantity.value`}
                                  control={control}
                                  rules={{
                                    validate: () => {
                                      const stored = isEditMode ? editingObservation?.component : undefined;
                                      const component = getValues(`component.${index}`);
                                      if (clearsStoredValue(component, stored)) return "Remove this component to remove its reading";
                                      if (numberOverOtherValue(component, stored)) {
                                        return "This component has a value that is not a number, so you cannot change it here";
                                      }
                                      return true;
                                    },
                                  }}
                                  render={({ field }) => (
                                    <Input
                                      type="number"
                                      step="any"
                                      placeholder="e.g. 120"
                                      {...field}
                                      value={field.value ?? ""}
                                      onChange={(e) =>
                                        field.onChange(
                                          e.target.value,
                                        )
                                      }
                                    />
                                  )}
                                />
                                {(() => {
                                  const message = (errors.component as any)?.[index]?.valueQuantity?.value?.message;
                                  return message ? <p className="text-sm text-destructive">{message}</p> : null;
                                })()}
                              </div>
                              <div className="space-y-2">
                                <Label>Unit</Label>
                                <Controller
                                  name={`component.${index}.valueQuantity.unit`}
                                  control={control}
                                  rules={{
                                    validate: (unit) =>
                                      !!unit ||
                                      componentsWithoutUnit([getValues(`component.${index}`)]).length === 0 ||
                                      `Choose a unit for ${componentLabel(getValues(`component.${index}`), index)}`,
                                  }}
                                  render={({ field }) => (
                                    <Select
                                      value={field.value || ""}
                                      onValueChange={field.onChange}
                                    >
                                      <SelectTrigger className="w-full">
                                        <SelectValue placeholder="Select unit" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {OBSERVATION_UNIT_GROUPS.map((group) => (
                                          <SelectGroup key={group.label}>
                                            <SelectLabel>{group.label}</SelectLabel>
                                            {group.units.map((unit) => <SelectItem key={unit.value} value={unit.value}>{unit.label}</SelectItem>)}
                                          </SelectGroup>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  )}
                                />
                                {(() => {
                                  const message = (errors.component as any)?.[index]?.valueQuantity?.unit?.message;
                                  return message ? <p className="text-sm text-destructive">{message}</p> : null;
                                })()}
                              </div>
                            </div>

                            <div className="space-y-2">
                              <Label>Interpretation</Label>
                              <Controller
                                name={`component.${index}.interpretation`}
                                control={control}
                                render={({ field }) => (
                                  <Textarea
                                    placeholder="Enter interpretation notes (optional)"
                                    value={field.value?.[0]?.text || ""}
                                    onChange={(e) => {
                                      const text = e.target.value;
                                      if (text) {
                                        field.onChange([{ text }]);
                                      } else {
                                        field.onChange([]);
                                      }
                                    }}
                                  />
                                )}
                              />
                            </div>

                            <div className="flex items-center gap-2">
                              <Controller
                                name={`component.${index}.isMissing`}
                                control={control}
                                render={({ field }) => (
                                  <Checkbox
                                    checked={field.value || false}
                                    onCheckedChange={field.onChange}
                                  />
                                )}
                              />
                              <Label>Is the value missing for this component?</Label>
                            </div>
                          </div>
                        ))}

                        <Button
                          type="button"
                          variant="outline"
                          className="w-full bg-sunken h-11"
                          onClick={handleAddComponent}
                        >
                          <Plus className="w-4 h-4 mr-2" />
                          Add Component
                        </Button>
                      </TabsContent>

                      <TabsContent value="details" className="space-y-3">
                        <div>
                          <h3 className="font-semibold text-sm">Details</h3>
                          <p className="text-sm text-muted-foreground">
                            Additional observation details
                          </p>
                        </div>

                        <div className="space-y-2">
                          <Label>Body Site</Label>
                          <Controller
                            name="bodySite"
                            control={control}
                            render={({ field }) => (
                              <Input
                                placeholder="e.g. Left arm"
                                {...field}
                                value={field.value?.text || ""}
                                onChange={(e) =>
                                  field.onChange({ text: e.target.value })
                                }
                              />
                            )}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label>Method</Label>
                          <Controller
                            name="method"
                            control={control}
                            render={({ field }) => (
                              <Input
                                placeholder="e.g. Auscultation"
                                {...field}
                                value={field.value?.text || ""}
                                onChange={(e) =>
                                  field.onChange({ text: e.target.value })
                                }
                              />
                            )}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label>Device</Label>
                          <Controller
                            name="device"
                            control={control}
                            render={({ field }) => (
                              <Select
                                value={
                                  field.value?.reference?.split("/")[1] || ""
                                }
                                onValueChange={(value) => {
                                  const selected = devicesList.find(
                                    (dev) => dev.id === value,
                                  );
                                  if (selected) {
                                    field.onChange({
                                      reference: `Device/${selected.id}`,
                                      display:
                                        selected.deviceName?.[0]?.name ||
                                        "Device",
                                    });
                                  } else {
                                    field.onChange(null);
                                  }
                                }}
                              >
                                <SelectTrigger className="w-full">
                                  <SelectValue placeholder="Select device (optional)" />
                                </SelectTrigger>
                                <SelectContent>
                                  {devicesList.map((device) => (
                                    <SelectItem
                                      key={device.id}
                                      value={device.id!}
                                    >
                                      {device.deviceName?.[0]?.name ||
                                        device.id}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          />
                        </div>
                      </TabsContent>

                      <TabsContent value="performers" className="space-y-2">
                        <div>
                          <h3 className="font-semibold text-sm">Performers</h3>
                          <p className="text-sm text-muted-foreground">
                            Performer
                          </p>
                        </div>

                        {performerFieldArray.fields.length === 0 && (
                          <Alert>
                            <AlertDescription>
                              No performers added yet.
                            </AlertDescription>
                          </Alert>
                        )}

                        {performerFieldArray.fields.map((field, index) => (
                          <div
                            key={field.id}
                            className="border rounded-lg p-3 bg-white space-y-3 relative"
                          >
                            <div className="flex justify-between items-center border-b pb-2">
                              <h4 className="font-semibold">
                                Performer {index + 1}
                              </h4>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemovePerformer(index)}
                                aria-label={`Remove performer ${index + 1}`}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                            <div className="space-y-2">
                              <Label>Select Practitioner</Label>
                              <Controller
                                name={`performer.${index}`}
                                control={control}
                                render={({ field }) => {
                                  const currentValue =
                                    field.value?.reference?.reference;
                                  const currentId = currentValue
                                    ? currentValue.split("/")[1]
                                    : "";
                                  return (
                                    <Select
                                      value={currentId}
                                      onValueChange={(value) => {
                                        const selected = practitionersList.find(
                                          (p) => p.practitioner?.id === value,
                                        );
                                        if (selected) {
                                          field.onChange({
                                            reference: {
                                              reference: `Practitioner/${selected.practitioner.id}`,
                                              display:
                                                formatFhirHumanName(
                                                  selected.practitioner?.name,
                                                ) || "Practitioner",
                                            },
                                            referenceType: "Practitioner",
                                          });
                                        }
                                      }}
                                    >
                                      <SelectTrigger className="w-full">
                                        <SelectValue placeholder="Select practitioner" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {practitionersList &&
                                        practitionersList.length > 0 ? (
                                          practitionersList.map((prac) => (
                                            <SelectItem
                                              key={
                                                prac.practitioner?.id ||
                                                `prac-${index}`
                                              }
                                              value={
                                                prac.practitioner?.id || ""
                                              }
                                            >
                                              {formatFhirHumanName(
                                                prac.practitioner?.name,
                                              ) || "Unknown Practitioner"}
                                            </SelectItem>
                                          ))
                                        ) : (
                                          <SelectItem
                                            value="no-practitioners"
                                            disabled
                                          >
                                            No practitioners available
                                          </SelectItem>
                                        )}
                                      </SelectContent>
                                    </Select>
                                  );
                                }}
                              />
                            </div>
                          </div>
                        ))}

                        <Button
                          type="button"
                          variant="outline"
                          className="w-full bg-sunken h-11"
                          onClick={handleAddPerformer}
                        >
                          <Plus className="w-4 h-4 mr-2" /> Add Performer
                        </Button>
                      </TabsContent>

                      <TabsContent value="basedOn" className="space-y-2">
                        <div>
                          <h3 className="font-semibold text-sm">Based On</h3>
                          <p className="text-sm text-muted-foreground">
                            Order this fulfils
                          </p>
                        </div>

                        {basedOnFieldArray.fields.length === 0 && (
                          <Alert>
                            <AlertDescription>
                              Nothing added yet.
                            </AlertDescription>
                          </Alert>
                        )}

                        {basedOnFieldArray.fields.map((field, index) => (
                          <div
                            key={field.id}
                            className="border rounded-lg p-3 bg-white space-y-3 relative"
                          >
                            <div className="flex justify-between items-center border-b pb-2">
                              <h4 className="font-semibold">
                                Reference {index + 1}
                              </h4>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemoveBasedOn(index)}
                                aria-label={`Remove based-on reference ${index + 1}`}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                            <div className="space-y-2">
                              <Label>Reference</Label>
                              <Controller
                                name={`basedOn.${index}.reference.reference`}
                                control={control}
                                render={({ field }) => (
                                  <Input
                                    placeholder="e.g. CarePlan/123"
                                    {...field}
                                    value={field.value || ""}
                                  />
                                )}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Display</Label>
                              <Controller
                                name={`basedOn.${index}.reference.display`}
                                control={control}
                                render={({ field }) => (
                                  <Input
                                    placeholder="Description"
                                    {...field}
                                    value={field.value || ""}
                                  />
                                )}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Reference Type</Label>
                              <Controller
                                name={`basedOn.${index}.referenceType`}
                                control={control}
                                render={({ field }) => (
                                  <Select
                                    value={field.value || "CarePlan"}
                                    onValueChange={field.onChange}
                                  >
                                    <SelectTrigger className="w-full">
                                      <SelectValue placeholder="Select type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="CarePlan">
                                        Care Plan
                                      </SelectItem>
                                      <SelectItem value="DeviceRequest">
                                        Device Request
                                      </SelectItem>
                                      <SelectItem value="ImmunizationRecommendation">
                                        Immunization Recommendation
                                      </SelectItem>
                                      <SelectItem value="MedicationRequest">
                                        Medication Request
                                      </SelectItem>
                                      <SelectItem value="NutritionOrder">
                                        Nutrition Order
                                      </SelectItem>
                                      <SelectItem value="ServiceRequest">
                                        Service Request
                                      </SelectItem>
                                    </SelectContent>
                                  </Select>
                                )}
                              />
                            </div>
                          </div>
                        ))}

                        <Button
                          type="button"
                          variant="outline"
                          className="w-full bg-sunken h-11"
                          onClick={handleAddBasedOn}
                        >
                          <Plus className="w-4 h-4 mr-2" /> Add Reference
                        </Button>
                      </TabsContent>

                      <TabsContent value="partOf" className="space-y-2">
                        <div>
                          <h3 className="font-semibold text-sm">Part Of</h3>
                          <p className="text-sm text-muted-foreground">
                            Part of
                          </p>
                        </div>

                        {partOfFieldArray.fields.length === 0 && (
                          <Alert>
                            <AlertDescription>
                              Nothing added yet.
                            </AlertDescription>
                          </Alert>
                        )}

                        {partOfFieldArray.fields.map((field, index) => (
                          <div
                            key={field.id}
                            className="border rounded-lg p-3 bg-white space-y-3 relative"
                          >
                            <div className="flex justify-between items-center border-b pb-2">
                              <h4 className="font-semibold">
                                Reference {index + 1}
                              </h4>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemovePartOf(index)}
                                aria-label={`Remove part-of reference ${index + 1}`}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                            <div className="space-y-2">
                              <Label>Reference</Label>
                              <Controller
                                name={`partOf.${index}.reference.reference`}
                                control={control}
                                render={({ field }) => (
                                  <Input
                                    placeholder="e.g. Procedure/123"
                                    {...field}
                                    value={field.value || ""}
                                  />
                                )}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Display</Label>
                              <Controller
                                name={`partOf.${index}.reference.display`}
                                control={control}
                                render={({ field }) => (
                                  <Input
                                    placeholder="Description"
                                    {...field}
                                    value={field.value || ""}
                                  />
                                )}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label>Reference Type</Label>
                              <Controller
                                name={`partOf.${index}.referenceType`}
                                control={control}
                                render={({ field }) => (
                                  <Select
                                    value={field.value || "Procedure"}
                                    onValueChange={field.onChange}
                                  >
                                    <SelectTrigger className="w-full">
                                      <SelectValue placeholder="Select type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="MedicationAdministration">
                                        Medication Administration
                                      </SelectItem>
                                      <SelectItem value="MedicationDispense">
                                        Medication Dispense
                                      </SelectItem>
                                      <SelectItem value="MedicationStatement">
                                        Medication Statement
                                      </SelectItem>
                                      <SelectItem value="Procedure">
                                        Procedure
                                      </SelectItem>
                                      <SelectItem value="Immunization">
                                        Immunization
                                      </SelectItem>
                                      <SelectItem value="ImagingStudy">
                                        Imaging Study
                                      </SelectItem>
                                    </SelectContent>
                                  </Select>
                                )}
                              />
                            </div>
                          </div>
                        ))}

                        <Button
                          type="button"
                          variant="outline"
                          className="w-full bg-sunken h-11"
                          onClick={handleAddPartOf}
                        >
                          <Plus className="w-4 h-4 mr-2" /> Add Reference
                        </Button>
                      </TabsContent>

                      <TabsContent value="notes" className="space-y-2">
                        <div>
                          <h3 className="font-semibold text-sm">Notes</h3>
                          <p className="text-sm text-muted-foreground">
                            Notes
                          </p>
                        </div>

                        {noteFieldArray.fields.length === 0 && (
                          <Alert>
                            <AlertDescription>
                              No notes added yet.
                            </AlertDescription>
                          </Alert>
                        )}

                        {noteFieldArray.fields.map((field, index) => (
                          <div
                            key={field.id}
                            className="border rounded-lg p-3 bg-white space-y-3 relative"
                          >
                            <div className="flex justify-between items-center border-b pb-2">
                              <h4 className="font-semibold">
                                Note {index + 1}
                              </h4>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() => handleRemoveNote(index)}
                                aria-label={`Remove note ${index + 1}`}
                              >
                                <Trash2 className="w-4 h-4 text-red-500" />
                              </Button>
                            </div>
                            <div className="space-y-2">
                              <Label>Comment</Label>
                              <Controller
                                name={`note.${index}.text`}
                                control={control}
                                render={({ field }) => (
                                  <Textarea
                                    placeholder="Enter your comments here"
                                    {...field}
                                    value={field.value || ""}
                                  />
                                )}
                              />
                            </div>
                          </div>
                        ))}

                        <Button
                          type="button"
                          variant="outline"
                          className="w-full bg-sunken h-11"
                          onClick={handleAddNote}
                        >
                          <Plus className="w-4 h-4 mr-2" /> Add Note
                        </Button>
                      </TabsContent>
                    </Tabs>

                  </SheetDescription>
                </form>
              </FormProvider>
              )}
            </SheetContent>
          </Sheet>
        </div>


        {error ? (
          <div className="flex flex-col items-center font-normal justify-center p-8 text-center space-y-5 pt-[100px]">
            <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />
            <div>
              {/* A refusal names itself and offers no retry. */}
              <h3 className="text-lg font-semibold mb-3">
                {refused ? 'Readings are not available to you' : 'We could not load readings'}
              </h3>
              <p className="text-muted-foreground">{error}</p>
            </div>
            {!refused && (
            <Button
              className="cursor-pointer bg-primary rounded p-2 text-white hover:bg-primary/80 px-4"
              onClick={() => window.location.reload()}
            >
              Retry
            </Button>
            )}
          </div>
        ) : !loading && observationsList.length === 0 ? (
          <div className="p-4 items-center justify-center text-center space-y-4 m-auto pt-[100px]">
            <FileText strokeWidth={1} size={50} className="mx-auto mb-5" />
            <p className="text-lg font-bold">
              No readings or measurements found
            </p>
            <p>
              Nothing has been recorded yet.
            </p>
            {!proxyCannotAdd && (
            <Button className="rounded btn btn-blue" onClick={addObservation}>
              <Plus /> Add
            </Button>
            )}
          </div>
        ) : loading ? (
          <AppSpinner />
        ) : (
          observationsList.length !== 0 && (
            <div className="gap-3 grid grid-cols-12">
              <div className="col-span-12"><RecordPracticeNote view={practiceView} /></div>
              {day && (
                <div className="col-span-12 flex flex-wrap items-center gap-2">
                  <p>Readings on {formatDate(day)}</p>
                  {dayMissing > 0 && (
                    <p>{dayMissing === 1
                      ? "1 reading from History is no longer on this day. It may have been changed or removed."
                      : `${dayMissing} readings from History are no longer on this day. They may have been changed or removed.`}</p>
                  )}
                  <Button type="button" variant="outline" onClick={() => setSearchParams({})}>Show all readings</Button>
                </div>
              )}
              {readingKinds.length > 1 && (
                <div className="col-span-12 flex flex-wrap items-center gap-2">
                  <Label htmlFor="reading-kind">Show</Label>
                  <Select value={shownKind} onValueChange={(kind) => { setReadingKind(kind); setReadingLimit(READINGS_STEP); }}>
                    <SelectTrigger id="reading-kind" className="w-auto min-w-[14rem]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_READING_KINDS}>All readings ({everyReading.length})</SelectItem>
                      {readingKinds.map(([kind, count]) => (
                        <SelectItem key={kind} value={readingKindValue(kind)}>{kind} ({count})</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {orderedReadings.slice(0, readingLimit).map((observation: Observation) => {
                const { text: statusText } = getStatusDisplay(observation);
                // A blood pressure is its two halves; otherwise the stored value, and the parts beside it.
                // Parts become the value only when the stored value has nothing this list can show.
                const pressure = bloodPressureReading(observation, partWords);
                const own = pressure ? undefined : ownValueText(observation);
                const hasParts = (observation.component ?? []).length > 0;
                const partsWords = (observation.component ?? []).map(partWords).join(", ");
                const mainValue = pressure ?? own ?? (hasParts ? partsWords : "");
                const showParts = hasParts && !pressure && own !== undefined;
                const category = getCategoryDisplay(observation);
                const recordedBy = getRecordedBy(observation);
                const reportedSource = selfReportedSourceOf(observation);

                return (
                  <Card
                    className="p-2 col-span-12 lg:col-span-6 gap-2 cursor-pointer hover:bg-muted"
                    key={observation.id}
                    onClick={() => viewObservation(observation)}
                  >
                    <div className="flex justify-between items-center gap-2 text-xs">
                      <p className="text-primary font-semibold">{category}</p>
                      {/* One coloured state: FHIR Observation.status has no "completed" value. A final reading is the normal
                          case, so only an unusual status earns the badge. */}
                      {observation.status !== "final" && <span
                        className={`p-0.5 px-2 ${
                          statusText === "Registered"
                            ? "bg-amber-soft text-amber-ink"
                            : "bg-accent"
                        }`}
                      >
                        {statusText}
                      </span>}
                    </div>
                    <div className="space-y-1 pb-2 border-b">
                      <p className="text-sm font-bold">
                        {withObservationSite(plainReadingName(observation,
                          codedWords(observation?.code) ||
                            getCodeableConceptDisplay(observation?.code) ||
                            "Reading"),
                          observation,
                        )}
                      </p>
                      {showParts && (<p className="text-secondary text-xs">{partsWords}</p>)}
                      {/* The value is what a clinician looks for, so it sits under the name, before the source lines. */}
                      <p className="text-sm font-semibold text-ink-strong flex gap-1 items-center">
                        <Heart size={15} aria-hidden="true" /> {mainValue || "Not provided"}
                      </p>
                      <div className="flex gap-4 items-center text-secondary">
                        <span className="text-xs flex gap-1 items-center">
                          <Calendar size={15} />{" "}
                          {isDateNotGiven(observation, readingTakenAt(observation), patientState?.birthDate)
                            ? DATE_NOT_GIVEN
                            : readingWhenWords(observation, formatDateForDisplay)}
                        </span>
                        {!isDateNotGiven(observation, readingTakenAt(observation), patientState?.birthDate) && formatTimeForDisplay(readingTakenAt(observation)) && (
                          <span className="text-xs flex gap-1 items-center">
                            <Clock size={15} />{" "}
                            {formatTimeForDisplay(readingTakenAt(observation))}
                          </span>
                        )}
                      </div>
                      {recordedBy && (
                        <span className="text-xs flex gap-1 items-center pt-1">
                          <User size={15} /> {recordedBy}
                        </span>
                      )}
                      {!isSimple && reportedSource && (
                        <span className="text-xs flex gap-1 items-center pt-1">{SELF_REPORTED_SOURCE_WORDS[reportedSource].line}</span>
                      )}
                      <span className="text-xs flex gap-1 items-center pt-1"><SourcePractice resource={observation} /></span>
                    </div>
                    <div className="flex justify-end text-secondary gap-2 items-center">
                      {!proxyCannotAdd && (
                      <div className="flex gap-2 items-center">
                        {!observationPractice(observation, readerOrganizationId).fromAnotherPractice && !isFromAnotherHealthSystem(observation) && patientMayEdit(observation) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label="Edit reading"
                          className="size-[23px] rounded p-0 hover:bg-muted cursor-pointer"
                          onClick={(e) => editObservation(e, observation)}
                        >
                          <Edit aria-hidden="true" className="size-[23px] p-1" />
                        </Button>
                        )}
                      </div>
                      )}
                    </div>
                  </Card>
                );
              })}
              {orderedReadings.length > readingLimit && (
                <div className="col-span-12 flex justify-center">
                  <Button type="button" variant="outline" onClick={() => setReadingLimit((limit) => limit + READINGS_STEP)}>
                    Show more readings ({orderedReadings.length - readingLimit} more)
                  </Button>
                </div>
              )}
            </div>
          )
        )}

        {selectedObservation && (
          <Sheet
            open={!!selectedObservation}
            onOpenChange={(open) => {
              if (!open) {
                setShowDisplayModal(false);
                setSelectedObservation(null);
              }
            }}
          >
            <SheetContent className="ak-panel gap-0 overflow-hidden sm:max-w-[700px] sm:min-w-[700px]">
              <FhirObservationDisplay
                observation={selectedObservation}
                isOpen={showDisplayModal}
                history={observationsList}
                showReportedSource={!isSimple}
                onClose={() => {
                  setShowDisplayModal(false);
                  setSelectedObservation(null);
                }}
                headerAction={
                  mayOpenObservationRecord(userRole, USER_ROLES) && selectedObservation.id ? (
                    <button
                      type="button"
                      className="btn btn-blue"
                      onClick={() => navigate(selectedObservation.id as string, { relative: 'path' })}
                    >
                      Open full record
                    </button>
                  ) : null
                }
              />
            </SheetContent>
          </Sheet>
        )}
      </div>
    </>
  );
};

export default Observations;

// import { useNavigate } from 'react-router-dom';
// import { Observation } from 'fhir/r4';
// import { AppSpinner, FhirObservationDisplay, ScrollableTab } from '../../../../components';
// import { formatFhirCodeableConcept } from '../../../../utils/fhirCodeableConcept.tsx';
// import { formatDate } from '../../../../utils/dateUtils.ts';
// import {
// useFhirObservationBroadcast,
// useFhirObservations,
// useFhirObservationTargetedBroadcast
// } from '../../../../hooks';
// import { useAuthServiceContext, useObservationServiceContext } from '../../../../services';

// const Observations = () => {
// const navigate = useNavigate();
// const { userRole, USER_ROLES } = useAuthServiceContext();
// const { getObservationDisplay } = useObservationServiceContext();
// const { loading, error, clearError, observationsList } = useFhirObservations();
// const [isGuideOpen, setIsGuideOpen] = useState<boolean>(false);
// const [selectedObservation, setSelectedObservation] = useState<Observation | null>(null);
// const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);
// const spacerMargin = '24px';

// useFhirObservationBroadcast();
// useFhirObservationTargetedBroadcast({
// observation: selectedObservation || undefined,
// isOpen: showDisplayModal,
// onUpdate: (updatedObservation) => {
// setSelectedObservation(updatedObservation);
// },
// onDelete: () => {
// setShowDisplayModal(false);
// setSelectedObservation(null);
// }
// });

// const viewObservation = (observation: Observation) => {
// setSelectedObservation(observation);
// setShowDisplayModal(true);
// };


// const addObservation = () => {
// navigate('new', { relative: 'path' });
// };

// const isAuthorizedToEdit = () => {
// return userRole && [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON, USER_ROLES.PRACTITIONER].includes(userRole as string);
// };

// const getStatusDisplay = (observation: Observation): { text: string, color?: string } => {
// if (!observation) return { text: 'Unknown' };

// switch (observation.status) {
// case 'final':
// return { text: 'Final', color: '#00a32a' };
// case 'preliminary':
// return { text: 'Preliminary', color: '#e39700' };
// case 'amended':
// return { text: 'Amended', color: '#4f94d4' };
// case 'corrected':
// return { text: 'Corrected', color: '#4f94d4' };
// case 'cancelled':
// return { text: 'Cancelled', color: '#cc1818' };
// case 'entered-in-error':
// return { text: 'Error', color: '#cc1818' };
// case 'registered':
// return { text: 'Registered', color: '#757575' };
// default:
// return { text: observation.status.charAt(0).toUpperCase() + observation.status.slice(1).replace(/-/g, ' ') };
// }
// };

// const getObservationValue = (observation: Observation): string => {
// if (observation.valueQuantity) {
// return `${observation.valueQuantity.value} ${observation.valueQuantity.unit || ''}`;
// } else if (observation.valueCodeableConcept) {
// return formatFhirCodeableConcept(observation.valueCodeableConcept);
// } else if (observation.valueString) {
// return observation.valueString;
// } else if (observation.valueBoolean !== undefined) {
// return observation.valueBoolean ? 'Yes': 'No';
// } else if (observation.valueInteger !== undefined) {
// return observation.valueInteger.toString();
// } else if (observation.valueRange) {
// const low = observation.valueRange.low?.value;
// const high = observation.valueRange.high?.value;
// const unit = observation.valueRange.low?.unit || observation.valueRange.high?.unit || '';
// return `${low || ''} - ${high || ''} ${unit}`;
// } else if (observation.valueRatio) {
// const num = observation.valueRatio.numerator?.value;
// const denom = observation.valueRatio.denominator?.value;
// return `${num || ''}/${denom || ''}`;
// } else if (observation.valueTime) {
// return observation.valueTime;
// } else if (observation.valueDateTime) {
// return formatDate(observation.valueDateTime);
// } else if (observation.component && observation.component.length > 0) {
// return `${observation.component.length} components`;
// }

// return '';
// };

// const getCategoryDisplay = (observation: Observation): string => {
// if (!observation.category || observation.category.length === 0) {
// return '';
// }

// return observation.category.map(cat => formatFhirCodeableConcept(cat)).join(', ');
// };

// return (
// <View style={{ height: '100%' }}>
// <FhirGuide isOpen={isGuideOpen}
// onFinish={() => setIsGuideOpen(false)}
// resourceType="Observation"/>

// <Flex align="center" justify="space-between">
// <FlexBlock>
// </FlexBlock>
// <FlexItem>
// <Button variant="primary"
// icon={info}
// onClick={() => setIsGuideOpen(true)}>
// Help
// </Button>
// </FlexItem>
// {isAuthorizedToEdit() && (
// <FlexItem>
// <Button icon={plus}
// onClick={addObservation}
// variant="primary">
// Add
// </Button>
// </FlexItem>
// )}
// </Flex>
// <Spacer margin="8"/>

// {error && (
// <>
// <Notice status="error" onRemove={clearError}>
// {error}
// </Notice>

// <Spacer margin={spacerMargin}/>
// </>
// )}

// {!loading && observationsList.length === 0 && (
// <>
// <Notice status="info" isDismissible={false}>
// No observations found.
// </Notice>

// <Spacer margin={spacerMargin}/>
// </>
// )}

// {loading ? (
// <AppSpinner/>
// ): (
// <ScrollableTab>
// {observationsList.length !== 0 && (
// <ItemGroup isBordered isSeparated isRounded size='large'>
// {observationsList.map((observation: Observation) => {
// const displayTitle = getObservationDisplay(observation);
// const { text: statusText, color: statusColor } = getStatusDisplay(observation);
// const observationValue = getObservationValue(observation);
// const category = getCategoryDisplay(observation);

// return (
// <Item key={observation.id}
// onClick={() => viewObservation(observation)}>
// <Flex>
// <FlexItem>
// <Icon icon={chartBar}
// size={24}
// style={{
// marginRight: 12,
// color: statusColor
// }}/>
// </FlexItem>
// <FlexBlock>
// <Flex align="center" justify="space-between">
// <FlexItem>
// <Text style={{ fontWeight: 500 }}>
// {displayTitle}
// </Text>
// {observationValue && (
// <Text variant="muted" style={{ display: 'block' }}>
// Value: {observationValue}
// </Text>
// )}
// {category && (
// <Text variant="muted" style={{ display: 'block' }}>
// Category: {category}
// </Text>
// )}
// </FlexItem>
// {isAuthorizedToEdit() && (
// <FlexItem>
// <Button
// variant="secondary"
// size="small"
// icon={edit}
// onClick={(event: React.MouseEvent) => editObservation(event, observation)}
// >
// Edit
// </Button>
// </FlexItem>
// )}
// </Flex>
// </FlexBlock>
// </Flex>
// </Item>
// );
// })}
// </ItemGroup>
// )}
// </ScrollableTab>
// )}

// {selectedObservation && (
// <FhirObservationDisplay
// observation={selectedObservation}
// isOpen={showDisplayModal}
// onClose={() => {
// setShowDisplayModal(false);
// setSelectedObservation(null);
// }}
// />
// )}
// </View>
// );
// };

// export default Observations;
