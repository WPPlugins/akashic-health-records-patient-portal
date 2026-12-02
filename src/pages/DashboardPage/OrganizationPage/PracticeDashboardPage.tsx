import { PortalLink } from '../../../components/PortalDeparture/PortalLink';
import type { PracticeOperability } from "../../../services/OrganizationOwnerService";
import { useEffect, useMemo, useRef, useState } from "react";
import { useDirtyGuard } from "../../../hooks/useDirtyReport";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  BellRing,
  Building2,
  CalendarCheck2,
  CalendarDays,
  ChevronRight,
  ClipboardPlus,
  CreditCard,
  FlaskConical,
  Hospital,
  IdCardLanyard,
  MessagesSquare,
  RotateCw,
  Share2,
  ShieldCheck,
  TriangleAlert,
  Video,
} from "lucide-react";
import type { Location, Organization } from "fhir/r4";
import { useBillingContext } from "../../../services/BillingContext";
import { useOrgAuthorizationServiceContext } from "../../../services/OrgAuthorizationService";
import { resolveOrgAppointmentPolicy } from "../../../config/appointmentPolicy";
import { getOrganizationPolicyFlags } from "../../../config/bookingPolicy";
import { readOrganizationNpi } from "../../../utils/organizationNpi";
import { offersDiagnosticsSetup, readDiagnosticsDeclaration } from "../../../utils/organizationDiagnostics";
import { acceptsInSystemReferrals, resolveOrgReferralRouting } from "../../../config/referralRouting";
import { readOperatingScope } from "../../../utils/operatingScope";
import { usePracticeSetupHints, type PracticeSetupEvidence } from "../../../hooks/usePracticeSetupHints";
import { useOrganizationServiceContext } from "../../../services/OrganizationService";
import type { BaaRecord } from "../../../services/BAAService";
import { observedBaaActive, signedRecordFor, type SignProof } from "./BaaPage/baaSignOutcome";
import {
  addressGate,
  buildSetupSteps,
  hidesUntilOperating,
  needsFounderOwnerConfirmation,
  practiceCategoryCodes,
  setupSettledDespiteUnreadStatus,
  setupView,
  portalPagesReady,
  withPortalPages,
  type PracticeStatusRead,
  type SetupFacts,
  type SetupStepId,
} from "../../../utils/practiceSetupSteps";
import { useRunWhenLeaving } from "../../../hooks/useRunWhenLeaving";
import { useOwnedSettingSave } from "../../../hooks/useOwnedSettingSave";
import { formatSingleAddress } from "../../../utils/fhirAddress";
import { formatPhoneNumber } from "../../../utils/phoneNumber";
import { getPaymentGatewayConfig } from "../../../utils/paymentGateway";
import { locationTimeZoneOf, timeZoneDisplayName, validLocationTimeZoneOf } from "../../../utils/practiceTimezone";
import { resolveOrgReminderPolicy } from "../../../config/appointmentReminderPolicy";
import { olderThan } from "../../../utils/versionOrder";

import { formatDayMonthYear } from "../../../utils/dateUtils";

import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { OverlayActions, OverlayFooter, OverlayFooterHost } from "../../../components/ui/overlay-actions";
import { Spinner } from "../../../components/ui/spinner";
import DiscardChangesDialog from "../../../components/DiscardChangesDialog/DiscardChangesDialog";
import { useSheetBackGuard } from "../../../hooks/useSheetBackGuard";
import BookingAndRemindersPage from "./BookingAndRemindersPage";
import AgreementsPage from "./AgreementsPage";
import { ClinicianReadinessContent, useClinicianReadiness, type ClinicianReadinessReads } from "./ClinicianReadinessPage";
import { videoVisitsCard } from "./videoVisitsCard";
import FirstClinicianPanel from "./FirstClinicianPanel";
import IdentityPanel from "./IdentityPanel";
import IdentityFacts from "./IdentityFacts";
import AddLocationForm from "./LocationsPage/AddLocationForm";
import ConfirmPracticeOffice from "../../../components/ReceivingOffice/ConfirmPracticeOffice";
import LocationTimeZoneRepair from "./LocationsPage/LocationTimeZoneRepair";
import BaaSignForm from "./BaaPage/BaaSignForm";
import MsaAcceptForm from "./BaaPage/MsaAcceptForm";
import PracticeAddressPanel, { type View as AddressView } from "../../../components/PracticeAddress/PracticeAddressPanel";
import OrganizationOwnerNotice from "../../../components/OrganizationOwnerNotice/OrganizationOwnerNotice";
import ConfirmPracticeOwner from "./ConfirmPracticeOwner";
import { getStaffCreationBlockers } from "../../../utils/organizationSetup";
import { useOwnerCandidates } from "../../../components/OrganizationOwnerNotice/useOwnerCandidates";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useCapabilityServiceContext } from "../../../services/CapabilityService";
import { frontDeskActionGrants } from "../../../components/PortalFrameHeader/frontDeskHeaderAction";
import { formatFhirHumanName } from "../../../utils/fhirHumanName";
import { getOrganizationRoleCodes, STAFF_WORKSPACES } from "../../../utils/staffRoleCatalog";
import PracticeCategoriesStep from "./PracticeCategoriesStep";
import PracticeDoor from "./PracticeDoor";
import { readPart2OnFile } from "../../../utils/part2Declaration";
import Part2DeclarationSection from "./Part2DeclarationSection";
import PracticeSetupGuide, { setupStepCopy } from "./PracticeSetupGuide";
import PatientPagesDoor from "./PatientPagesDoor";
import PortalPagesPending from "./PortalPagesPending";
import { isHostedMount } from "../../../utils/hostedMount";
import PatientPortalPageSettings from "../PatientPortalPage/PatientPortalPageSettings";
import { getHostedPatientPortalUrl, getPatientPortalUrl } from "../../../utils/patientPortalUrl";
import { getStaffPortalUrl } from "../../../utils/staffPortalUrl";
import { getPortalPages, type PortalPageState, type PortalPageType } from "../../../utils/wpAdminApi";
import { portalPagesReadable } from "../../../utils/portalPagesReadable";
import { onboardingCollapseKey } from "../../../components/OrgOnboarding/onboardingCollapse";
import PracticeSandboxStep, { SandboxWayBack, showsSandboxStep, showsSandboxWayBack } from "./PracticeSandboxStep";
import SandboxSamplePanel from "../../../components/SandboxMode/SandboxSamplePanel";
import { environment } from "../../../environments/environment";
import { PracticeMark } from "../MyProvidersPage/OrgListCard";
import "./PracticeDashboardPage.css";

type CapabilityStatus = "working" | "needs-setup" | "needs-attention" | "role-limited" | "optional";

type Capability = {
  id: string;
  icon: React.ReactNode;
  title: string;
  detail: string;
  status: CapabilityStatus;
  statusLabel: string;
  onOpen?: () => void;
};

const capabilityNeedsAttention = ({ status }: Capability) => status === "needs-setup" || status === "needs-attention";

type ManageCard = {
  id: string;
  icon: React.ReactNode;
  title: string;
  detail: string;
  onOpen?: () => void;
  retry?: { what: string; run: () => void };
};

type PracticeDashboardPageProps = {
  organization?: Organization | null;
  readinessReads?: ClinicianReadinessReads;
  locationsCount: ListCount;
  servicesCount: ListCount;
  peopleCount: ListCount;
  /** Unanswered clinician invitations, e.g. "1 pending invitation"; absent when there are none. */
  pendingInvitations?: string;
  /** Re-reads staff invitations after the first-clinician step sends one. */
  onInvitationsChange?: () => void;
  /** The latest invitee still to answer, named on the clinician step while it waits on them. */
  pendingInvitee?: { name: string; email: string };
  /** The latest clinician who joined; the step names them until somebody can be booked. */
  /** `seated` is this clinician's own role, never the practice's seat count. */
  joinedInvitee?: { name: string; practitionerRoleId?: string; seated: boolean };
  clinicianSeatCount: ListCount;
  baaRecord: BaaRecord | undefined;
  /** False when this reader is never sent the BAA read (administrators only): a scope, not a failure. */
  baaReadable?: boolean;
  setupFacts: Omit<SetupFacts, "clinicianReady">;
  setupSource: Pick<PracticeSetupEvidence, "Organization" | "Location" | "Stripe">;
  /** What was observed now, with this practice's own receipt carried as its own fact (see signedRecordFor). */
  onBaaSigned: (record: BaaRecord) => void;
  /** The owner accepted the MSA; the agreement status is read again. */
  onMsaAccepted?: () => void;
  onOwnerChanged: () => void;
  /** The signed-in practitioner is the practice's accepted owner. */
  viewerIsOwner?: boolean;
  /** Set when the owner gate refuses this practice; its message says why and what to do. */
  shut?: PracticeOperability & { message: string };
  addressClaimed: boolean | "checking" | undefined;
  claimedHostname?: string;
  onAddressClaimed: (hostname: string) => void;
  onRetryAddress: () => void;
  statusRead: PracticeStatusRead;
  onRetryStatus: () => void;
  primaryLocation?: Location;
  canManageOrganization: boolean;
  canDeclarePart2?: boolean;
  canOpenPaymentsSetup: boolean;
  /** staff: view; a door to the staff directory is offered only to someone who may read it. */
  canViewStaff?: boolean;
  /** staff: manage; only then can the owner picker read staff role standing. */
  canManageStaff?: boolean;
  onSandboxRestored?: () => void;
  /** The practice chose to operate here; the page shows the full setup from the stored scope. */
  /** The practice as stored after it switched to operating. */
  onOperatingScopeChanged?: (organization: Organization) => void;
  /** A location saved from a setup step; the page re-reads its locations so the step updates at once. */
  onLocationSaved?: () => void;
};

type Overlay =
  | "address"
  | "identity"
  | "booking-reminders"
  | "video-booking"
  | "agreements"
  | "clinician-readiness"
  | "setup-owner"
  | "setup-msa"
  | "setup-baa"
  | "setup-location"
  | "setup-contact"
  | "setup-part2"
  | "setup-services"
  | "setup-clinician"
  | "portal-pages";

// Sheets whose cards stand on the page ground; on the white sheet a card's lift reads on one side only.
const PAPER_OVERLAYS = new Set<Overlay>(["clinician-readiness", "portal-pages"]);

type OverlayCopy = { title: string; step?: SetupStepId; subtitle?: string; unsaved?: string };

// A list that failed or was refused is not loaded, which is not the same as an empty practice.
export type ListCount = number | "checking" | "failed" | "refused";
// A list the server refused to this role: retrying will not change it.
export const refusedOr = (refused: boolean, count: ListCount): ListCount => refused ? "refused" : count;
// An ownerless practice's reads are refused by the owner gate; "Couldn't load" would send the admin to retry.
const WAITING_FOR_OWNER = "Waiting for an owner";
const WAITING_FOR_AGENCY = "Waiting for the contractor to sign its agreement";
const countLine = (count: ListCount, what: string, one: string, many: string, blocked?: string) =>
  count === "refused"
    ? blocked ?? "Your role cannot see " + what
    : count === "failed"
    ? blocked ?? "Couldn't load " + what
    : count === "checking" ? "Checking " + what : count + " " + (count === 1 ? one : many);

const BOOKING_MODE_LABEL = { direct: "Direct booking", review: "Staff review", "request-only": "Request only" } as const;

const formatMonthly = (cents: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(cents / 100);

const PRIMARY_ZONE_HELP =
  "Schedules use this time zone. Patients see appointment times in their own time zone, with a notice when the two differ.";

type LocationStep = { mode: "add" } | { mode: "settle"; location: Location };

// No primary yet: add it. Otherwise the step settles that site, as saved or as needing its zone.
const locationStepFor = (primary: Location | undefined): LocationStep =>
  primary ? { mode: "settle", location: primary } : { mode: "add" };

// The current read of the step site, unless it is an older version of the one the step accepted.
const notOlder = (current: Location | undefined, accepted: Location): Location =>
  current && (current.id !== accepted.id || !olderThan(current, accepted)) ? current : accepted;

// The address sheet is titled by the view it is on, as the deck titles its confirm and saved boards.
const ADDRESS_VIEW_TITLE: Record<Exclude<AddressView, "choose">, string> = {
  confirm: "Save this permanent address?",
  saved: "Practice web address saved",
};

const OVERLAY_COPY: Record<Overlay, OverlayCopy> = {
  address: {
    title: "Choose your practice web address",
    subtitle: "Comes first, before the rest of practice setup",
    unsaved: "Your address has not been saved.",
  },
  identity: { title: "Identity", unsaved: "Your changes to Identity have not been saved." },
  "booking-reminders": { title: "Booking rules", subtitle: "How this practice takes appointments", unsaved: "Your booking rule changes have not been saved." },
  "video-booking": { title: "Video visit settings", unsaved: "Your booking rule changes have not been saved." },
  agreements: { title: "Agreements" },
  "clinician-readiness": { title: "Clinician appointment readiness status" },
  "setup-owner": {
    title: "Nominate your practice owner",
    step: "owner",
    subtitle: "the person accountable for this practice",
  },
  "setup-msa": {
    title: "Accept the Master Subscription Agreement",
    step: "msa",
    subtitle: "your practice owner accepts it before the BAA",
    unsaved: "The agreement hasn't been accepted. Accepting later leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "setup-baa": {
    title: "Sign your Business Associate Agreement",
    step: "baa",
    subtitle: "required before patients can use your portal",
    unsaved: "Your agreement hasn't been signed. Signing later leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "setup-location": {
    title: "Your practice's primary location",
    step: "location",
    subtitle: "it becomes your first location",
    unsaved: "This location hasn't been saved. Discarding it leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "setup-contact": {
    title: "Practice contact information",
    step: "contact",
    subtitle: "general phone and email",
    unsaved: "Your phone and email changes haven't been saved. Discarding them leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "setup-part2": {
    title: "Part 2 program status",
    step: "part2",
    unsaved: "Your Part 2 declaration has not been saved.",
  },
  "setup-services": {
    title: "Add service categories",
    step: "services",
    subtitle: "practice service categories",
    unsaved: "The category you chose hasn't been added. Discarding it leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "setup-clinician": {
    title: "Set up your first clinician",
    step: "clinician",
    subtitle: "invitation details",
    unsaved: "This invitation hasn't been saved or sent. Discarding it leaves this step unfinished. Your other saved setup stays unchanged.",
  },
  "portal-pages": { title: "Create your portal pages", subtitle: "Practice setup · WordPress website" },
};

// The two-letter initials shown on the round mark when there is no uploaded logo — same
// derivation the header avatar elsewhere in the app uses, kept local since this is the only
// caller that needs just the initials rather than the full display component.
const initialsOf = (name: string | undefined): string => {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
};


// admin-v2 dashboard.html "Practice overview" — the Admin workspace landing surface, renamed
// from a form-first Organization page to a status-first one. See
// mockups/admin-v2/_implementation-notes.md: "The Admin landing surface is Practice Dashboard,
// corresponding to the application's Organization route."
//
// Every status below reads a real signal already computed elsewhere in the app (the same
// resolvers AppointmentPolicySection, ReferralRoutingSection and the billing context itself
// use) rather than a second opinion assembled here. Where the underlying capability has no
// client yet (Stripe Connect for patient payments), the row says "Needs setup" honestly instead
// of guessing.
const PracticeDashboardPage = ({
  organization,
  readinessReads,
  locationsCount,
  servicesCount,
  peopleCount,
  pendingInvitations,
  onInvitationsChange,
  pendingInvitee,
  joinedInvitee,
  clinicianSeatCount,
  baaRecord,
  baaReadable = true,
  setupFacts,
  setupSource,
  onBaaSigned,
  onMsaAccepted,
  onOwnerChanged,
  viewerIsOwner,
  shut,
  addressClaimed,
  claimedHostname,
  onAddressClaimed,
  onRetryAddress,
  statusRead,
  onRetryStatus,
  primaryLocation,
  canManageOrganization,
  canDeclarePart2 = false,
  canOpenPaymentsSetup,
  canViewStaff = true,
  canManageStaff = false,
  onSandboxRestored,
  onOperatingScopeChanged,
  onLocationSaved,
}: PracticeDashboardPageProps) => {
  const navigate = useNavigate();
  const billing = useBillingContext();
  const paymentsConnected = getPaymentGatewayConfig(organization ?? undefined).configured;
  const { getAgreements } = useOrgAuthorizationServiceContext();

  const [consentConfigured, setConsentConfigured] = useState<boolean | undefined>(undefined);
  // admin-v2 dashboard.html shows these three as slide-over panels ON the dashboard, not a
  // page navigation away from it ("Booking rules" over a dimmed Practice Dashboard). Locations,
  // Services, Staff and Practice account keep their existing full-page routes - those are
  // pre-existing management surfaces, not new admin-v2 content.
  const [activeOverlay, setActiveOverlay] = useState<Overlay | null>(null);
  // A setup step whose save failed and can be retried says so in its step line.
  const [stepNotSaved, setStepNotSaved] = useState(false);
  useEffect(() => setStepNotSaved(false), [activeOverlay]);
  const [clinicianSetup, setClinicianSetup] = useState(false);
  const inClinicianSetup = activeOverlay === "setup-clinician" && clinicianSetup;
  const [clinicianMode, setClinicianMode] = useState<"invite" | "self">("invite");
  const [addressView, setAddressView] = useState<AddressView>("choose");
  const smsAddOn = billing.entitlements ? billing.entitlements.smsRemindersEnabled === true : undefined;
  const textReminders = smsAddOn === true && billing.smsTransactionalConfigured !== false;
  const remindersOn = resolveOrgReminderPolicy(organization).enabled;
  const inClinicianSelf = activeOverlay === "setup-clinician" && !clinicianSetup && clinicianMode === "self";
  const [clinicianSeat, setClinicianSeat] = useState(false);
  const inClinicianSeat = activeOverlay === "setup-clinician" && !clinicianSetup && clinicianSeat;
  const overlayDirty = useDirtyGuard();
  const [identityUnsaved, setIdentityUnsaved] = useState<string>();
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [leavingTo, setLeavingTo] = useState<string | null>(null);

  // What the location step is for, decided as it opens: adding the primary location, repairing a primary that has
  // no usable zone, or showing one already saved. A primary that appears while the add form is in use never swaps the
  // form out from under its own save; the form finishes and closes the step itself.
  const [locationStep, setLocationStep] = useState<LocationStep>({ mode: "add" });
  const locationFormUsed = useRef(false);
  // Every open and close is a new opening; an answer for an earlier one changes nothing on screen.
  const overlayOpening = useRef(0);

  const openOverlay = (overlay: Overlay) => {
    overlayOpening.current += 1;
    overlayDirty.reset();
    if (overlay === "setup-location") {
      locationFormUsed.current = false;
      setLocationStep(locationStepFor(primaryLocation));
    }
    setActiveOverlay(overlay);
  };
  useEffect(() => {
    if (activeOverlay !== "setup-location" || locationStep.mode !== "add" || !primaryLocation || locationFormUsed.current) return;
    setLocationStep(locationStepFor(primaryLocation));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOverlay, locationStep.mode, primaryLocation]);
  // The step keeps the newest version of its site seen while open, so a later, older read never brings back a repair.
  useEffect(() => {
    if (locationStep.mode !== "settle" || !primaryLocation || primaryLocation.id !== locationStep.location.id) return;
    if (olderThan(locationStep.location, primaryLocation)) setLocationStep({ mode: "settle", location: primaryLocation });
  }, [locationStep, primaryLocation]);
  // The step location as accepted: an older read of the same site never replaces the newest one seen.
  const stepLocation = locationStep.mode === "add" ? primaryLocation : notOlder(primaryLocation, locationStep.location);
  const stepZone = validLocationTimeZoneOf(stepLocation);

  // A link with ?open=portal-pages opens that setup step; the request is read once and cleared.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get("open") === "portal-pages") {
      openOverlay("portal-pages");
      setSearchParams((params) => { params.delete("open"); return params; }, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const closeOverlay = () => {
    overlayOpening.current += 1;
    overlayDirty.reset();
    setActiveOverlay(null);
  };

  // X, Escape, the scrim and browser Back all arrive here. Unsaved edits get the approved choice rather than
  // vanishing; Escape inside that choice keeps editing.
  const requestCloseOverlay = () => {
    if (overlayDirty.isDirty()) {
      setConfirmDiscard(true);
      return;
    }
    closeOverlay();
  };

  const sheetGuard = useSheetBackGuard(activeOverlay !== null, overlayDirty.isDirty, (to) => {
    setLeavingTo(to ?? null);
    requestCloseOverlay();
  });

  // Leaving the category setup for the Services page still checks for an unsaved category choice.
  const openServicesList = () => {
    const to = "/dashboard/organization/healthcare-services";
    if (overlayDirty.isDirty()) {
      setLeavingTo(to);
      setConfirmDiscard(true);
      return;
    }
    closeOverlay();
    sheetGuard.leaveTo(to);
  };

  const clinicians = useClinicianReadiness(readinessReads);
  const hasActiveClinicianSeat = clinicians.loading || clinicians.error ? undefined : clinicians.readiness.length > 0;
  // Seating the clinician and giving them services or hours happen inside the setup sheet; read readiness again when
  // it closes, so the step does not stay "to do" until a reload.
  useRunWhenLeaving(activeOverlay, "setup-clinician", clinicians.retry);
  const { practitionersList } = clinicians;
  const operatingScope = readOperatingScope(organization);
  const coordinatorAssigned = practitionersList.some(({ roles }) =>
    roles.some((role) => getOrganizationRoleCodes(role).includes("referral-coordinator")));
  const { updateOperatingScope, fetchOrganizationAsCaller } = useOrganizationServiceContext();
  const { setWpOrganization } = useAuthServiceContext();
  // The switch belongs to this practice as opened here. When its answer is lost, what the practice stores is read
  // before the switch is offered again; nothing is sent twice on its own.
  const { state: operateState, save: saveOperating, check: checkOperating } = useOwnedSettingSave(organization?.id, {
    read: (id, transport) => fetchOrganizationAsCaller(id, undefined, id, transport),
    publish: setWpOrganization,
  });
  const operating = operateState.status === "saving" || operateState.status === "checking";
  const operateHeld = operating || operateState.status === "unconfirmed";
  const operateError = operateState.message
    ?? (operateState.stored && readOperatingScope(operateState.stored) !== "full"
      ? "The earlier switch could not be confirmed. This practice is currently set up to receive referrals."
      : undefined);
  const startOperating = () => saveOperating((transport) => updateOperatingScope("full", transport), {
    onSaved: (answer) => { if (answer.organization) onOperatingScopeChanged?.(answer.organization); },
    refusal: "This practice could not be switched to operating. Nothing has changed; try again.",
  });
  const readyClinician = clinicians.readiness.find((r) => r.inPersonReady || r.telehealthReady);
  const { agencyEnrolled, ownerAssigned, baaActive: checklistBaaActive, msaAccepted, primaryLocationReady, contactReady, servicesReviewed } = setupFacts;
  const hasMsa = "msaAccepted" in setupFacts;
  const baaUnconfirmed = baaRecord?.currentUnconfirmed;
  const routingChosen = acceptsInSystemReferrals(organization);
  const part2Required = canDeclarePart2 && Boolean(organization?.id);
  const part2Recorded = part2Required && readPart2OnFile(organization ?? undefined).kind === "declared";
  const clinicianReady = clinicians.error ? undefined : clinicians.loading ? "checking" : Boolean(readyClinician);
  // Unrelated renders must not refresh hints invalidated by a source write.
  const setupSteps = useMemo(() => buildSetupSteps({
    agencyEnrolled, ownerAssigned, primaryLocationReady, contactReady, servicesReviewed,
    ...(hasMsa ? { msaAccepted } : {}),
    ...(part2Required ? { part2Recorded } : {}),
    baaActive: baaUnconfirmed ? undefined : checklistBaaActive,
    clinicianReady,
    operatingScope,
    coordinatorAssigned,
    routingChosen,
  }, !environment.inSandboxMode), [agencyEnrolled, ownerAssigned, checklistBaaActive, msaAccepted, hasMsa, primaryLocationReady, contactReady,
    servicesReviewed, baaUnconfirmed, clinicianReady, operatingScope, coordinatorAssigned, routingChosen, part2Required, part2Recorded]);
  const setupEvidence = useMemo<PracticeSetupEvidence>(() => ({
    Organization: setupSource.Organization,
    Location: setupSource.Location,
    Stripe: setupSource.Stripe,
    Practitioner: clinicians.evidence.practitionersBundle,
    PractitionerRole: clinicians.evidence.practitionersBundle,
    Schedule: clinicians.evidence.schedulesBundle,
    HealthcareService: clinicians.evidence.healthcareServicesBundle,
  }), [setupSource, clinicians.evidence]);
  usePracticeSetupHints(organization?.id, setupSteps, canManageOrganization, setupEvidence);
  // A finished practice whose status could not be read shows that, not the setup guide again - but only when the
  // unknown steps are the ones those lists feed. An unread BAA or ownership still opens the guide.
  // The declaration is required for setup, while the existing states still govern access to care tools.
  const careSetupSteps = setupSteps.filter((step) => step.id !== "part2");
  const guideView = canManageOrganization ? setupView(careSetupSteps) : "complete";
  const essentialsView =
    guideView === "guide" && (statusRead === "failed" || statusRead === "denied") && setupSettledDespiteUnreadStatus(careSetupSteps, setupFacts.ownerAssigned)
      ? "complete"
      : guideView;
  // On the WordPress client the guide outlives the essentials until both portal pages exist (admin-v2 notes :47).
  const { availableWorkspaces, currentUser, selectedPractitionerRole, getValidToken } = useAuthServiceContext();
  const { mayCall } = useCapabilityServiceContext();
  const [sitePages, setSitePages] = useState<Record<PortalPageType, PortalPageState>>();
  const pagesStage = operatingScope !== "receiving" && !isHostedMount();
  const readSitePages = pagesStage && !(getPatientPortalUrl(organization) && getStaffPortalUrl(organization)) && portalPagesReadable();
  useEffect(() => {
    setSitePages(undefined);
    if (!readSitePages) return;
    let active = true;
    getPortalPages({ getToken: getValidToken, organizationId: organization?.id })
      .then((pages) => { if (active) setSitePages(pages); })
      .catch((err) => console.error("Error reading the portal pages:", err));
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readSitePages, organization?.id]);
  const portalPagesPending = pagesStage && !portalPagesReady(organization, sitePages);
  const setup = withPortalPages(essentialsView, portalPagesPending);
  const part2Pending = part2Required && !part2Recorded;
  const showSetupGuide = setup === "guide" || (setup !== "checking" && part2Pending);
  const selfCandidate = currentUser?.fhir?.resourceType === "Practitioner" && currentUser.fhir.id && currentUser.fhir.name?.[0]
    ? { id: currentUser.fhir.id, name: formatFhirHumanName(currentUser.fhir.name[0]) }
    : undefined;
  // Agency wording only when an agency enrolled this practice and the viewer is its Platform Manager: a
  // founding admin holds that workspace too, and an unread enrolment gets the practice wording. The accepted
  // owner is inside the practice, so it never reads the agency's "their".
  const ownerless = setupFacts.ownerAssigned === false;
  const blocked = shut ? (shut.refusal === "agency-baa-not-signed" ? WAITING_FOR_AGENCY : WAITING_FOR_OWNER) : ownerless ? WAITING_FOR_OWNER : undefined;
  const agencySetup = setupFacts.agencyEnrolled === true
    && viewerIsOwner !== true
    && availableWorkspaces.includes(STAFF_WORKSPACES.PLATFORM_MANAGER);

  // Numbered as opened: a step finished inside its sheet can leave the list, as the owner step does.
  const [stepPosition, setStepPosition] = useState({ number: 0, total: 0 });
  // Staff are added under an office, so until one exists the clinician step points back to the location step.
  const locationStepNumber = setupSteps.findIndex((step) => step.id === "location" && step.state === "todo") + 1;
  const clinicianNeedsLocation = !joinedInvitee && !pendingInvitee && locationStepNumber > 0;
  const openSetupStep = (id: SetupStepId) => {
    if (id === "clinician" && clinicianNeedsLocation) { openSetupStep("location"); return; }
    // The two referral steps are settled on their own pages rather than in a setup sheet.
    if (id === "coordinator") { navigate("/dashboard/staff"); return; }
    if (id === "routing") { navigate("referrals", { relative: "route" }); return; }
    setStepPosition({ number: setupSteps.findIndex((s) => s.id === id) + 1, total: setupSteps.length });
    openOverlay(`setup-${id}`);
  };
  // The agreement was read with this page. Details saved in the steps since then reach it only by reading it again.
  const msaFacts = baaRecord?.msa?.preview?.facts;
  // The form waits for that read, so nothing typed into the older copy is wiped when the newer one replaces it.
  const [msaStaleRecord, setMsaStaleRecord] = useState<BaaRecord | undefined>(undefined);
  const msaRechecking = (msaStaleRecord !== undefined && baaRecord === msaStaleRecord) || msaAccepted === "checking";
  useEffect(() => {
    if (activeOverlay !== "setup-msa" || !onMsaAccepted || !msaFacts || (msaFacts.orgName.trim() && msaFacts.orgAddress.trim() && msaFacts.orgPhone.trim())) return;
    setMsaStaleRecord(baaRecord);
    onMsaAccepted();
    // Once for each opening: an answer that still lacks them is the sheet's to say, not a reason to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOverlay]);
  // The permanent address comes before the five setup steps (hostname ruling, 2026-09-18).
  const address = canManageOrganization ? addressGate(addressClaimed) : "claimed";
  const needsAddress = address === "choose";
  const confirmOwner = canManageOrganization && address === "claimed" && needsFounderOwnerConfirmation(setupFacts);
  const ownerPicker = useOwnerCandidates(practitionersList, selfCandidate, canManageStaff && (confirmOwner || activeOverlay === "setup-owner"), organization?.id);
  // While standing is read nobody is ruled out yet, so the card does not ask for a new staff member.
  const canNameSomeoneElse = ownerPicker.settling || ownerPicker.candidates.some((candidate) => candidate.id !== selfCandidate?.id);
  // A count still loading or unread is not a missing location; only a read zero is.
  const staffBlockers = getStaffCreationBlockers(organization, typeof locationsCount === "number" ? locationsCount : 1);

  useEffect(() => {
    let active = true;
    getAgreements(organization?.id)
      .then((agreements) => {
        if (active) setConsentConfigured(agreements.some((a) => a.text?.trim()));
      })
      .catch(() => {
        if (active) setConsentConfigured(undefined);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [organization?.id]);

  const name = organization?.name && organization.name.trim().length > 0 ? organization.name : "Your practice";
  // Day first, as the deck writes it ("Tuesday 8 September"); en-US would put the month first.
  const today = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
  const npi = readOrganizationNpi(organization ?? undefined);
  const referralPolicy = resolveOrgReferralRouting(organization ?? undefined);
  const telehealthEnabled = resolveOrgAppointmentPolicy(organization ?? undefined).telehealthEnabled;
  const videoCard = videoVisitsCard({ telehealthEnabled, clinicians });
  const baaActive = observedBaaActive(baaRecord);
  const portalReady = (environment.inSandboxMode || baaActive) && consentConfigured === true;
  const baaStatusUnavailable = !environment.inSandboxMode && baaActive === undefined;
  const counts = typeof locationsCount === "number" && typeof peopleCount === "number" && typeof clinicianSeatCount === "number"
    ? { locations: locationsCount, people: peopleCount, seats: clinicianSeatCount }
    : undefined;
  const services = typeof servicesCount === "number" ? servicesCount : undefined;
  const offers = clinicians.serviceOffers;
  const onlineServices = offers?.online.size ?? 0;
  const bookingMode = getOrganizationPolicyFlags(organization ?? undefined).bookingMode;
  const unbookableServices = offers?.unbookable.size ?? 0;
  const needsServiceSetup = offers && (unbookableServices > 0 || offers.staff.size === 0);
  const staffOnly = onlineServices === 0 && Boolean(offers?.staff.size) && unbookableServices === 0;
  const onlineDetail = `${onlineServices} ${onlineServices === 1 ? "service" : "services"} available online.`;
  const unavailableDetail = unbookableServices === 1
    ? "1 active service is unavailable for booking."
    : `${unbookableServices} active services are unavailable for booking.`;
  let bookingDetail = blocked ? `${blocked}.` : clinicians.loading ? "Checking which services patients can book." : "Service availability could not be verified.";
  if (offers) {
    if (unbookableServices) bookingDetail = `${onlineDetail} ${unavailableDetail}`;
    else if (onlineServices) bookingDetail = `${onlineDetail} ${BOOKING_MODE_LABEL[bookingMode]}.`;
    else if (staffOnly) bookingDetail = "Staff can book these services for patients.";
    else if (services === 0) bookingDetail = "Add a service and include it on a clinician’s schedule.";
    else bookingDetail = "Turn on a service to offer appointments.";
  }
  const referralsReady = Boolean(npi) && referralPolicy.destination !== undefined;
  const messagingReady = counts ? counts.people > 0 : undefined;
  const retryIf = (count: ListCount, what: string) =>
    count === "failed" ? { what, run: onRetryStatus } : undefined;

  const openPaymentsSetup = canOpenPaymentsSetup ? () => navigate("/dashboard/billing/payments") : undefined;
  const allCapabilities: Capability[] = [
    {
      id: "video",
      icon: <Video />,
      title: "Run video visits",
      detail: telehealthEnabled ? videoCard.detail : `Optional. ${videoCard.detail}`,
      status: telehealthEnabled ? videoCard.status : "optional",
      statusLabel: telehealthEnabled ? videoCard.statusLabel : "Off",
      onOpen: canManageOrganization ? () => openOverlay("video-booking") : undefined,
    },
    {
      id: "payments",
      icon: <CreditCard />,
      title: "Take payments from patients",
      detail: paymentsConnected
        ? "Stripe is connected for online payments."
        : "Online payments are optional. You can collect payment at the desk.",
      status: paymentsConnected ? "working" : "optional",
      statusLabel: paymentsConnected ? "Connected" : "Not connected",
      onOpen: openPaymentsSetup,
    },
    {
      id: "reminders",
      icon: <BellRing />,
      title: "Remind patients about appointments",
      // Reminder texts wait on the SMS add-on and the platform number, not on carrier registration.
      detail: !remindersOn
        ? "Reminders are optional and are off. Choose when to send them, such as a day before the visit."
        : textReminders
        ? "Email and text reminders are ready."
        : smsAddOn === true
          ? "Email ready. Text reminders are not available yet."
          : smsAddOn === false ? "Email ready. Add the SMS add-on to send text reminders." : "Email reminders are ready.",
      status: remindersOn ? "working" : "optional",
      statusLabel: !remindersOn ? "Off" : textReminders ? "Working" : "Email working",
      onOpen: canManageOrganization ? () => openOverlay("booking-reminders") : undefined,
    },
    {
      id: "booking",
      icon: <CalendarDays />,
      title: "Take appointments online",
      detail: bookingDetail,
      status: !offers || (onlineServices > 0 && unbookableServices > 0) ? "needs-attention"
        : onlineServices > 0 ? "working" : staffOnly ? "optional" : "needs-setup",
      statusLabel: !offers ? (clinicians.loading ? "Checking" : "Status unavailable")
        : onlineServices > 0 ? (unbookableServices > 0 ? "Some services need setup" : "Working")
        : staffOnly ? "Staff booking only" : "Needs setup",
      onOpen: canManageOrganization ? (needsServiceSetup ? openServicesList : () => openOverlay("booking-reminders")) : undefined,
    },
    {
      id: "portal",
      icon: <ShieldCheck />,
      title: "Let patients use the portal",
      detail: environment.inSandboxMode ? "Patient agreement settings for testing." : !baaReadable
        ? "The BAA is not available to your role."
        : baaActive === undefined
        ? "BAA status unavailable."
        : baaActive
          ? "BAA signed · patient agreements configured."
          : "Sign the BAA to open the portal.",
      status: portalReady ? "working" : !baaReadable ? "role-limited" : baaStatusUnavailable ? "needs-attention" : "needs-setup",
      statusLabel: portalReady ? "Working" : !baaReadable ? "Administrators only" : baaStatusUnavailable ? "Status unavailable" : "Needs setup",
      onOpen: canManageOrganization ? () => openOverlay("agreements") : undefined,
    },
    {
      id: "referrals",
      icon: <Share2 />,
      title: "Receive referrals from other practices",
      detail: !npi ? "Add your NPI so other practices can find you."
        : !referralsReady ? "Choose where incoming referrals should go."
        : referralPolicy.destination === "front-desk" ? "Referrals arrive at the front desk."
        : "Referrals arrive in the referral workspace.",
      status: referralsReady ? "working" : "needs-setup",
      statusLabel: referralsReady ? "Working" : "Needs setup",
      onOpen: canManageOrganization ? () => navigate("referrals", { relative: "route" }) : undefined,
    },
    {
      id: "messaging",
      icon: <MessagesSquare />,
      title: "Message patients",
      detail: messagingReady === undefined ? (blocked ? `${blocked}.` : "Couldn't load staff.") : messagingReady ? "Staff can start patient conversations." : "Add a staff member to message patients.",
      status: messagingReady === undefined ? "needs-attention" : messagingReady ? "working" : "needs-setup",
      statusLabel: messagingReady === undefined ? "Status unavailable" : messagingReady ? "Working" : "Needs setup",
      onOpen: canViewStaff ? () => navigate("/dashboard/staff") : undefined,
    },
  ];
  const capabilities = allCapabilities.filter((c) => !hidesUntilOperating(operatingScope, c.id));

  const categoryNames = (organization?.type ?? [])
    .flatMap((t) => t.coding ?? [])
    .filter((c) => c.code && practiceCategoryCodes(organization).includes(c.code))
    .map((c) => c.display || c.code);
  const primaryZone = locationTimeZoneOf(primaryLocation);
  const setupDoneDetail: Partial<Record<SetupStepId, string>> = {
    msa: baaRecord?.msa?.selected ? `Accepted ${formatDayMonthYear(baaRecord.msa.selected.acceptedAt)}.` : undefined,
    baa: baaRecord?.signedAt
      ? baaRecord.currentUnconfirmed
        ? `Signed ${formatDayMonthYear(baaRecord.signedAt)}; the agreement in force could not be confirmed just now.`
        : `In force since ${formatDayMonthYear(baaRecord.signedAt)}${baaRecord.signedBy?.name ? `, signed by ${baaRecord.signedBy.name}` : ""}.`
      : undefined,
    location: primaryLocation
      ? [primaryLocation.address && formatSingleAddress(primaryLocation.address), primaryZone && timeZoneDisplayName(primaryZone)]
          .filter(Boolean)
          .join(" · ")
      : undefined,
    contact: [
      formatPhoneNumber(organization?.telecom?.find((c) => c.system === "phone")?.value ?? ""),
      organization?.telecom?.find((c) => c.system === "email")?.value,
    ].filter(Boolean).join(" · "),
    services: `${[...new Set(categoryNames)].join(", ")} · ${new Set(categoryNames).size === 1 ? "1 category" : `${new Set(categoryNames).size} categories`}`,
    clinician: readyClinician ? `${readyClinician.name} can take appointments.` : undefined,
  };

  // The deck names the location it added ("Burlington Family Dental added"), so its detail drops the name.
  const setupDoneTitle: Partial<Record<SetupStepId, string>> = {
    location: primaryLocation?.name ? `${primaryLocation.name} added` : undefined,
  };

  // With categories saved the step is a review of them (admin-v2 #s-first-run, "services saved").
  const readinessSubtitle = hasActiveClinicianSeat === false ? "Assign a clinician seat to get started"
    : hasActiveClinicianSeat ? "Services and working hours for clinicians with an active seat" : "Services and working hours";
  const overlayCopy = activeOverlay === "clinician-readiness"
    ? { ...OVERLAY_COPY["clinician-readiness"], subtitle: readinessSubtitle }
    : activeOverlay === "setup-services" && practiceCategoryCodes(organization).length > 0
    ? { ...OVERLAY_COPY["setup-services"], subtitle: "review your practice categories" }
    : activeOverlay ? OVERLAY_COPY[activeOverlay] : undefined;
  const needsServiceCategoryReview = canManageOrganization && !servicesReviewed;
  const allManageCards: ManageCard[] = [
    ...(openPaymentsSetup ? [{
      id: "payments",
      icon: <CreditCard />,
      title: "Payments setup",
      detail: "Opens the Payments setup page for online patient payments.",
      onOpen: openPaymentsSetup,
    }] : []),
    {
      id: "clinician-readiness",
      icon: <CalendarCheck2 />,
      title: "Clinician appointment readiness",
      detail: `${countLine(clinicianSeatCount, "clinician seats", "active seat", "active seats", blocked)} · services & availability`,
      retry: retryIf(clinicianSeatCount, "clinician seats"),
      onOpen: clinicianSeatCount === "refused" ? undefined : () => openOverlay("clinician-readiness"),
    },
    {
      id: "identity",
      icon: <Building2 />,
      title: "Identity",
      detail: "Name, logo, contact details, practice types",
      // A viewer keeps the facts: the same sheet opens on a read-only display.
      onOpen: () => openOverlay("identity"),
    },
    {
      id: "locations",
      icon: <Hospital />,
      title: "Locations",
      detail: countLine(locationsCount, "locations", "location", "locations", blocked),
      retry: retryIf(locationsCount, "locations"),
      onOpen: () => navigate("locations", { relative: "route" }),
    },
    {
      id: "services",
      icon: <ClipboardPlus />,
      title: "Services",
      detail: needsServiceCategoryReview ? "Practice service categories" : "Names, prices and booking settings",
      onOpen: needsServiceCategoryReview
        ? () => { setStepPosition({ number: 0, total: 0 }); openOverlay("setup-services"); }
        : () => navigate("healthcare-services", { relative: "route" }),
    },
    {
      id: "staff-permissions",
      icon: <IdCardLanyard />,
      title: "Staff & permissions",
      // Invitations sit beside the people count: an invitee is not a member or a seat until they accept.
      detail: [
        countLine(peopleCount, "staff", "person", "people", blocked),
        pendingInvitations,
        "who may do what",
      ].filter(Boolean).join(" · "),
      retry: retryIf(peopleCount, "staff"),
      onOpen: canViewStaff ? () => navigate("/dashboard/staff") : undefined,
    },
    {
      id: "booking-reminders",
      icon: <CalendarDays />,
      title: "Booking & reminders",
      detail: "How appointments are taken",
      // Each door follows its own route's guard: a viewer is never handed an editor or a bounce.
      onOpen: canManageOrganization ? () => openOverlay("booking-reminders") : undefined,
    },
    {
      id: "agreements",
      icon: <ShieldCheck />,
      title: "Agreements",
      detail: environment.inSandboxMode ? "Patient agreement settings" : "The BAA, and what patients agree to",
      onOpen: canManageOrganization ? () => openOverlay("agreements") : undefined,
    },
    // Where the practice adds its labs and the practices that read its studies; the page keeps its own guard.
    ...(canManageOrganization && offersDiagnosticsSetup(readDiagnosticsDeclaration(organization ?? undefined)) ? [{
      id: "lab-imaging-setup",
      icon: <FlaskConical />,
      title: "Lab and imaging setup",
      detail: "Labs, reading providers, and your test catalog",
      onOpen: () => navigate("diagnostics", { relative: "route" }),
    }] : []),
    {
      id: "practice-account",
      icon: <CreditCard />,
      title: "Practice account",
      detail: billing.subscription
        ? `${formatMonthly(billing.subscription.monthlyTotalCents)}/month · billing and contractors`
        : "Billing and contractors",
      onOpen: canManageOrganization ? () => navigate("account", { relative: "route" }) : undefined,
    },
  ];
  const manageCards = allManageCards.filter((c) => !hidesUntilOperating(operatingScope, c.id));

  // Feature settings that need action stay first. The checklist supplies the overall setup status.
  const orderedCapabilities = [
    ...capabilities.filter(capabilityNeedsAttention),
    ...capabilities.filter((c) => !capabilityNeedsAttention(c)),
  ];
  const setupComplete = canManageOrganization && setup === "complete" && statusRead === "ready"
    && address === "claimed" && !confirmOwner && !shut;
  const patientBookingOpen = setupComplete && !part2Pending && !environment.inSandboxMode
    && portalReady && onlineServices > 0 && bookingMode === "direct";
  const patientBookingAddress = getPatientPortalUrl(organization) || getHostedPatientPortalUrl(organization)
    || (isHostedMount() && claimedHostname ? `https://${claimedHostname}` : undefined);
  // The dashboard is behind the staff access and practice-closure gates.
  const registrationWorkspace = setupComplete && viewerIsOwner && operatingScope !== "receiving"
    ? [STAFF_WORKSPACES.RECEPTIONIST, STAFF_WORKSPACES.PRACTITIONER].find((workspace) =>
      availableWorkspaces.includes(workspace) && frontDeskActionGrants({
        isPatientViewer: false,
        closedToStaff: false,
        deskWorkspace: true,
        isReceptionist: workspace === STAFF_WORKSPACES.RECEPTIONIST,
        mayCall,
      }).register)
    : undefined;
  const sandboxStep = organization && showsSandboxStep(organization, canManageOrganization)
    ? <PracticeSandboxStep organization={organization} />
    : null;
  const sandboxWayBack = showsSandboxWayBack(organization, canManageOrganization) ? <SandboxWayBack /> : null;

  const doors = (
    <div className="practice-dashboard__doors">
      {manageCards.map((c) => (
        <div key={c.id} className="practice-dashboard__door-cell">
          <PracticeDoor icon={c.icon} title={c.title} detail={c.detail} onOpen={c.onOpen} />
          {c.retry && (
            <button type="button" className="btn btn-blue-ghost-sm practice-dashboard__manage-retry" onClick={c.retry.run}>
              <RotateCw />
              Try again{" "}<span className="sr-only">loading {c.retry.what}</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );

  if (statusRead === "noPractice") return (
    <div className="practice-dashboard">
      <div className="ak-page-body">
        <section className="ak-card ak-card--panel" role="status" aria-label="Practice status">
          <h1 className="ak-page-title">No practice selected</h1>
          <p className="ak-body">Choose a practice to view its setup and current status.</p>
        </section>
      </div>
    </div>
  );

  return (
    <div className={`practice-dashboard${setup === "complete" ? " practice-dashboard--status" : " practice-dashboard--setup"}`}>
      {baaRecord?.currentUnconfirmed && baaRecord.ownReceipt && (
        <p role="status" className="text-sm text-ink-muted">
          Your signature was recorded on {formatDayMonthYear(baaRecord.ownReceipt.signedAt)}; the agreement in force could not be confirmed just now.
        </p>
      )}
      <div className="practice-dashboard__header">
        {organization ? <PracticeMark organization={organization} size="lg" /> : (
          <div className="ak-org-mark ak-org-mark--lg" aria-hidden>
            {initialsOf(name)}
          </div>
        )}
        <div className="practice-dashboard__identity">
          <h1 className="ak-page-title">{name}</h1>
          <p className="practice-dashboard__meta">
            {counts && (
              <>
                {operatingScope === "receiving"
                  ? `${counts.people} ${counts.people === 1 ? "person" : "people"} `
                  : `${counts.locations} ${counts.locations === 1 ? "location" : "locations"} · ${counts.people} ${counts.people === 1 ? "person" : "people"} · ${counts.seats} clinician ${counts.seats === 1 ? "seat" : "seats"} `}·{" "}
              </>
            )}
            {today}
          </p>
          {setupComplete && !part2Pending && <p className="practice-dashboard__setup-complete">Practice setup complete</p>}
          {patientBookingOpen && (
            <p className="text-sm text-muted-foreground">
              Patients can now book online {patientBookingAddress ? (
                <>at <PortalLink href={patientBookingAddress} audience="patient" className="underline">{patientBookingAddress}</PortalLink>.</>
              ) : "through your patient portal."}
            </p>
          )}
          {registrationWorkspace && (
            <p className="text-sm text-muted-foreground">
              To add a patient, choose {registrationWorkspace} in the workspace menu, then select Register.
            </p>
          )}
        </div>
      </div>

      <div className="ak-page-body">
      {shut && (
        <section className="ak-notice ak-notice--error flex-col" role="alert" aria-label="Practice cannot be used yet">
          <div className="practice-dashboard__unavailable-head">
            <TriangleAlert aria-hidden />
            This practice cannot be used yet
          </div>
          <p className="practice-dashboard__unavailable-body">{shut.message}</p>
          {shut.refusal === "agency-baa-not-signed" && (
            <PortalLink className="btn btn-blue-ghost" href={environment.contractorsConsoleUrl} audience="contractor" target="_blank" rel="noopener noreferrer">
              Open the contractors console
            </PortalLink>
          )}
        </section>
      )}
      {environment.inSandboxMode && (
        <SandboxSamplePanel
          canManage={canManageOrganization}
          onRestored={onSandboxRestored}
          setupSummary={counts ? `${counts.locations} ${counts.locations === 1 ? "location" : "locations"} · ${counts.people} ${counts.people === 1 ? "person" : "people"} · current schedules` : undefined}
        />
      )}
      {needsAddress && (
        <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Practice web address">
          <div className="ak-card__title">Choose your practice web address</div>
          <div className="practice-setup__next">
            Required before Practice setup. It is permanent once saved, even if you only use your own website.
          </div>
          <div className="practice-setup__actions">
            <button type="button" className="btn btn-blue" onClick={() => openOverlay("address")}>
              Choose address
            </button>
          </div>
        </section>
      )}
      {address === "checking" && setup !== "complete" && (
        <div className="practice-dashboard__checking">
          <Spinner />
          Checking your practice web address
        </div>
      )}
      {address === "failed" && (
        <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Practice web address status">
          <div className="ak-card__title">Your practice web address could not be checked</div>
          <div className="practice-setup__next">
            Practice setup continues once we can confirm this practice's permanent address. Nothing has been changed.
          </div>
          <div className="practice-setup__actions">
            <button type="button" className="btn btn-blue-ghost" onClick={onRetryAddress}>
              <RotateCw />
              Try again
            </button>
          </div>
        </section>
      )}
      {confirmOwner && organization?.id && (
        <ConfirmPracticeOwner
          organizationId={organization.id}
          onConfirmed={onOwnerChanged}
          canNameSomeoneElse={canNameSomeoneElse}
          onAddStaff={() => navigate("/dashboard/staff/new")}
          staffBlockers={staffBlockers}
          nominatePath={
            <OrganizationOwnerNotice
              organizationId={organization.id}
              canNominate={canManageOrganization}
              candidates={ownerPicker.candidates}
              onOwnerAssignedChange={(assigned) => {
                if (assigned) onOwnerChanged();
              }}
            />
          }
        />
      )}
      {!confirmOwner && showSetupGuide && address === "claimed" && (
        <PracticeSetupGuide
          agency={agencySetup}
          steps={setupSteps}
          doneDetail={setupDoneDetail}
          doneTitle={setupDoneTitle}
          unavailableTitle={baaRecord?.currentUnconfirmed ? { baa: "Check current BAA standing" } : undefined}
          todoTitle={joinedInvitee ? { clinician: `Finish setting up ${joinedInvitee.name}` } : pendingInvitee ? { clinician: `${pendingInvitee.name} — invitation pending` } : clinicianNeedsLocation ? { clinician: "Add your office location first" } : undefined}
          todoDetail={joinedInvitee
            ? { clinician: joinedInvitee.seated
              ? "Their seat is assigned. Add the services they provide and their working hours."
              : "They have joined. Assign their seat, then add the services they provide and their working hours." }
            : pendingInvitee ? { clinician: `Sent to ${pendingInvitee.email}. Waiting for them to accept and sign in.` }
            : operatingScope === "receiving" ? { location: "Your office address. Staff, including whoever works your referrals, are added under it." }
            : clinicianNeedsLocation ? { clinician: `Clinicians are added under an office. Add it in step ${locationStepNumber}, then invite them here.` } : undefined}
          unavailableDetail={shut?.message}
          laterNote={operatingScope === "receiving" ? "More locations, services and clinicians wait until this practice chooses to see its own patients here." : pendingInvitee && !joinedInvitee ? "No seat is assigned yet. Once they accept and sign in, assign their seat here." : undefined}
          onOpenStep={openSetupStep}
          patientPagesStep={pagesStage ? (
            <PatientPagesDoor
              pagesReady={!portalPagesPending}
              onOpen={() => openOverlay("portal-pages")}
            />
          ) : undefined}
          optionalStep={operatingScope === "receiving" || setup === "complete" ? undefined : <>
            {!routingChosen && canManageOrganization && (
              <div className="practice-setup__next">
                <p>Where should incoming referrals go?</p>
                <p className="ak-field-help">Choose your front desk or a referral coordinator. You can do this later.</p>
                <button type="button" className="btn btn-blue-ghost" onClick={() => openSetupStep("routing")}>
                  Choose referral destination
                </button>
              </div>
            )}
            {sandboxStep ?? sandboxWayBack}
          </>}
          collapseKey={onboardingCollapseKey(selectedPractitionerRole?.id, organization?.id)}
        />
      )}
      {!confirmOwner && setup === "pages" && !showSetupGuide && address === "claimed" && (
        <PortalPagesPending onOpen={() => openOverlay("portal-pages")} />
      )}
      {setup === "checking" && address === "claimed" && (
        <div className="practice-dashboard__checking">
          <Spinner />
          Checking your practice setup
        </div>
      )}
      {!confirmOwner && setup === "complete" && (sandboxStep || (sandboxWayBack && operatingScope !== "receiving")) && (
        <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Sandbox Mode">
          {sandboxStep ?? sandboxWayBack}
        </section>
      )}

      {operatingScope === "receiving" && canManageOrganization && address === "claimed" && !confirmOwner && (
        <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Operate here">
          <div className="ak-card__title">Set up to receive referrals</div>
          <div className="practice-setup__next">
            More locations, services, schedules, clinician seats and billing stay out of the way until this practice
            chooses to see its own patients here.
          </div>
          {operateError && <div className="practice-setup__next" role="alert">{operateError}</div>}
          <div className="practice-setup__actions">
            {operateState.status === "unconfirmed" ? (
              <button type="button" className="btn btn-blue-ghost" onClick={() => void checkOperating()}>Check again</button>
            ) : null}
            <button type="button" className="btn btn-blue-ghost" disabled={operateHeld} onClick={() => void startOperating()}>
              {operateState.status === "checking" ? "Checking…" : operating ? "Starting…" : "Start operating here"}
            </button>
          </div>
        </section>
      )}
      {setup === "complete" ? (
        <div className="practice-dashboard__columns">
          <section className="practice-dashboard__band" aria-labelledby="practice-dashboard-can-do">
            <h2 id="practice-dashboard-can-do" className="ak-caption practice-dashboard__band-head">What your practice can do</h2>
            {statusRead === "checking" ? (
              <div className="practice-dashboard__checking">
                <Spinner />
                Checking practice status
              </div>
            ) : statusRead === "denied" ? (
              <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Practice status">
                <div className="ak-card__title">Practice status is not available to you</div>
                <div className="practice-setup__next">
                  Your role cannot read everything this status is built from, so it is not shown. An administrator can see it.
                </div>
              </section>
            ) : statusRead === "failed" ? (
              <section className="ak-notice ak-notice--error flex-col" aria-label="Practice status">
                <div className="practice-dashboard__unavailable-head">
                  <TriangleAlert aria-hidden />
                  Could not check practice status
                </div>
                <p className="practice-dashboard__unavailable-body">Your settings have not changed. Try again to load the current status.</p>
                <button type="button" className="btn btn-red-ghost" onClick={onRetryStatus}>
                  <RotateCw />
                  Try again
                </button>
              </section>
            ) : (
              <div className="ak-card-list">
                {orderedCapabilities.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    disabled={!c.onOpen}
                    onClick={c.onOpen}
                    className={`ak-card practice-dashboard__ability practice-dashboard__ability--${c.status}${capabilityNeedsAttention(c) ? " ak-card--edge ak-card--open" : ""}`}
                  >
                    <span className="practice-dashboard__ability-icon" aria-hidden>{c.icon}</span>
                    <span className="flex min-w-0 flex-col">
                      <span className="ak-card__title ak-card__title--lead">{c.title}</span>
                      <span className="ak-card__description mt-[3px]">{c.detail}</span>
                    </span>
                    <span className="practice-dashboard__ability-status">{c.statusLabel}</span>
                    {c.onOpen ? <ChevronRight aria-hidden className="ak-chev practice-dashboard__go" /> : <span aria-hidden />}
                  </button>
                ))}
              </div>
            )}
          </section>
          <section className="practice-dashboard__band" aria-labelledby="practice-dashboard-manage">
            <h2 id="practice-dashboard-manage" className="ak-caption practice-dashboard__band-head">
              The practice <span className="practice-dashboard__band-sub">Manage your practice</span>
            </h2>
            {doors}
          </section>
        </div>
      ) : (
        <section className="practice-dashboard__band" aria-labelledby="practice-dashboard-manage">
          <h2 id="practice-dashboard-manage" className="ak-caption practice-dashboard__band-head">The practice</h2>
          {doors}
        </section>
      )}
      </div>
      <Sheet open={activeOverlay !== null} onOpenChange={(open) => !open && requestCloseOverlay()}>
        <SheetContent
          className="ak-panel gap-0 sm:max-w-none"
          onOpenAutoFocus={(event) => {
            if (activeOverlay !== "video-booking" || !(event.target instanceof HTMLElement)) return;
            const title = event.target.querySelector<HTMLElement>('[data-slot="sheet-title"]');
            if (!title) return;
            event.preventDefault();
            title.focus();
          }}
        >
          <OverlayFooterHost>
          <SheetHeader className="ak-overlay__header">
            <SheetTitle tabIndex={activeOverlay === "video-booking" ? -1 : undefined}>
              {activeOverlay === "address" && addressView !== "choose" ? ADDRESS_VIEW_TITLE[addressView] : inClinicianSetup ? "Set up clinician appointments" : inClinicianSeat ? "Assign a clinician seat" : agencySetup && overlayCopy?.step ? setupStepCopy(overlayCopy.step, true).todo : overlayCopy?.title}
            </SheetTitle>
            {overlayCopy?.step && stepPosition.number > 0 ? (
              <SheetDescription className="ak-overlay__description">
                Step {stepPosition.number} of {stepPosition.total} · {stepNotSaved ? "not saved" : inClinicianSetup ? "seat assigned" : inClinicianSeat ? "ready for a seat" : inClinicianSelf ? "or add your own practitioner role" : overlayCopy.subtitle}
              </SheetDescription>
            ) : overlayCopy?.subtitle ? (
              // A step's subtitle is written to follow "Step n of m ·"; standing alone it starts the sentence.
              <SheetDescription className="ak-overlay__description">
                {overlayCopy.step ? overlayCopy.subtitle.charAt(0).toUpperCase() + overlayCopy.subtitle.slice(1) : overlayCopy.subtitle}
              </SheetDescription>
            ) : (
              <SheetDescription className="sr-only">{overlayCopy?.title}</SheetDescription>
            )}
          </SheetHeader>
          {/* The readiness cards stand on the page ground, as the deck draws that sheet. */}
          <div className={`ak-overlay__body flex-1${activeOverlay && PAPER_OVERLAYS.has(activeOverlay) ? " bg-paper" : ""}`}>
          {(activeOverlay === "booking-reminders" || activeOverlay === "video-booking") && (
            <BookingAndRemindersPage onDirtyChange={overlayDirty.report} />
          )}
          {activeOverlay === "identity" && (canManageOrganization
            ? <IdentityPanel primaryLocation={primaryLocation} onDirtyChange={overlayDirty.report} onUnsavedChange={setIdentityUnsaved} />
            : <IdentityFacts organization={organization} primaryLocation={primaryLocation} />)}
          {activeOverlay === "agreements" && <AgreementsPage inForce={baaActive === true} />}
          {activeOverlay === "portal-pages" && (
            <>
              <PatientPortalPageSettings embedded onPagesChange={setSitePages} />
              <OverlayActions>
                <button type="button" className="btn btn-blue" onClick={closeOverlay}>Back to setup</button>
              </OverlayActions>
            </>
          )}
          {activeOverlay === "clinician-readiness" && <ClinicianReadinessContent read={clinicians} onOpenBookingRules={canManageOrganization ? () => openOverlay("booking-reminders") : undefined} />}
          {activeOverlay === "setup-clinician" && <FirstClinicianPanel onDirtyChange={overlayDirty.report} onSetupChange={setClinicianSetup} onModeChange={setClinicianMode} onSeatChange={setClinicianSeat} onInvitationsChange={onInvitationsChange} offerDraft={false} resumeOwnRole={!joinedInvitee && !pendingInvitee} resumeRoleId={joinedInvitee?.practitionerRoleId} signedInName={currentUser?.fhir?.name ? formatFhirHumanName(currentUser.fhir.name) : null} readCurrentPractitioners={clinicians.readCurrentPractitioners} />}
          {activeOverlay === "setup-location" && (
            locationStep.mode !== "add" && stepLocation && stepZone ? (
              <div className="space-y-4" data-testid="primary-location-saved">
                <p className="text-sm text-muted-foreground">
                  {[stepLocation.name || "Your primary location", stepLocation.address && formatSingleAddress(stepLocation.address), timeZoneDisplayName(stepZone)].filter(Boolean).join(" · ")}
                </p>
                <OverlayActions>
                  <button type="button" className="btn btn-blue" onClick={closeOverlay}>Back to setup</button>
                </OverlayActions>
              </div>
            ) : locationStep.mode !== "add" && stepLocation ? (
              <LocationTimeZoneRepair location={stepLocation} help={PRIMARY_ZONE_HELP} onSaved={() => { onLocationSaved?.(); closeOverlay(); }} />
            ) : operatingScope === "receiving" ? (
              <ConfirmPracticeOffice
                canManage={canManageOrganization}
                timezoneHelp={PRIMARY_ZONE_HELP}
                onDirtyChange={(dirty) => {
                  if (dirty) locationFormUsed.current = true;
                  overlayDirty.report(dirty);
                }}
                onConfirmed={closeOverlay}
              />
            ) : (
              <AddLocationForm
                makePrimary
                submitLabel="Save"
                nameLabel="Name this location"
                nameHelp="Patients see this when they pick where to be seen."
                timezoneHelp={PRIMARY_ZONE_HELP}
                onDirtyChange={(dirty) => {
                  if (dirty) locationFormUsed.current = true;
                  overlayDirty.report(dirty);
                }}
                onSaved={() => { onLocationSaved?.(); closeOverlay(); }}
                failedTitle="Location wasn't saved"
                savingText="Saving location…"
                onSaveFailedChange={setStepNotSaved}
              />
            )
          )}
          {activeOverlay === "address" && (
            <PracticeAddressPanel
              onDirtyChange={overlayDirty.report}
              onViewChange={setAddressView}
              onSaved={onAddressClaimed}
              onContinue={closeOverlay}
            />
          )}
          {activeOverlay === "setup-owner" && organization?.id && (
            // The owner an agency named confirms it here; everybody else gets the picker.
            <ConfirmPracticeOwner
              organizationId={organization.id}
              onConfirmed={onOwnerChanged}
              canNameSomeoneElse={canNameSomeoneElse}
              onAddStaff={() => navigate("/dashboard/staff/new")}
              staffBlockers={staffBlockers}
              nominatePath={
                <OrganizationOwnerNotice
                  organizationId={organization.id}
                  canNominate={canManageOrganization}
                  candidates={ownerPicker.candidates}
                  onOwnerAssignedChange={(assigned) => {
                    if (assigned) onOwnerChanged();
                  }}
                />
              }
            />
          )}
          {activeOverlay === "setup-msa" && (
            msaRechecking ? (
              <div className="text-sm text-muted-foreground" role="status">Checking your practice details…</div>
            ) : baaRecord?.msa?.preview ? (
              <MsaAcceptForm
                key={baaRecord.msa.preview.version + baaRecord.msa.preview.factsDigest}
                preview={baaRecord.msa.preview}
                onDirtyChange={overlayDirty.report}
                onRefresh={() => onMsaAccepted?.()}
                onAddDetails={() => openSetupStep(setupSteps.find((step) => step.id === "location" && step.state !== "done")?.id ?? "contact")}
                onAccepted={() => {
                  onMsaAccepted?.();
                  closeOverlay();
                }}
              >
                {({ body, actions }) => (
                  <div className="space-y-4">
                    {body}
                    <OverlayActions>{actions}</OverlayActions>
                  </div>
                )}
              </MsaAcceptForm>
            ) : (
              <div className="text-sm text-muted-foreground">The agreement could not be loaded. Close this and try again.</div>
            )
          )}
          {activeOverlay === "setup-baa" && (
            baaRecord?.currentUnconfirmed ? (
              <div className="space-y-3">
                <p>Your signature is recorded. The agreement now in force could not be confirmed.</p>
                <button type="button" className="btn btn-blue-ghost" onClick={() => navigate("baa", { relative: "route" })}>
                  View your agreement
                </button>
              </div>
            ) : baaRecord?.status !== "active" && !baaRecord?.pending && baaRecord?.msa?.standing.state === "outstanding" ? (
              // The first BAA follows the owner's MSA acceptance; the server refuses it until then.
              <div className="space-y-3">
                <div className="text-sm text-muted-foreground">
                  Your practice owner accepts the Master Subscription Agreement before the first Business Associate Agreement.
                </div>
                <button type="button" className="btn btn-blue" onClick={() => openSetupStep("msa")}>
                  Accept the agreement
                </button>
              </div>
            ) : baaRecord?.pending || baaRecord?.status === "pending" ? (
              // A custom agreement awaiting counter-signature is managed where it can be withdrawn.
              <div className="space-y-3">
                <div className="text-sm text-muted-foreground">
                  Your uploaded agreement is waiting for our counter-signature.
                </div>
                <button type="button" className="btn btn-blue-ghost" onClick={() => navigate("baa", { relative: "route" })}>
                  View your agreement
                </button>
              </div>
            ) : (
              <BaaSignForm
                suggestedTitle={baaRecord?.msa?.selected?.signerTitle}
                pdfTemplateUrl={baaRecord?.pdfTemplateUrl}
                htmlTemplateUrl={baaRecord?.htmlTemplateUrl}
                published={baaRecord?.document}
                onDirtyChange={overlayDirty.report}
                onSigned={((opened: number) => (record: BaaRecord, proof?: SignProof) => {
                  if (overlayOpening.current !== opened) return;
                  onBaaSigned(signedRecordFor(baaRecord, record, proof));
                  closeOverlay();
                })(overlayOpening.current)}
              >
                {({ body, actions }) => (
                  <div className="space-y-4">
                    {body}
                    <p className="practice-setup__altdoor">
                      <b>Your own agreement instead?</b>{" "}
                      <Link className="ak-link" to="baa" relative="route">Upload it</Link> and we counter-sign it. Your portal
                      opens only once both sides have signed, so this way takes longer.
                    </p>
                    <OverlayActions>{actions}</OverlayActions>
                  </div>
                )}
              </BaaSignForm>
            )
          )}
          {activeOverlay === "setup-contact" && (
            <IdentityPanel variant="contact-step" onDirtyChange={overlayDirty.report} onContactSaved={closeOverlay} onSaveFailedChange={setStepNotSaved} />
          )}
          {activeOverlay === "setup-part2" && canDeclarePart2 && organization?.id && (
            <Part2DeclarationSection organizationId={organization.id} onSaved={closeOverlay} onDirtyChange={overlayDirty.report} />
          )}
          {activeOverlay === "setup-services" && (
            <PracticeCategoriesStep onDirtyChange={overlayDirty.report} onDone={closeOverlay} onOpenServices={openServicesList} />
          )}
          </div>
          <OverlayFooter />
          </OverlayFooterHost>
        </SheetContent>
      </Sheet>

      {confirmDiscard && (
        <DiscardChangesDialog
          description={activeOverlay === "identity" && identityUnsaved ? identityUnsaved : inClinicianSetup ? "Appointment setup has not been saved." : inClinicianSelf ? "Your practitioner role has not been added." : overlayCopy?.unsaved ?? "Your changes have not been saved."}
          onKeepEditing={() => {
            setConfirmDiscard(false);
            setLeavingTo(null);
          }}
          onDiscard={() => {
            setConfirmDiscard(false);
            closeOverlay();
            if (leavingTo !== null) sheetGuard.leaveTo(leavingTo);
            setLeavingTo(null);
          }}
        />
      )}
    </div>
  );
};

export default PracticeDashboardPage;
