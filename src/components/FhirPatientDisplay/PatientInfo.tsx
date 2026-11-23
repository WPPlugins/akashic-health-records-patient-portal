import { useState, useEffect, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import { UserRound } from "lucide-react";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Skeleton } from "../../components/ui/skeleton";
import { Patient, Attachment } from "fhir/r4";
import { IValueSet, useValueSetServiceContext } from "../../services/ValueSetService";
import { codedAnswerLabel, maritalStatusWords } from "../../utils/codedAnswerLabel";
import { usePatientServiceContext } from "../../services/PatientService";
import { formatLongDate } from "../../utils/dateUtils";
import { formatFhirHumanName } from "../../utils/fhirHumanName";
import { type EditableFieldOption } from "../FieldHistory/EditableField";
import { ProfileField, ProfileInput, ProfileRow, ProfileRows } from "./ProfileFields";
import { ProfileSection } from "./ProfileSection";
import { ProfilePhotoControl } from "./ProfilePhotoControl";
import { applyDemographics, inMaritalOrder, inSexOrder, listDisplays, readDemographics, type Demographics } from "./demographics";
import { DemographicsEditor } from "./DemographicsEditor";
import { DEMOGRAPHIC_EXTENSIONS } from "./demographics";
import { enrolledLabel } from "../../utils/tribalAffiliation";
import { useSectionEditor, type SectionUpdatePatient } from "./useSectionEditor";
import { interpreterNeededLabel } from "../../utils/interpreterNeeded";
import { PROFILE_HISTORY } from "../../utils/fieldHistory/profileHistoryFields";
import { isDemographicProjection } from "../../utils/patientProjection";

type PatientInfoProps = {
  data: Patient | undefined;
  isLoading: boolean | undefined;
  onPatientUpdated?: (updatedPatient: Patient) => void;
  updatePatient: SectionUpdatePatient;
  onSeen?: (patient: Patient) => void;
  submitting: boolean;
  /** Shows the section without its Edit control. */
  readOnly?: boolean;
  isProxyView?: boolean;
  setSubmitting: (submitting: boolean) => void;
  photo: Attachment | undefined;
  setPhoto: (photo: Attachment | undefined) => void;
};

type NameDraft = {
  prefix: string;
  firstName: string;
  middleName: string;
  lastName: string;
  suffix: string;
};

const PREFIX_OPTIONS: EditableFieldOption[] = [
  { value: "none", label: "None" },
  { value: "Mr", label: "Mr" },
  { value: "Ms", label: "Ms" },
  { value: "Mrs", label: "Mrs" },
  { value: "Dr", label: "Dr" },
  { value: "Prof", label: "Prof" },
];

const SUFFIX_OPTIONS: EditableFieldOption[] = [
  { value: "none", label: "None" },
  { value: "Jr", label: "Jr" },
  { value: "Sr", label: "Sr" },
  { value: "II", label: "II" },
  { value: "III", label: "III" },
  { value: "IV", label: "IV" },
];

const INTERPRETER_OPTIONS: EditableFieldOption[] = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

// "none" is the placeholder select value for an absent prefix/suffix -- normalize it (and any blank
// value) back to `undefined` so it never round-trips into FHIR as the literal string "none".
const normalizePrefixSuffix = (value: string): string | undefined => {
  if (!value || value === "none") return undefined;
  return value;
};

const ensureNonEmptyArray = <T,>(array: T[] | undefined): T[] | undefined => {
  return array && array.length > 0 ? array : undefined;
};

// Prefix, given, middle, family and suffix are edited and saved together as ONE `Patient.name[0]`
// entry, so a name can never be half-saved as two separate writes.
const nameSelect = (
  id: string,
  label: string,
  value: string,
  options: EditableFieldOption[],
  onChange: (value: string) => void,
  disabled: boolean,
) => (
  <ProfileInput id={id} label={label}>
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </ProfileInput>
);

const NameEditor = (
  draft: NameDraft,
  setDraft: (value: NameDraft) => void,
  disabled: boolean,
) => (
  <div className="profile-name">
    {nameSelect("you-prefix", "Prefix", draft.prefix, PREFIX_OPTIONS, (prefix) => setDraft({ ...draft, prefix }), disabled)}
    <ProfileInput id="you-firstName" label="First name">
      <Input className="ak-field"
        id="you-firstName"
        value={draft.firstName}
        disabled={disabled}
        autoFocus
        onChange={(event) => setDraft({ ...draft, firstName: event.target.value })}
      />
    </ProfileInput>
    <ProfileInput id="you-middleName" label="Middle name">
      <Input className="ak-field"
        id="you-middleName"
        value={draft.middleName}
        disabled={disabled}
        onChange={(event) => setDraft({ ...draft, middleName: event.target.value })}
      />
    </ProfileInput>
    <ProfileInput id="you-lastName" label="Last name">
      <Input className="ak-field"
        id="you-lastName"
        value={draft.lastName}
        disabled={disabled}
        onChange={(event) => setDraft({ ...draft, lastName: event.target.value })}
      />
    </ProfileInput>
    {nameSelect("you-suffix", "Suffix", draft.suffix, SUFFIX_OPTIONS, (suffix) => setDraft({ ...draft, suffix }), disabled)}
  </div>
);

type YouDraft = NameDraft & {
  gender: string;
  birthDate: string;
  maritalStatus: string;
  interpreter: "yes" | "no";
  demographics: Demographics;
};

const choiceKey = (system: string | undefined, code: string) => `${system ?? ""}|${code}`;
/** The saved marital answer as a picker value: its system and code, or a stand-in for words saved with no code. */
const savedMaritalKey = (status: Patient["maritalStatus"]) => {
  const coding = status?.coding?.[0];
  if (coding?.code) return choiceKey(coding.system, coding.code);
  return status?.text?.trim() ? "saved" : "";
};

/** The form, filled from a record. */
const youDraftOf = (patient: Patient | undefined): YouDraft => {
  const primaryName = patient?.name?.[0];
  return {
    prefix: primaryName?.prefix?.[0] || "none",
    firstName: primaryName?.given?.[0] ?? "",
    middleName: primaryName?.given?.slice(1).join(" ") ?? "",
    lastName: primaryName?.family ?? "",
    suffix: primaryName?.suffix?.[0] || "none",
    gender: patient?.gender ?? "",
    birthDate: patient?.birthDate ?? "",
    maritalStatus: savedMaritalKey(patient?.maritalStatus),
    // A recorded No (or Unknown) is an answer, not a Yes; only an absent answer reads as No.
    interpreter: interpreterNeededLabel(patient) === "Yes" ? "yes" : "no",
    demographics: readDemographics(patient),
  };
};

type Choices = { options: IValueSet[]; state: "loading" | "ready" | "failed" };
const NO_CHOICES: Choices = { options: [], state: "loading" };

const PatientInfo = ({
  data,
  isLoading,
  updatePatient,
  onSeen,
  submitting,
  setSubmitting,
  photo,
  setPhoto,
  readOnly = false,
  isProxyView = false,
}: PatientInfoProps) => {
  const languagesLabel = isProxyView ? "Languages spoken" : "Languages you speak";
  const valueSetService = useValueSetServiceContext();
  const { extensionUrls } = usePatientServiceContext();
  // Each picker's choices load on their own, so one failed read never empties or retries the other.
  const [genderChoices, setGenderChoices] = useState<Choices>(NO_CHOICES);
  const [maritalChoices, setMaritalChoices] = useState<Choices>(NO_CHOICES);
  const loadChoices = async (url: string, setChoices: Dispatch<SetStateAction<Choices>>) => {
    setChoices((now) => ({ ...now, state: "loading" }));
    try {
      setChoices({ options: await valueSetService.fetchChoiceList(url), state: "ready" });
    } catch {
      setChoices((now) => ({ ...now, state: "failed" }));
    }
  };
  const loadGender = () => loadChoices(valueSetService.valueSetUrls.administrativeGender, setGenderChoices);
  const loadMarital = () => loadChoices(valueSetService.valueSetUrls.maritalStatus, setMaritalChoices);
  const choicesRequested = useRef(false);
  useEffect(() => {
    if (choicesRequested.current) return;
    choicesRequested.current = true;
    void loadGender();
    void loadMarital();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const genderOptions = genderChoices.options;
  const maritalStatusOptions = useMemo(() => inMaritalOrder(maritalChoices.options), [maritalChoices.options]);

  const genderSelectOptions: EditableFieldOption[] = inSexOrder(genderOptions).map((option) => ({
    value: option.code,
    label: option.display,
  }));
  // Labelled for reading; the code (and, on save, the value set's own display) is what is stored. A choice is the
  // saved answer only when its system matches too; an older coding saved with no system is taken as standard.
  const savedMarital = data?.maritalStatus?.coding?.[0];
  const savedMaritalValue = savedMaritalKey(data?.maritalStatus);
  const isSavedMarital = (option: IValueSet) => !!savedMarital?.code && option.code === savedMarital.code
    && (!savedMarital.system || option.system === savedMarital.system);
  const maritalSelectOptions: EditableFieldOption[] = maritalStatusOptions.map((option) => ({
    value: isSavedMarital(option) ? savedMaritalValue : choiceKey(option.system, option.code),
    label: codedAnswerLabel(option),
  }));

  const gender = data?.gender ?? "";
  const genderLabel = genderSelectOptions.find((option) => option.value === gender)?.label
    ?? (gender ? gender.charAt(0).toUpperCase() + gender.slice(1) : "");
  const birthDate = data?.birthDate ?? "";
  const maritalLabel = maritalStatusWords(
    data?.maritalStatus,
    maritalSelectOptions.find((option) => option.value === savedMaritalValue)?.label,
  );
  // A recorded No (or Unknown) is an answer, not a Yes; only an absent answer reads as No.
  const interpreterAnswer = interpreterNeededLabel(data);

  const saved = youDraftOf(data);
  const youEdits = [extensionUrls.interpreterRequired, ...Object.values(DEMOGRAPHIC_EXTENSIONS)];
  /** What You edits, compared at save time against the latest read. */
  const youOf = (patient: Patient) => ({
    name: patient.name,
    gender: patient.gender,
    birthDate: patient.birthDate,
    maritalStatus: patient.maritalStatus,
    communication: patient.communication,
    extension: (patient.extension ?? []).filter((ext) => youEdits.includes(ext.url)),
  });

  // One read of the latest record, every change in this section applied to it, one write: only while this section
  // is as it was when editing opened, and never over another change here. See useSectionEditor.
  const { editing, draft, setDraft, saving, saved: saveConfirmed, error, stale, reloading, open, cancel, save, reload } = useSectionEditor<YouDraft>({
    patient: data,
    pick: youOf,
    draftOf: youDraftOf,
    // Only what the person changed is written, onto the record as it is now: an untouched name keeps its period and
    // extensions, an untouched marital status its other codings, untouched languages their own entries.
    apply: (next, you, opening) => {
      const was = opening.draft;
      const nameChanged = (["prefix", "firstName", "middleName", "lastName", "suffix"] as const).some((key) => you[key] !== was[key]);
      if (nameChanged) {
        const prefixValue = normalizePrefixSuffix(you.prefix);
        const suffixValue = normalizePrefixSuffix(you.suffix);
        // The recorded entry, its use, period and extensions kept; its text described the old name, so it goes.
        const recorded = { ...next.name?.[0] };
        delete recorded.text;
        next.name = [
          {
            ...recorded,
            family: you.lastName,
            given: you.middleName.trim() ? [you.firstName, you.middleName.trim()] : [you.firstName],
            prefix: ensureNonEmptyArray(prefixValue ? [prefixValue] : undefined),
            suffix: ensureNonEmptyArray(suffixValue ? [suffixValue] : undefined),
            use: recorded.use ?? ("official" as const),
          },
          ...(next.name ?? []).slice(1),
        ];
      }
      applyDemographics(next, you.demographics, was.demographics);
      if (you.gender !== was.gender) next.gender = (you.gender || undefined) as Patient["gender"];
      if (you.birthDate !== was.birthDate) next.birthDate = you.birthDate || undefined;
      if (you.maritalStatus !== was.maritalStatus) {
        const marital = maritalStatusOptions.find((_, index) => maritalSelectOptions[index].value === you.maritalStatus);
        if (!you.maritalStatus) next.maritalStatus = undefined;
        else if (marital) {
          next.maritalStatus = { coding: [{ system: marital.system, code: marital.code, display: marital.display }], text: marital.display };
        }
      }
      // Left as recorded unless changed here, so a saved No or Unknown is not dropped by another edit.
      if (you.interpreter !== opening.draft.interpreter) {
        const extensions = (next.extension ?? []).filter((ext) => ext.url !== extensionUrls.interpreterRequired);
        if (you.interpreter === "yes") extensions.push({ url: extensionUrls.interpreterRequired, valueCode: "Y" });
        next.extension = extensions.length ? extensions : undefined;
      }
      return next;
    },
    updatePatient,
    onSeen,
    failure: isProxyView ? "Patient details were not saved" : "Your details were not saved",
  });

  const selectField = (
    id: keyof YouDraft,
    label: string,
    options: EditableFieldOption[],
    placeholder: string,
    choices?: { state: Choices["state"]; savedLabel: string; retry: () => void },
  ) => {
    const value = draft[id] as string;
    // The saved answer stays shown even when the list did not load or does not name it.
    const shown = choices && value && value === saved[id] && !options.some((option) => option.value === value)
      ? [...options, { value, label: choices.savedLabel || value }]
      : options;
    return (
    <ProfileInput id={`you-${id}`} label={label}>
      <Select
        value={draft[id] as string}
        onValueChange={(value) => setDraft({ ...draft, [id]: value })}
        disabled={saving}
      >
        <SelectTrigger id={`you-${id}`}>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {shown.map((option) => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {choices?.state === "failed" && (
        <p role="alert" className="ak-field-error">
          {`We could not load the ${label.toLowerCase()} choices. `}
          <button type="button" className="btn btn-blue-ghost-sm" onClick={choices.retry}>Try again</button>
        </p>
      )}
      {choices?.state === "loading" && !options.length && (
        <p role="status" className="ak-field-help">Loading the choices…</p>
      )}
    </ProfileInput>
    );
  };

  if (isLoading) {
    return (
      <div className="grid grid-cols-2 gap-3 p-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, index) => <Skeleton key={index} className="h-10 w-full rounded" />)}
      </div>
    );
  }

  return (
    <ProfileSection
      title={isProxyView ? "Patient details" : "You"}
      icon={<UserRound aria-hidden="true" />}
      patientId={data?.id}
      canEdit={!readOnly && !submitting}
      editing={editing}
      saving={saving}
      saved={saveConfirmed}
      error={error}
      stale={stale}
      reloading={reloading}
      onReload={() => void reload()}
      onEdit={open}
      onCancel={cancel}
      onSave={() => void save()}
      readView={
        <ProfileRows>
          <div className="profile-fields__row profile-you__identity">
            <ProfilePhotoControl
              data={data}
              name={formatFhirHumanName(data?.name, { emptyText: "" })}
              photo={photo}
              setPhoto={setPhoto}
              updatePatient={updatePatient}
              submitting={submitting}
              setSubmitting={setSubmitting}
              readOnly={readOnly || isDemographicProjection(data)}
            />
            <ProfileField label="Name" path={PROFILE_HISTORY.name} value={formatFhirHumanName(data?.name, { emptyText: "" })} />
          </div>
          <ProfileRow>
            <ProfileField label="Date of birth" path="birthDate" value={formatLongDate(birthDate)} empty="Not given" />
            <ProfileField
              label="Sex"
              path="gender"
              value={genderLabel}
              empty="Not given"
            />
          </ProfileRow>
          <ProfileRow>
            <ProfileField
              label="Marital status"
              path="maritalStatus.coding[0].display"
              value={maritalLabel}
              empty="Not given"
            />
            <ProfileField
              label={languagesLabel}
              path={PROFILE_HISTORY.languages}
              value={listDisplays(saved.demographics.languages)}
              empty="Not given"
            />
          </ProfileRow>
          <ProfileRow>
            <ProfileField label="Interpreter needed" path={PROFILE_HISTORY.interpreterNeeded} value={interpreterAnswer ?? "No"} />
          </ProfileRow>
          <ProfileRow>
            <ProfileField label="Race" path={PROFILE_HISTORY.races} value={listDisplays(saved.demographics.races)} empty="Not given" />
            <ProfileField label="Ethnicity" path={PROFILE_HISTORY.ethnicities} value={listDisplays(saved.demographics.ethnicities)} empty="Not given" />
          </ProfileRow>
          {(saved.demographics.detailedRaces.length > 0 || saved.demographics.detailedEthnicities.length > 0) && (
            <ProfileRow>
              <ProfileField label="Race, in more detail" path={PROFILE_HISTORY.detailedRaces} value={listDisplays(saved.demographics.detailedRaces)} empty="Not given" />
              <ProfileField label="Ethnicity, in more detail" path={PROFILE_HISTORY.detailedEthnicities} value={listDisplays(saved.demographics.detailedEthnicities)} empty="Not given" />
            </ProfileRow>
          )}
          <ProfileRow>
            <ProfileField label="Tribal affiliation" path={PROFILE_HISTORY.tribes} value={listDisplays(saved.demographics.tribes)} empty="Not given" />
            <ProfileField
              label="Enrolled tribe member"
              path={PROFILE_HISTORY.enrolled}
              value={enrolledLabel(saved.demographics.tribes.length > 0, saved.demographics.enrolled)}
              empty="Not given"
            />
          </ProfileRow>
        </ProfileRows>
      }
      editView={
        <div className="profile-section__grid">
          {NameEditor(draft, (next) => setDraft({ ...draft, ...next }), saving)}
          <ProfileInput id="you-birthDate" label="Date of birth">
            <Input className="ak-field"
              id="you-birthDate"
              type="date"
              value={draft.birthDate}
              disabled={saving}
              onChange={(event) => setDraft({ ...draft, birthDate: event.target.value })}
            />
          </ProfileInput>
          {selectField("gender", "Sex", genderSelectOptions, "Select",
            { state: genderChoices.state, savedLabel: genderLabel, retry: () => void loadGender() })}
          {selectField("maritalStatus", "Marital status", maritalSelectOptions, "Select",
            { state: maritalChoices.state, savedLabel: maritalLabel, retry: () => void loadMarital() })}
          {/* A practice without the patient's consent sees these answers but cannot change them; the server keeps them. */}
          {isDemographicProjection(data) ? (
            <p className="text-sm text-muted-foreground">
              Only the patient, a caregiver with full access, or a practice they have given consent to can change languages, interpreter, race, ethnicity and tribe. Ask the patient to update them.
            </p>
          ) : (
            <DemographicsEditor
              languagesLabel={languagesLabel}
              value={draft.demographics}
              onChange={(demographics) => setDraft({ ...draft, demographics })}
              disabled={saving}
              afterLanguages={selectField("interpreter", "Interpreter needed", INTERPRETER_OPTIONS, "Select")}
            />
          )}
        </div>
      }
    />
  );
};

export default PatientInfo;
