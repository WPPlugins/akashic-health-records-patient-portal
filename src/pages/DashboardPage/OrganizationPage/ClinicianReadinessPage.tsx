import { useEffect, useMemo } from "react";
import { onPractitionerRolesChanged } from "../../../utils/practitionerRolesChanged";
import { useNavigate } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import type { Bundle, Location, PractitionerRole } from "fhir/r4";
import { useFhirHealthcareServices, useFhirLocations, useFhirPractitioners, useFhirSchedules } from "../../../hooks";
import { useStaffBookabilityContext } from "../../../hooks/useStaffBookabilityContext";
import { usePhotoUrl } from "../../../hooks/usePhotoUrl";
import { useStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import type { PractitionerWithRoles } from "../../../services/PractitionerService";
import { resolveScope, type Combination } from "../../../utils/booking/bookabilityScopes";
import { summarizeServiceOffers, unavailableServiceReasons } from "../../../utils/booking/serviceOffers";
import { resolveProviderSetupChain, type ChainLink, type ChainLinkId } from "../../../utils/booking/providerSetupChain";
import { blockerCopy } from "../../../utils/booking/bookabilityCopy";
import { fixGuidance } from "../../../utils/booking/blockerFixOwner";
import { isPatientOnly, type BookabilityBlocker } from "../../../utils/booking/bookabilityReasons";
import { isClinicianEnabled } from "../../../utils/clinicianEnabled";
import { practitionerIdOfRole, seatCapacityAdmits, useSeatStanding, type SeatStanding } from "../../../utils/seatStanding";
import { useAuthServiceContext } from "../../../services";
import { locationTimeZoneOf, practiceTimeZoneOf, timeZoneDisplayName } from "../../../utils/practiceTimezone";
import { formatScheduleDate } from "../../../utils/initialScheduleHorizon";
import { hoursEndingSoon, todayWhereScheduleRuns } from "../../../utils/scheduleExpiry";
import { onlySites } from "../../../utils/roomLocation";
import { isSearchTruncated } from "../../../utils/fetchAllPagesAsBundle";
import { isAsOfIncomplete } from "../../../utils/searchTruncation";
import { mayMissRecentWrite } from "../../../utils/recentWritesUnresolved";
import { formatFhirCodeableConcept } from "../../../utils/fhirCodeableConcept";
import { formatFhirHumanName } from "../../../utils/fhirHumanName";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { Spinner } from "../../../components/ui/spinner";

type ClinicianReadiness = {
  entry: PractitionerWithRoles;
  name: string;
  roleLabel: string;
  inPersonReady: boolean;
  telehealthReady: boolean;
  telehealthOff: boolean;
  telehealthReason?: string;
  telehealthAction?: ReasonAction;
  /** Why in-person visits cannot be booked, when no earlier setup step already says so. */
  inPersonReason?: string;
  inPersonAction?: ReasonAction;
  missingStep?: ChainLink;
  /** Their only active schedule, so Schedules can open straight to it. */
  scheduleId?: string;
  services: string[];
  locations: string[];
  scheduleReady: boolean;
  /** The last day of their hours, when that is within 30 days. */
  hoursEnd?: string;
};

// Where each reason is fixed. Keyed on the resolver's typed codes, never on the copy.
type ReasonAction = { to: "staff"; tab: "workspaces" | "services" } | { to: "schedules" } | { to: "bookingRules" } | { to: "locations" };

// A practice may see patients only by video; this says what is missing without asking it to open a site.
const NO_SITE_REASON = "This practice has no in-person location yet, so in-person visits cannot be booked. Add one in Locations if this clinician sees patients in person.";
const ONLY_VIDEO_HOURS_REASON = "Their schedule holds hours only at the video location, so there is no in-person time to book.";

const STEP_ACTION: Record<ChainLinkId, ReasonAction> = {
  workspace: { to: "staff", tab: "workspaces" },
  clinicianSeat: { to: "staff", tab: "workspaces" },
  servicesAssigned: { to: "staff", tab: "services" },
  scheduleWithHours: { to: "schedules" },
  blockOffersServices: { to: "schedules" },
};

const blockerAction = (code: BookabilityBlocker | undefined): ReasonAction | undefined => {
  switch (code) {
    case "ORG_TELEHEALTH_DISABLED": return { to: "bookingRules" };
    case "ROLE_INACTIVE":
    case "NO_CLINICIAN_SEAT": return { to: "staff", tab: "workspaces" };
    case "PRACTITIONER_NOT_OFFERING_SERVICE": return { to: "staff", tab: "services" };
    case "BLOCK_BOOKING_DISABLED":
    case "BLOCK_DOES_NOT_OFFER_SERVICE":
    case "NO_SCHEDULE_AT_LOCATION":
    case "NO_VIRTUAL_LOCATION_ON_BLOCK":
    case "NEW_PATIENT_EXAM_NO_ELIGIBLE_BLOCK":
    case "BLOCK_NO_HOURS":
    case "BLOCK_NO_PLANNING_HORIZON":
    case "BLOCK_HORIZON_EXPIRED": return { to: "schedules" };
    default: return undefined;
  }
};

const seatRole = (entry: PractitionerWithRoles, standing: SeatStanding | null): PractitionerRole | undefined =>
  standing ? entry.roles.find((r) => r.active !== false && isClinicianEnabled(r)
    && seatCapacityAdmits(practitionerIdOfRole(r), standing)) : undefined;

const initialsOf = (name: string): string => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  return words.length === 1 ? words[0].slice(0, 2).toUpperCase() : (words[0][0] + words[words.length - 1][0]).toUpperCase();
};

const ClinicianAvatar = ({ entry, name }: { entry: PractitionerWithRoles; name: string }) => {
  const photo = entry.practitioner.photo?.[0];
  const { url } = usePhotoUrl(photo, "practitioner");
  return (
    <span aria-hidden className="ak-avatar ak-avatar--desk">
      {photo ? <img src={url} alt="" /> : <span className="ak-avatar__fallback">{initialsOf(name)}</span>}
    </span>
  );
};

const isWhole = (bundle: Pick<Bundle, "link">) => !isSearchTruncated(bundle) && !isAsOfIncomplete(bundle) && !mayMissRecentWrite(bundle);

// Every verdict comes from the booking resolver the patient flow uses: in person and telehealth are
// resolveScope's own service x location combinations, split on the practice's video location, and
// the reason is the first unmet step of resolveProviderSetupChain. While loading or after a failed
// read the rows are not an answer, so callers must check both flags before reading them.
export type ClinicianReadinessReads = {
  practitioners: ReturnType<typeof useFhirPractitioners>;
  services: ReturnType<typeof useFhirHealthcareServices>;
  locations: ReturnType<typeof useFhirLocations>;
};

export const useClinicianReadiness = (sharedReads?: ClinicianReadinessReads, { explainUnavailable = false } = {}) => {
  const seatStanding = useSeatStanding();
  const autoLoad = !sharedReads;
  const practitionerRead = useFhirPractitioners({ autoLoad });
  const serviceRead = useFhirHealthcareServices({ autoLoad });
  const locationRead = useFhirLocations({ autoLoad });
  const { practitionersList, practitionersBundle, loading: practitionersLoading, error: practitionersError, loadPractitioners, readCurrentPractitioners } = sharedReads?.practitioners ?? practitionerRead;
  const {
    schedulesList, schedulesBundle, loading: schedulesLoading, error: schedulesError,
    restricted: schedulesRestricted, loadSchedules,
  } = useFhirSchedules();
  const { healthcareServicesList, healthcareServicesBundle, loading: servicesLoading, error: servicesError, loadHealthcareServices } = sharedReads?.services ?? serviceRead;
  const { wpOrganization, currentOrganization } = useAuthServiceContext();
  const { locationsList, locationsBundle, loading: locationsLoading, error: locationsError, loadLocations } = sharedReads?.locations ?? locationRead;

  // A seat or setup saved elsewhere on the page changes the roles this reads.
  useEffect(() => onPractitionerRolesChanged(() => void loadPractitioners?.(true)), [loadPractitioners]);

  const seatHolders = useMemo(
    () => practitionersList.filter((entry) => seatRole(entry, seatStanding) !== undefined),
    [practitionersList, seatStanding],
  );
  // Only a whole catalogue proves a service outside it is gone; a partial one says nothing about what it left out.
  const catalogue = healthcareServicesBundle && isWhole(healthcareServicesBundle) ? healthcareServicesList : undefined;
  const ctx = useStaffBookabilityContext({
    practitioners: practitionersList,
    healthcareServicesList,
    healthcareServicesComplete: catalogue !== undefined,
    locationCount: onlySites(locationsList).length,
    locationsList,
  });

  const resolved = useMemo(() => {
    if (schedulesRestricted) return { readiness: [], serviceOffers: undefined };
    const locationById = new Map<string, Location>(locationsList.filter((l) => l.id).map((l) => [l.id as string, l]));
    const serviceById = new Map(healthcareServicesList.filter((s) => s.id).map((s) => [s.id as string, s]));
    const locationNameById = new Map([...locationById].map(([id, l]) => [id, l.name ?? id]));
    const practitionerNameById = new Map(
      seatHolders.map((e) => [e.practitioner.id ?? "", e.practitioner.name?.[0] ? formatFhirHumanName(e.practitioner.name[0]) : ""]),
    );
    const practiceZone = practiceTimeZoneOf(wpOrganization?.current);
    const virtualId = ctx.telehealth?.virtualLocationId;
    const siteCount = onlySites(locationsList).length;
    // An all-locations block covers the practice's physical sites and never its video location (matchSchedules),
    // so it is in person exactly when there is a site to be in.
    const isInPerson = (c: { locationId?: string }) => (c.locationId === undefined ? siteCount > 0 : c.locationId !== virtualId);

    const serviceCombinations: Combination[] = [];
    const readiness = seatHolders.map((entry): ClinicianReadiness => {
      const id = entry.practitioner.id ?? "";
      const name = practitionerNameById.get(id) || "Unnamed clinician";
      const role = seatRole(entry, seatStanding);
      const { combinations } = resolveScope(
        { kind: "practitioner", practitionerId: id },
        { schedules: schedulesList, ctx, practitionerNameById, locationNameById },
      );
      serviceCombinations.push(...combinations);
      const inPersonReady = combinations.some((c) => c.staffBookable && isInPerson(c));
      const virtualCombos = virtualId ? combinations.filter((c) => c.locationId === virtualId) : [];
      const telehealthReady = virtualCombos.some((c) => c.staffBookable);
      // Readiness is staff bookability, so a reason may only be one that stops staff too.
      const staffBlockers = (combos: typeof combinations) => combos.flatMap((c) => c.blockers).filter((code) => !isPatientOnly(code));
      const firstVirtualBlocker: BookabilityBlocker | undefined = staffBlockers(virtualCombos)[0];
      const telehealthBlocker: BookabilityBlocker | undefined = telehealthReady
        ? undefined
        : !ctx.telehealth?.orgEnabled
          ? "ORG_TELEHEALTH_DISABLED"
          : firstVirtualBlocker ?? "NO_VIRTUAL_LOCATION_ON_BLOCK";
      const telehealthReason = telehealthBlocker ? blockerCopy(telehealthBlocker) : undefined;
      // The same combinations as the verdict, read for their first in-person blocker rather than guessed from the facts below.
      const inPersonCombos = combinations.filter(isInPerson);
      const firstInPersonBlocker: BookabilityBlocker | undefined = staffBlockers(inPersonCombos)[0];
      const inPerson: { reason: string; action?: ReasonAction } | undefined = inPersonReady
        ? undefined
        : firstInPersonBlocker
          ? { reason: blockerCopy(firstInPersonBlocker), action: blockerAction(firstInPersonBlocker) }
          : siteCount === 0
            ? { reason: NO_SITE_REASON, action: { to: "locations" } }
            : virtualId && combinations.length > 0 && combinations.every((c) => c.locationId === virtualId)
              ? { reason: ONLY_VIDEO_HOURS_REASON, action: { to: "schedules" } }
              : undefined;
      const activeSchedules = schedulesList.filter((s) => s.active !== false && (s.actor ?? []).some((a) => a.reference === `Practitioner/${id}`));
      const chain = resolveProviderSetupChain(entry, schedulesList, ctx, catalogue);
      const serviceRefs = entry.roles.flatMap((r) => r.healthcareService ?? []);
      const locationRefs = entry.roles.flatMap((r) => r.location ?? []);
      return {
        entry,
        name,
        roleLabel: formatFhirCodeableConcept(role?.code?.[0]) || "Clinician",
        inPersonReady,
        telehealthReady,
        telehealthOff: telehealthBlocker === "ORG_TELEHEALTH_DISABLED",
        telehealthReason,
        telehealthAction: blockerAction(telehealthBlocker),
        inPersonReason: inPerson?.reason,
        inPersonAction: inPerson?.action,
        missingStep: chain.find((link) => !link.done),
        scheduleId: activeSchedules.length === 1 ? activeSchedules[0].id : undefined,
        services: [...new Set(serviceRefs.map((ref) => {
          const service = serviceById.get(ref.reference?.split("/")[1] ?? "");
          const name = service?.name || ref.display;
          return name ? `${name}${service?.active === false ? " (inactive)" : ""}` : "";
        }).filter(Boolean))],
        locations: [...new Set(locationRefs.map((ref) => {
          const location = locationById.get(ref.reference?.split("/")[1] ?? "");
          if (!location) return ref.display ?? "";
          const zone = locationTimeZoneOf(location);
          return zone ? `${location.name ?? ""} (${timeZoneDisplayName(zone)})` : location.name ?? "";
        }).filter(Boolean))],
        scheduleReady: chain.find((link) => link.id === "scheduleWithHours")?.done ?? false,
        hoursEnd: hoursEndingSoon(schedulesList, id, (schedule) => todayWhereScheduleRuns(schedule, locationsList, practiceZone)),
      };
    });
    return { readiness, serviceOffers: summarizeServiceOffers(healthcareServicesList, serviceCombinations) };
  }, [seatHolders, seatStanding, schedulesList, schedulesRestricted, ctx, healthcareServicesList, catalogue, locationsList, wpOrganization]);

  // The telehealth verdict reads the practice's policy from currentOrganization. Until that is this
  // practice's organization, an absent policy would read as video switched off, so it is still checking.
  const doorId = wpOrganization?.current?.id;
  const organizationPending = !currentOrganization?.id || (Boolean(doorId) && currentOrganization.id !== doorId);

  // A failure counts only while its list is still missing: these lists are shared, and another
  // reader's retry may already have loaded what this one failed to.
  const error = Boolean(
    schedulesRestricted ||
    seatStanding?.standing === 'unknown' ||
    (practitionersError && !practitionersBundle) ||
      (schedulesError && !schedulesBundle) ||
      (servicesError && !healthcareServicesBundle) ||
      (locationsError && !locationsBundle) ||
      // A list the API could not answer whole would give a settled verdict on what it left out.
      [practitionersBundle, schedulesBundle, healthcareServicesBundle, locationsBundle].some((bundle) => bundle && !isWhole(bundle)),
  );
  // The list hooks report not-loading before their first fetch starts, so a missing bundle is
  // still loading too.
  const loading =
    !error &&
    (organizationPending || !seatStanding || practitionersLoading || schedulesLoading || servicesLoading || locationsLoading ||
      !practitionersBundle || !schedulesBundle || !healthcareServicesBundle || !locationsBundle);
  const serviceOffers = !loading && !error ? resolved.serviceOffers : undefined;
  const unavailableReasons = useMemo(() => explainUnavailable && serviceOffers
    ? unavailableServiceReasons(serviceOffers.unbookable, schedulesList, ctx)
    : undefined, [explainUnavailable, serviceOffers, schedulesList, ctx]);
  const evidence = useMemo(() => ({
    practitionersBundle, schedulesBundle: schedulesRestricted ? undefined : schedulesBundle, healthcareServicesBundle, locationsBundle,
    seatStanding, currentOrganization, organization: wpOrganization?.current,
  }), [practitionersBundle, schedulesBundle, schedulesRestricted, healthcareServicesBundle, locationsBundle,
    seatStanding, currentOrganization, wpOrganization?.current]);
  // Every list again, forced: the failed one is not named, and a partial answer would be a guess.
  const retry = () => {
    void loadPractitioners?.(true);
    void loadSchedules?.(true);
    void loadHealthcareServices?.(true);
    void loadLocations?.(true);
  };
  return {
    readiness: resolved.readiness,
    readCurrentPractitioners,
    practitionersList,
    serviceOffers,
    unavailableReasons,
    loading, error, retry, evidence, schedulesRestricted,
  };
};

// admin-v2 "Clinician appointment readiness status" (2026-09-18 ruling). A loading or failed read
// never renders as zero seats or as ready.
// Booking rules is a Practice Dashboard panel, so only a parent that hosts it can open it.
type BookingRulesLink = { onOpenBookingRules?: () => void };

export const ClinicianReadinessContent = ({ onOpenBookingRules, read }: BookingRulesLink & {
  read: ReturnType<typeof useClinicianReadiness>;
}) => {
  const navigate = useNavigate();
  const { canView, canManage, schedulesScope } = useStaffPermissionServiceContext();
  const { readiness, loading, error, retry, schedulesRestricted } = read;

  if (loading) {
    const progress = "Checking services and working hours. This can take a moment.";
    return (
      <div className="flex min-h-36 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner label={progress} />
        <span aria-hidden="true">{progress}</span>
      </div>
    );
  }

  if (schedulesRestricted) {
    return <DismissibleAlert status="info">Clinician readiness needs access to all practice schedules.</DismissibleAlert>;
  }

  if (error) {
    return (
      <DismissibleAlert status="error">
        <span className="flex flex-col items-start gap-1.5">
          <span>Clinician readiness could not be checked. Nothing here has changed.</span>
          <button type="button" className="btn btn-blue-ghost-sm" onClick={retry}>Try again</button>
        </span>
      </DismissibleAlert>
    );
  }

  if (readiness.length === 0) {
    return (
      <div className="space-y-3 rounded-lg border p-6 text-center">
        <p className="text-sm font-semibold">No active clinician seats</p>
        <p className="text-sm text-muted-foreground">A clinician needs an active seat before patients can book them. Your first clinician seat is free.</p>
        <button type="button" className="btn btn-blue-ghost" onClick={() => navigate("/dashboard/staff")}>
          Go to Staff
        </button>
      </div>
    );
  }

  // Name order inside each group; the read order differed between two loads of the same practice.
  const byName = (a: ClinicianReadiness, b: ClinicianReadiness) => a.name.localeCompare(b.name);
  const blocked = readiness.filter((r) => !r.inPersonReady && !r.telehealthReady).sort(byName);
  const ready = readiness.filter((r) => r.inPersonReady || r.telehealthReady).sort(byName);
  const included = Math.min(1, readiness.length);
  const paid = readiness.length - included;

  const statusClass = (ok: boolean) => (ok ? "text-sage-ink" : "text-warning");

  // Each destination keeps its own permission; one the viewer cannot reach becomes guidance, never a link.
  const mayReach = (action: ReasonAction, r: ClinicianReadiness) =>
    action.to === "staff" ? canView("staff") && Boolean(r.entry.practitioner.id)
      : action.to === "schedules" ? canView("schedules") && schedulesScope === "all"
        : action.to === "locations" ? canManage("organization")
        : canManage("organization") && Boolean(onOpenBookingRules);
  const open = (action: ReasonAction, r: ClinicianReadiness) => {
    if (action.to === "staff") navigate(`/dashboard/staff/${r.entry.practitioner.id}/${action.tab}`);
    else if (action.to === "locations") navigate("/dashboard/organization/locations");
    else if (action.to === "schedules") navigate("/dashboard/schedules", r.scheduleId ? { state: { openScheduleId: r.scheduleId } } : undefined);
    else onOpenBookingRules?.();
  };
  const offersSchedules = (r: ClinicianReadiness) =>
    (r.missingStep && STEP_ACTION[r.missingStep.id].to === "schedules") || r.telehealthAction?.to === "schedules"
    || (!r.missingStep && r.inPersonAction?.to === "schedules");
  const actionLabel = (action: ReasonAction) =>
    action.to === "staff" ? (action.tab === "workspaces" ? "Open workspaces" : "Open assigned services")
      : action.to === "schedules" ? "Open Schedules"
        : action.to === "locations" ? "Open Locations" : "Open Booking rules";
  const renderAction = (action: ReasonAction | undefined, r: ClinicianReadiness) => {
    if (!action) return null;
    const guidance = action.to === "bookingRules"
      ? fixGuidance("ORG_TELEHEALTH_DISABLED", canManage("organization")).text
      : undefined;
    const reachable = mayReach(action, r);
    return <>
      {(guidance || !reachable) && (
        <span className="block pt-1 text-xs text-muted-foreground">{guidance ?? "A practice administrator needs to update this."}</span>
      )}
      {reachable && (
        <span className="block pt-1.5">
          <button type="button" className="btn btn-blue-ghost" onClick={() => open(action, r)}>{actionLabel(action)}</button>
        </span>
      )}
    </>;
  };

  const renderRow = (r: ClinicianReadiness, isBlocked: boolean) => (
    <details key={r.entry.practitioner.id} className={`group ak-card ak-card--panel${isBlocked ? " ak-card--edge ak-card--open" : ""}`}>
      <summary className="block cursor-pointer list-none">
        <span className="flex items-center gap-2.5">
          <ClinicianAvatar entry={r.entry} name={r.name} />
          <span className="min-w-0 flex-1">
            <span className="block ak-card__title ak-link">{r.name}</span>
            <span className="ak-card__meta">{r.roleLabel} · clinician seat</span>
          </span>
          <ChevronDown aria-hidden className="ak-chev" />
        </span>
        {/* The modes sit at the card's inset, under the avatar, as the deck draws them. */}
        <span className="flex flex-wrap gap-x-[18px] gap-y-1.5 pt-3 text-xs">
          <span className={statusClass(r.inPersonReady)}>In person · {r.inPersonReady ? "ready" : "not ready"}</span>
          {r.telehealthOff ? <span className="text-muted-foreground">Video off</span> : (
            <span className={statusClass(r.telehealthReady)}>{r.telehealthReady ? "Video visits ready" : "Video visits need setup"}</span>
          )}
        </span>
        {r.hoursEnd && (
          <span className="mt-1 block text-xs text-amber-ink">{`Hours end ${formatScheduleDate(r.hoursEnd)}. Extend them in Schedules so this clinician stays bookable.`}</span>
        )}
      </summary>
      <dl className="mt-3.5 space-y-2 border-t pt-2.5 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Services</dt>
          <dd>{r.services.length ? r.services.join(", ") : "No services assigned"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Location</dt>
          <dd>{r.locations.length ? r.locations.join(", ") : "No location assigned"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Availability</dt>
          <dd>{r.scheduleReady ? "Has a schedule with hours and dates" : "No schedule with hours and dates yet"}</dd>
        </div>
        {r.missingStep && (
          <div>
            <dt className="text-xs text-muted-foreground">Next step · {r.missingStep.label}</dt>
            <dd>
              {r.missingStep.detail}
              {renderAction(STEP_ACTION[r.missingStep.id], r)}
            </dd>
          </div>
        )}
        {/* Only when no setup step above already names what to do first. */}
        {!r.missingStep && !r.inPersonReady && r.inPersonReason && (
          <div>
            <dt className="text-xs text-muted-foreground">In person</dt>
            <dd>
              {r.inPersonReason}
              {renderAction(r.inPersonAction, r)}
            </dd>
          </div>
        )}
        {!r.telehealthReady && r.telehealthReason && (
          <div>
            <dt className="text-xs text-muted-foreground">Telehealth</dt>
            <dd>
              {r.telehealthReason}
              {renderAction(r.telehealthAction, r)}
            </dd>
          </div>
        )}
        {r.hoursEnd && !offersSchedules(r) && (
          <div>
            <dt className="text-xs text-muted-foreground">Hours</dt>
            <dd>
              {`Hours end ${formatScheduleDate(r.hoursEnd)}.`}
              {renderAction({ to: "schedules" }, r)}
            </dd>
          </div>
        )}
        {canView("staff") && r.entry.practitioner.id && (
          <div className="pt-1">
            <button type="button" className="btn btn-blue-ghost" onClick={() => navigate(`/dashboard/staff/${r.entry.practitioner.id}`)}>
              Open staff profile
            </button>
          </div>
        )}
      </dl>
    </details>
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <p className="text-sm font-semibold">
            {readiness.length} active clinician {readiness.length === 1 ? "seat" : "seats"}
          </p>
          <p className="text-xs text-muted-foreground">{included} included · {paid} paid</p>
        </div>
        <p className="text-sm text-muted-foreground">
          {blocked.length === 0
            ? "Every clinician with a seat can take appointments."
            : `${blocked.length} ${blocked.length === 1 ? "clinician needs" : "clinicians need"} setup. Select a clinician to review their services and schedule.`}
        </p>
      </div>
      {blocked.length > 0 && (
        <section className="space-y-2">
          <h2 className="ak-section-title flex items-center gap-2">Cannot take appointments <span className="text-warning">{blocked.length}</span></h2>
          {blocked.map((r) => renderRow(r, true))}
        </section>
      )}
      {ready.length > 0 && (
        <section className="space-y-2">
          <h2 className="ak-section-title flex items-center gap-2">Can take appointments <span className="text-warning">{ready.length}</span></h2>
          {ready.map((r) => renderRow(r, false))}
        </section>
      )}
    </div>
  );
};

const ClinicianReadinessPage = (props: BookingRulesLink) => (
  <ClinicianReadinessContent {...props} read={useClinicianReadiness()} />
);

export default ClinicianReadinessPage;
