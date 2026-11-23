import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import DiscardChangesDialog from "../../../components/DiscardChangesDialog/DiscardChangesDialog";
import { useDirtyReport } from "../../../hooks/useDirtyReport";
import { EMPTY_APPOINTMENT_SETUP, appointmentSetupDraftOf, sameAppointmentSetup, withAppointmentSetupDraft, type AppointmentSetupDraft } from "../../../config/appointmentSetupDraft";
import { CheckboxControl } from "../../../components/ui/checkbox-control";
import { SelectControl } from "../../../components/ui/select-control";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { useFhirHealthcareServices, useFhirLocations } from "../../../hooks";
import { useAuthServiceContext, usePractitionerRoleServiceContext, useScheduleServiceContext } from "../../../services";
import { usePractitionerServiceContext } from "../../../services/PractitionerService";
import { buildScheduleAvailabilityExtensions, getScheduleAvailability } from "../../../services/ScheduleService";
import { todayWhereScheduleRuns } from "../../../utils/scheduleExpiry";
import { onlySites } from "../../../utils/roomLocation";
import { locationTimeZoneOf, practiceTimeZoneOf, timeZoneDisplayName } from "../../../utils/practiceTimezone";
import { formatScheduleDate, initialScheduleHorizon, todayIn } from "../../../utils/initialScheduleHorizon";
import { toServiceActors, toServiceTypeConcepts } from "../../../utils/scheduleServiceActors";
import { describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { HttpError } from "../../../services/HttpService";
import type { HealthcareService, Schedule } from "fhir/r4";
import AddServiceModal from "./AddServiceModal";
import { useServiceCategories, type ServiceCategory } from "../../../config/serviceCategories";
import { servicePracticeCategoryOf } from "../../../config/servicePracticeCategory";
import { PRACTICE_TYPE_SYSTEM } from "../../../utils/staffRoleCatalog";
import { upsertById } from "../../../utils/upsertById";
import { useSeatStanding } from "../../../utils/seatStanding";
import { useOptionalStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import FreeSeatKeeper from "../UsersPage/UserPage/StaffWorkspacesPage/FreeSeatKeeper";

type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";

// Filled in to edit; nothing is bookable until a service is chosen and saved.
const USUAL_WEEK: AppointmentSetupDraft = { ...EMPTY_APPOINTMENT_SETUP, days: ["mon", "tue", "wed", "thu", "fri"], start: "09:00", end: "17:00" };
const DAYS: [Day, string][] = [["mon", "Mon"], ["tue", "Tue"], ["wed", "Wed"], ["thu", "Thu"], ["fri", "Fri"], ["sat", "Sat"], ["sun", "Sun"]];
const ELLIPSIS = String.fromCharCode(8230);
const DOT = String.fromCharCode(183);
const DRAFT_LEFT = "The earlier draft could not be removed; it will be cleared the next time appointment setup is opened.";
const toggle = <T,>(list: T[], value: T, on: boolean): T[] =>
  on ? [...list.filter((item) => item !== value), value] : list.filter((item) => item !== value);

const inCategory = (service: HealthcareService, category: ServiceCategory): boolean =>
  servicePracticeCategoryOf(service) === category.code;

const scheduleShape = (schedule: Schedule): string => [
  `${schedule.planningHorizon?.start?.slice(0, 10)}/${schedule.planningHorizon?.end?.slice(0, 10)}`,
  (schedule.actor ?? []).map((actor) => actor.reference ?? "").sort().join(","),
  getScheduleAvailability(schedule).availableTime
    .map((time) => `${[...(time.daysOfWeek ?? [])].sort().join(",")} ${time.availableStartTime}-${time.availableEndTime}`)
    .sort().join(";"),
].join("|");

// Whether a schedule was published from this draft: same days, times, site and services.
const publishedFrom = (schedule: Schedule, draft: AppointmentSetupDraft): boolean => {
  const refs = (schedule.actor ?? []).map((actor) => actor.reference ?? "");
  const days = [...draft.days].sort().join(",");
  return getScheduleAvailability(schedule).availableTime.some((time) => [...(time.daysOfWeek ?? [])].sort().join(",") === days
      && time.availableStartTime?.slice(0, 5) === draft.start && time.availableEndTime?.slice(0, 5) === draft.end)
    && draft.serviceIds.every((id) => refs.includes(`HealthcareService/${id}`))
    && (!draft.locationId || refs.includes(`Location/${draft.locationId}`));
};

/** Step 5 after the seat: the clinician's services, one location and weekly hours, saved as a 12-month schedule. */
export const FirstClinicianAppointments = ({ practitionerId, practitionerRoleId, name, onDone, onBack, showHeading = true, onDirtyChange }: {
  practitionerId: string;
  practitionerRoleId: string;
  name: string;
  onDone: (warning?: string) => void;
  onBack: () => void;
  showHeading?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) => {
  const { wpOrganization } = useAuthServiceContext();
  const seat = useSeatStanding();
  const needsFreeSeat = seat?.standing === "lapsed" && seat.freeSeatPractitionerId !== practitionerId;
  const mayChooseFreeSeat = useOptionalStaffPermissionServiceContext()?.canManage("clinicians") === true;
  const { healthcareServicesList } = useFhirHealthcareServices();
  const { locationsList } = useFhirLocations();
  const { createSchedule, fetchSchedules, setSchedulesList, transformToFhirSchedule } = useScheduleServiceContext();
  const { fetchPractitioner } = usePractitionerServiceContext();
  const { readPractitionerRole, updatePractitionerRole } = usePractitionerRoleServiceContext();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Services persist first; when the schedule write then fails, a retry writes only the schedule.
  const [servicesSaved, setServicesSaved] = useState(false);
  // A schedule write that got no answer; its fields stay locked until it is found or re-sent.
  const [pendingSchedule, setPendingSchedule] = useState<Schedule | null>(null);
  const locked = saving || pendingSchedule !== null;
  const navigate = useNavigate();
  // Hours already on file are changed in Schedules; this form only adds a first schedule.
  const [filed, setFiled] = useState<Schedule[] | "checking" | "unknown">("checking");
  const [checkRun, setCheckRun] = useState(0);
  // The saved draft, or empty; the form is unsaved while it differs from this.
  const [baseline, setBaseline] = useState<AppointmentSetupDraft>(USUAL_WEEK);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmBack, setConfirmBack] = useState(false);
  // A saved draft read after the owner started editing must not undo what they chose.
  const edited = useRef(false);
  // Service readers change identity when their lists reload (a new service, a new staff member); that must not
  // re-read the draft, hide the form or undo the owner's picks.
  const reads = useRef({ fetchPractitioner, fetchSchedules, readPractitionerRole, updatePractitionerRole });
  reads.current = { fetchPractitioner, fetchSchedules, readPractitionerRole, updatePractitionerRole };
  useEffect(() => {
    if (needsFreeSeat) return;
    let live = true;
    const { fetchPractitioner, fetchSchedules, readPractitionerRole, updatePractitionerRole } = reads.current;
    setFiled("checking");
    Promise.all([
      readPractitionerRole(practitionerRoleId),
      fetchPractitioner(practitionerId).then(({ practitioner }) => fetchSchedules(practitioner)),
    ])
      .then(([role, bundle]) => {
        if (!live) return;
        const onRecord = (bundle.entry ?? []).flatMap(({ resource }) => (resource ? [resource] : []));
        const today = new Date().toISOString().slice(0, 10);
        const draft = appointmentSetupDraftOf(role);
        // A draft outlived by a schedule is stale: it is removed, and never offered again once hours expire.
        const stale = Boolean(draft) && onRecord.some((schedule) => schedule.active !== false
          && ((schedule.planningHorizon?.end?.slice(0, 10) ?? today) >= today || (draft !== null && publishedFrom(schedule, draft))));
        if (stale) void updatePractitionerRole(withAppointmentSetupDraft(role, null)).catch(() => undefined);
        const saved = stale ? null : draft;
        if (saved && !edited.current) {
          // A saved draft reopens exactly as saved, empty days or times included; only a new form starts on the usual week.
          const restored = { ...saved, days: saved.days.filter((day): day is Day => DAYS.some(([code]) => code === day)) };
          setServiceIds(restored.serviceIds);
          setLocationId(restored.locationId);
          setDays(restored.days as Day[]);
          setStart(restored.start);
          setEnd(restored.end);
          setBaseline(restored);
        }
        setFiled(onRecord);
      })
      .catch(() => { if (live) setFiled("unknown"); });
    return () => { live = false; };
  }, [practitionerId, practitionerRoleId, checkRun, needsFreeSeat]);
  const practiceZone = practiceTimeZoneOf(wpOrganization?.current) ?? null;
  // Current means not yet ended where the schedule runs; without a zone the UTC date decides.
  const onFile = Array.isArray(filed) ? filed.find((schedule) => {
    const end = schedule.planningHorizon?.end?.slice(0, 10);
    if (schedule.active === false) return false;
    if (!end) return true;
    const today = todayWhereScheduleRuns(schedule, locationsList ?? [], practiceZone);
    return end >= (today ?? new Date().toISOString().slice(0, 10));
  }) : undefined;
  const existingHours = Array.isArray(filed) ? (onFile ? "found" : "none") : filed;
  const services = healthcareServicesList ?? [];
  const { categories } = useServiceCategories();
  // Services are grouped under the practice categories; one matching none is still listed, under Other services.
  const practiceCodes = (wpOrganization?.current?.type ?? []).flatMap((concept) => concept.coding ?? [])
    .filter((coding) => coding.system === PRACTICE_TYPE_SYSTEM).map((coding) => coding.code);
  const groups = categories.filter((category) => practiceCodes.includes(category.code))
    .map((category) => ({ category, services: services.filter((service) => inCategory(service, category)) }));
  const others = services.filter((service) => !groups.some((group) => group.services.includes(service)));
  // The category a service is being added under: "" when the practice has none, null while closed.
  const [addingTo, setAddingTo] = useState<string | null>(null);
  const sites = onlySites(locationsList ?? []);
  const [serviceIds, setServiceIds] = useState<string[]>([]);
  const [locationId, setLocationId] = useState("");
  const [days, setDays] = useState<Day[]>(USUAL_WEEK.days as Day[]);
  const [start, setStart] = useState(USUAL_WEEK.start);
  const [end, setEnd] = useState(USUAL_WEEK.end);
  const site = sites.find((location) => location.id === (locationId || sites[0]?.id));
  const timeZone = locationTimeZoneOf(site) ?? practiceTimeZoneOf(wpOrganization?.current);
  const horizon = timeZone ? initialScheduleHorizon(todayIn(timeZone)) : null;
  const chosen = services.filter((service) => service.id && serviceIds.includes(service.id));
  const saveHint = !site ? "Add a practice location before setting working hours."
    : !horizon ? "Set this location's time zone before setting working hours."
    : !chosen.length ? "Select at least one service."
    : !days.length ? "Choose at least one working day."
    : !start || !end ? "Enter a start time and an end time."
    : end <= start ? "The end time must be after the start time."
    : undefined;
  const ready = !saveHint;
  const setup: AppointmentSetupDraft = { serviceIds, locationId, days, start, end };
  const dirty = !sameAppointmentSetup(setup, baseline);
  useDirtyReport(dirty, onDirtyChange);

  const serviceBox = (service: HealthcareService) => service.id && (
    <CheckboxControl
      key={service.id}
      label={service.name ?? "Service"}
      checked={serviceIds.includes(service.id)}
      disabled={saving || servicesSaved}
      onChange={(on) => { edited.current = true; setServiceIds((current) => toggle(current, service.id as string, on)); }}
    />
  );
  const addButton = (code: string, label: string) => !servicesSaved && (
    <button type="button" className="btn btn-blue-ghost" disabled={locked} onClick={() => setAddingTo(code)}>{label}</button>
  );

  const saveDraft = async () => {
    setProblem(null);
    setNotice(null);
    setSaving(true);
    try {
      // Only the draft is written: no services on the role and no schedule, so nothing becomes bookable.
      const role = await readPractitionerRole(practitionerRoleId);
      await updatePractitionerRole(withAppointmentSetupDraft(role, setup));
      setBaseline(setup);
      setNotice("Draft saved. These hours are not bookable until you save appointment setup.");
    } catch (error) {
      setProblem(describeWriteFailure(error, "The draft was not saved"));
    } finally {
      setSaving(false);
    }
  };

  // A published schedule supersedes the draft. Removing it is awaited so a failure is said, not hidden.
  const clearDraft = async (): Promise<boolean> => {
    try {
      const role = await readPractitionerRole(practitionerRoleId);
      if (appointmentSetupDraftOf(role)) await updatePractitionerRole(withAppointmentSetupDraft(role, null));
      return true;
    } catch {
      return false;
    }
  };

  const save = async () => {
    if (!ready || !site || !horizon) return;
    setProblem(null);
    setSaving(true);
    let servicesDone = servicesSaved;
    try {
      let role = await readPractitionerRole(practitionerRoleId);
      if (!servicesDone) {
        const held = role.healthcareService ?? [];
        const added = toServiceActors(chosen).filter((ref) => !held.some((item) => item.reference === ref.reference));
        // The draft rides along, so a schedule write that fails can resume from what was entered.
        role = await updatePractitionerRole(withAppointmentSetupDraft({ ...role, healthcareService: [...held, ...added] }, setup));
        setBaseline(setup);
        servicesDone = true;
        setServicesSaved(true);
      }
      const { practitioner } = await fetchPractitioner(practitionerId);
      const schedule = transformToFhirSchedule(
        { planningHorizon: horizon, allowBooking: true, allowPatientSelfBooking: true, allowNewPatientGeneralExam: false },
        practitioner,
        role,
      );
      schedule.actor = [...(schedule.actor ?? []), { reference: `Location/${site.id}`, display: site.name }, ...toServiceActors(chosen)];
      const concepts = toServiceTypeConcepts(chosen);
      if (concepts.length) schedule.serviceType = concepts;
      schedule.extension = [
        ...(schedule.extension ?? []),
        ...buildScheduleAvailabilityExtensions(
          [{ daysOfWeek: days, allDay: false, availableStartTime: `${start}:00`, availableEndTime: `${end}:00` }],
          [],
        ),
      ];
      if (pendingSchedule) {
        // The last attempt may have saved without a reply; find that exact write, else send it again.
        const saved = ((await fetchSchedules(practitioner)).entry ?? [])
          .map((entry) => entry.resource)
          .find((item) => item && item.active !== false && scheduleShape(item) === scheduleShape(pendingSchedule));
        if (saved) {
          setSchedulesList((current) => (current.some((item) => item.id === saved.id) ? current : [...current, saved]));
          onDone((await clearDraft()) ? undefined : DRAFT_LEFT);
          return;
        }
      }
      const attempt = pendingSchedule ?? schedule;
      let created: Schedule;
      try {
        ({ schedule: created } = await createSchedule(attempt));
      } catch (error) {
        // Only a write with no answer may have landed.
        setPendingSchedule(error instanceof HttpError ? null : attempt);
        throw error;
      }
      setSchedulesList((current) => upsertById(current, created));
      onDone((await clearDraft()) ? undefined : DRAFT_LEFT);
    } catch (error) {
      setProblem(servicesDone
        ? `Their services were saved, but the working hours were not. ${describeWriteFailure(error, "Save again to add the hours.")}`
        : describeWriteFailure(error, "The appointment setup was not saved"));
    } finally {
      setSaving(false);
    }
  };

  const requestBack = () => (dirty ? setConfirmBack(true) : onBack());
  const discardDialog = confirmBack && (
    <DiscardChangesDialog
      description="Appointment setup has not been saved."
      onKeepEditing={() => setConfirmBack(false)}
      onDiscard={() => { setConfirmBack(false); onBack(); }}
    />
  );

  if (needsFreeSeat) {
    return (
      <div className="first-clinician__form">
        {showHeading && <h3 className="first-clinician__heading">Set up clinician appointments</h3>}
        <FreeSeatKeeper practitionerId={practitionerId} staffName={name} seated mayChoose={mayChooseFreeSeat} />
        <OverlayActions className="first-clinician__form-actions">
          <button type="button" className="first-clinician__link first-clinician__back" onClick={requestBack} disabled={saving}>Back</button>
        </OverlayActions>
        {discardDialog}
      </div>
    );
  }

  if (existingHours !== "none") {
    return (
      <div className="first-clinician__form">
        {showHeading && <h3 className="first-clinician__heading">Set up clinician appointments</h3>}
        <p className="first-clinician__detail">{name}</p>
        {existingHours === "checking" && <p className="first-clinician__muted">Checking for working hours already on file{ELLIPSIS}</p>}
        {existingHours === "found" && <p className="first-clinician__muted">Working hours are already on file for this clinician. Change them in Schedules.</p>}
        {existingHours === "unknown" && <p className="first-clinician__muted">We could not check whether this clinician already has working hours.</p>}
        <OverlayActions className="first-clinician__form-actions">
          <button type="button" className="first-clinician__link first-clinician__back" onClick={requestBack} disabled={saving}>Back</button>
          {existingHours === "found" && <button type="button" className="btn btn-blue" onClick={() => navigate("/dashboard/schedules", { state: { openScheduleId: onFile?.id } })}>Open Schedules</button>}
          {existingHours === "unknown" && <button type="button" className="btn btn-blue" onClick={() => setCheckRun((run) => run + 1)}>Try again</button>}
        </OverlayActions>
        {discardDialog}
      </div>
    );
  }

  return (
    <div className="first-clinician__form">
      {showHeading && <h3 className="first-clinician__heading">Set up clinician appointments</h3>}
      <p className="first-clinician__detail">{name}</p>
      {problem && <DismissibleAlert status="error" onDismiss={() => setProblem(null)}>{problem}</DismissibleAlert>}
      {notice && !dirty && <DismissibleAlert status="success" onDismiss={() => setNotice(null)}>{notice}</DismissibleAlert>}
      <div className="first-clinician__field">
        <Label>Services this clinician provides</Label>
        <p className="first-clinician__hint">
          {servicesSaved
            ? "These services are saved. Change them later on the staff record."
            : "Add the services this clinician provides under your practice's categories."}
        </p>
        {groups.map(({ category, services: listed }) => (
          <div key={category.code} className="first-clinician__field">
            <p className="first-clinician__detail">{category.display}</p>
            {listed.length === 0 && <p className="first-clinician__muted">No services under this category yet.</p>}
            {listed.map(serviceBox)}
            {addButton(category.code, "Add a service under this category")}
          </div>
        ))}
        {(others.length > 0 || groups.length === 0) && (
          <div className="first-clinician__field">
            {groups.length > 0 && <p className="first-clinician__detail">Other services</p>}
            {groups.length === 0 && services.length === 0 && <p className="first-clinician__muted">Your practice has no services yet.</p>}
            {others.map(serviceBox)}
            {groups.length === 0 && addButton("", "Add a service")}
          </div>
        )}
      </div>
      <SelectControl
        label="Location"
        value={site?.id ?? ""}
        options={sites.map((location) => ({ label: location.name ?? "Location", value: location.id ?? "" }))}
        onChange={(value) => { edited.current = true; setLocationId(value); }}
        disabled={locked}
      />
      {timeZone && <p className="first-clinician__hint">{`Time zone ${DOT} ${timeZoneDisplayName(timeZone)}`}</p>}
      <div className="first-clinician__field" role="group" aria-labelledby="first-clinician-days">
        <Label id="first-clinician-days">Working days</Label>
        <div className="first-clinician__days">
          {DAYS.map(([code, label]) => (
            <button key={code} type="button" className="first-clinician__day" aria-pressed={days.includes(code)} disabled={locked}
              onClick={() => { edited.current = true; setDays((current) => toggle(current, code, !current.includes(code))); }}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="first-clinician__row">
        <div className="first-clinician__field">
          <Label htmlFor="first-clinician-start">Start time</Label>
          <Input id="first-clinician-start" type="time" value={start} onChange={(event) => { edited.current = true; setStart(event.target.value); }} disabled={locked} />
        </div>
        <div className="first-clinician__field">
          <Label htmlFor="first-clinician-end">End time</Label>
          <Input id="first-clinician-end" type="time" value={end} onChange={(event) => { edited.current = true; setEnd(event.target.value); }} disabled={locked} />
        </div>
      </div>
      {horizon && (
        <p className="first-clinician__hint">
          {`Available from ${formatScheduleDate(horizon.start)} to ${formatScheduleDate(horizon.end)} (12 months). Times use the location's time zone. Change these dates and add more availability in Schedules.`}
        </p>
      )}
      {saveHint && <p id="first-clinician-save-help" className="first-clinician__muted" role="status">{saveHint}</p>}
      <OverlayActions className="first-clinician__form-actions">
        <button type="button" className="first-clinician__link first-clinician__back" onClick={requestBack} disabled={saving}>Back</button>
        <button type="button" className="btn btn-green-ghost" disabled={locked || !dirty} onClick={() => void saveDraft()}>
          Save draft
        </button>
        <button type="button" className="btn btn-green" disabled={saving || !ready} aria-describedby={saveHint ? "first-clinician-save-help" : undefined} onClick={() => void save()}>
          {saving ? `Saving${ELLIPSIS}` : "Save appointment setup"}
        </button>
      </OverlayActions>
      {discardDialog}
      {addingTo !== null && (
        <AddServiceModal
          initialCategoryCode={addingTo || undefined}
          onRequestClose={() => setAddingTo(null)}
          onSaved={(saved) => {
            const id = saved.id;
            if (!id) return;
            edited.current = true;
            setServiceIds((current) => toggle(current, id, true));
          }}
        />
      )}
    </div>
  );
};

export default FirstClinicianAppointments;
