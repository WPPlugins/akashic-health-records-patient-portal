import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { onStaffInvitationsChanged } from "../../../utils/staffInvitationChanges";
import { heldPractitionerRoles } from "../../../utils/heldPractitionerRoles";
import { useRereadOnReturn } from "../../../hooks/useRereadOnReturn";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { RowStatus } from "../../../components/ui/row-meta";
import {
  useClinicianInvitationService,
  type ClinicianInvitation,
  type InvitationOutcome,
  type NewClinicianInvitation,
} from "../../../services/ClinicianInvitationService";
import {
  heldInvitationOperation, heldInvitationNotice, heldOperationId, heldResends, holdInvitationOperation, invitationOperationHolder, invitationOutcomeNotice,
  invitationOutcomeUnknown, newInvitationOperationId, receiptOf, releaseInvitationOperation, retainInvitationReceipt, requestDigest, resendHolder, TRACKING_REFUSED,
  type InvitationResult,
} from "../../../utils/staff/invitationOutcome";
import { isSaveRetired, useSaveScope } from "../../../utils/saveOperation";
import { invitationStateOf, openClinicianInvitations } from "../../../utils/clinicianInvitationState";
import { describeFetchFailure, describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { readBackResend, RESEND_CHANGED, RESEND_UNCONFIRMED } from "../../../utils/staff/invitationResend";
import { usePractitionerRoleServiceContext } from "../../../services/PractitionerRoleService";
import { useAuthServiceContext } from "../../../services/AuthService";
import { CLINICAL_ORGANIZATION_ROLE_CODES, rosterHasClinician } from "../../../utils/staffRoleCatalog";
import { isClinicianEnabled } from "../../../utils/clinicianEnabled";
import { useDirtyReport } from "../../../hooks/useDirtyReport";
import { notifyPractitionerRolesChanged, onPractitionerRolesChanged } from "../../../utils/practitionerRolesChanged";
import { onViewerChange, viewerEpoch } from "../../../utils/writeThroughHold";
import type { useFhirPractitioners } from "../../../hooks/useFhirPractitioners";
import { HttpError } from "../../../services/HttpService";
import { CLINICAL_ROLE_GROUPS, clinicalRoleTemplate } from "../../../utils/clinicalRoleChoice";
import { commonRolesFirst } from "../../../utils/rolePickerGroups";
import ClinicianReadinessPage from "./ClinicianReadinessPage";
import FirstClinicianSeat, { SEAT_NEEDS_THE_GRANT } from "./FirstClinicianSeat";
import { useOptionalStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import { useOptionalBillingContext } from "../../../services/BillingContext";
import { clinicianSeatOffer } from "../../../utils/clinicianSeatCharge";
import FirstClinicianAppointments from "./FirstClinicianAppointments";
import "./FirstClinicianPanel.css";
import { HeldInvitationHelp } from "../../../components/SetupHelpWidget/HeldInvitationHelp";

/**
 * Setup step 5: invite a clinician, or make yourself one. Nothing here assigns a seat until the person
 * holds a practitioner role and has signed in; then the included seat is assigned here. The step completes on readiness.
 */

type Read = "checking" | "failed" | ClinicianInvitation[];
type Mode = "invite" | "self";
type SeatTarget = Omit<React.ComponentProps<typeof FirstClinicianSeat>, "onAssigned" | "onBack">;
type SeatRead = { pending: boolean; seated?: boolean };

const seatKey = (roleId: string, practitionerId?: string): string => JSON.stringify([roleId, practitionerId]);

const EMPTY: NewClinicianInvitation = { firstname: "", lastname: "", email: "", npi: "", personalMobile: "" };
const INVITEE_ELIGIBLE = "Invitation accepted, signed in, and practitioner role confirmed for this practice.";
const SELF_ELIGIBLE = "Your practitioner role is confirmed for this practice.";
const CLINICAL_PICKER_GROUPS = commonRolesFirst(CLINICAL_ROLE_GROUPS);

export const FirstClinicianPanel = ({
  onDirtyChange,
  showReadiness = true,
  offerDraft = true,
  onSetupChange,
  onModeChange,
  onSeatChange,
  onInvitationsChange,
  signedInName,
  resumeOwnRole = false,
  resumeRoleId,
  startWithInvitation = false,
  readCurrentPractitioners,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  /** The setup step reports readiness beneath the invitations; the staff directory does not. */
  showReadiness?: boolean;
  offerDraft?: boolean;
  // Lets the host sheet retitle itself for appointment setup; the panel then drops its own heading.
  onSetupChange?: (inSetup: boolean) => void;
  // Lets the host sheet title each mode the way the approved frames do.
  /** The mode, and the words for the self path: an owner who is already a clinician sets up their own appointments. */
  onModeChange?: (mode: Mode, selfLabel: string) => void;
  onSeatChange?: (inSeat: boolean) => void;
  /** Called after an invitation is created, so a checklist beside this panel can show it as sent. */
  onInvitationsChange?: () => void;
  // The self mode names the account it adds a practitioner role to.
  signedInName?: string | null;
  // The setup step reopens where the owner left off when they already made their own clinician role here. The staff
  // directory does not: there the panel is for inviting somebody else.
  resumeOwnRole?: boolean;
  /** A joined invitee the step names: it opens on their seat or setup instead of the owner's own role. */
  resumeRoleId?: string;
  /** The Staff invite action starts a new form; setup keeps its existing invitation history. */
  startWithInvitation?: boolean;
  readCurrentPractitioners?: ReturnType<typeof useFhirPractitioners>["readCurrentPractitioners"];
}) => {
  const service = useClinicianInvitationService();
  const mayAssignSeat = useOptionalStaffPermissionServiceContext()?.canManage("clinicians") === true;
  const billing = useOptionalBillingContext();
  const offer = clinicianSeatOffer(
    billing?.billingChecked && !billing.clinicianCountSettling ? billing.clinicianCount : undefined,
    billing?.addOnPricing?.unitPriceCents?.clinicianSeats,
  );
  const inviteSeatNote = offer?.included ? "The included seat is available."
    : !offer ? "Check whether the included seat is available before assigning a seat."
      : `Your included seat is in use. ${offer.monthlyPrice
          ? `An extra seat costs ${offer.monthlyPrice}.` : "Check the current price before assigning a seat."}`;
  const inviteFormId = useId();
  const selfFormId = useId();
  const [read, setRead] = useState<Read>("checking");
  const [mode, setMode] = useState<Mode>("invite");
  const [showForm, setShowForm] = useState(startWithInvitation);
  const [draft, setDraft] = useState<NewClinicianInvitation>(EMPTY);
  const [selfNpi, setSelfNpi] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [selfRoleCode, setSelfRoleCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Help for a held invitation belongs to the one problem it came with; any other problem, or none, hides it.
  const [heldHelp, setHeldHelp] = useState<{ reference: string; opening: string; problem: string } | undefined>();
  const [notice, setNotice] = useState<string | null>(null);
  // The one invitation press whose answer is not known yet: this opening's, with the request it sent, or one held in
  // the tab from an earlier opening, which only Check or a deliberate Start over settles.
  const frozen = useRef<{ operationId: string; request: NewClinicianInvitation; send: boolean; digest: string; holder: string } | undefined>(undefined);
  const [unresolved, setUnresolved] = useState<string | undefined>(() => heldOperationId(invitationOperationHolder("create")));
  const [checking, setChecking] = useState(false);
  // One press at a time, decided before anything awaits.
  const inFlight = useRef(false);
  // Rows with a resend whose answer is not known, read again after each press.
  const [resendsHeld, setResendsHeld] = useState(0);
  const [openingId] = useState(() => newInvitationOperationId());
  // Every invitation press belongs to this panel and the person signed in: once either moves on, nothing it learns is shown.
  const inviteScope = useSaveScope("first-clinician-invitations");
  const [selfRole, setSelfRole] = useState<{ practitionerId: string; practitionerRoleId: string; seatKnown: boolean } | null>(null);
  const [seatFor, setSeatFor] = useState<SeatTarget | null>(null);
  const [setupFor, setSetupFor] = useState<{ practitionerId: string; practitionerRoleId: string; name: string } | null>(null);
  const [setupDirty, setSetupDirty] = useState(false);
  // A saved setup stays on screen; dropping back to the role form asked for a role already held.
  const [saved, setSaved] = useState<{ target: NonNullable<typeof setupFor>; warning?: string } | null>(null);

  const { readPractitionerRole } = usePractitionerRoleServiceContext();
  const { practitionerRoles: ownRoles, currentOrganization } = useAuthServiceContext();
  const organizationId = currentOrganization?.id;
  const invitations = useMemo(() => Array.isArray(read) ? openClinicianInvitations(read) : [], [read]);
  const seatReads = useMemo(() => new Map<string, SeatRead>(), [organizationId]);
  const liveSeatReads = useRef<typeof seatReads | null>(null);
  useLayoutEffect(() => {
    liveSeatReads.current = seatReads;
    return () => { liveSeatReads.current = null; };
  }, [seatReads]);
  const inviteSeatKeys = useRef(new Set<string>());
  // A refreshed list may still name the role being checked. Retire a read only when its target leaves the list.
  useLayoutEffect(() => {
    if (read === "checking") return;
    const keys = new Set(invitations.flatMap((invite) =>
      invite.status === "accepted" && invite.practitionerRoleId ? [seatKey(invite.practitionerRoleId, invite.practitionerId)] : []));
    for (const key of inviteSeatKeys.current) if (!keys.has(key)) seatReads.delete(key);
    inviteSeatKeys.current = keys;
  }, [invitations, read, seatReads]);
  const [seatAnswers, setSeatAnswers] = useState<{ reads: typeof seatReads; values: Record<string, SeatRead> }>();
  const seats = seatAnswers?.reads === seatReads ? seatAnswers.values : {};

  // A new check for the same role supersedes the older one, including a background check still in flight.
  const checkRoleSeat = useCallback(async (practitionerRoleId: string, practitionerId?: string) => {
    const key = seatKey(practitionerRoleId, practitionerId);
    const request: SeatRead = { pending: true };
    seatReads.set(key, request);
    const belongs = () => liveSeatReads.current === seatReads && seatReads.get(key) === request;
    try {
      const role = await readPractitionerRole(practitionerRoleId);
      if (!belongs()) return undefined;
      if (role?.resourceType !== "PractitionerRole" || role.id !== practitionerRoleId || role.active === false
        || (role.practitioner?.reference && practitionerId && role.practitioner.reference !== `Practitioner/${practitionerId}`)
        || (role.organization?.reference && role.organization.reference !== `Organization/${organizationId}`)) {
        throw new Error("The invited clinician's role could not be confirmed.");
      }
      request.seated = isClinicianEnabled(role);
      return request.seated;
    } catch (error) {
      if (belongs()) throw error;
      return undefined;
    } finally {
      if (belongs()) {
        request.pending = false;
        setSeatAnswers((previous) => ({
          reads: seatReads,
          values: { ...(previous?.reads === seatReads ? previous.values : {}), [key]: request },
        }));
      }
    }
  }, [organizationId, readPractitionerRole, seatReads]);

  // A role that already holds a seat goes straight to appointment setup: offering the seat again would
  // price a second one for somebody already seated.
  // Each choice of whose setup to open retires the one before, so a late read cannot replace a later choice.
  const opening = useRef(0);
  const supersede = () => {
    setBusyId(null);
    return ++opening.current;
  };
  const checkSeatAndContinue = async (target: SeatTarget, intent: "check" | "open" = "open") => {
    const turn = supersede();
    setProblem(null);
    setBusyId(target.practitionerRoleId);
    try {
      const seated = await checkRoleSeat(target.practitionerRoleId, target.practitionerId);
      if (turn !== opening.current || liveSeatReads.current !== seatReads || seated === undefined || intent === "check") return;
      if (seated) {
        setSelfRole(null);
        setSetupFor({ practitionerId: target.practitionerId, practitionerRoleId: target.practitionerRoleId, name: target.name });
      } else if (mayAssignSeat) {
        setSeatFor(target);
      }
    } catch (error) {
      if (turn === opening.current && liveSeatReads.current === seatReads) setProblem(describeFetchFailure(error, "This clinician's seat could not be checked"));
    } finally {
      if (turn === opening.current) setBusyId(null);
    }
  };

  const dirty = Object.values(draft).some((value) => Boolean(value?.trim())) || Boolean(selfNpi.trim()) || (setupFor !== null && setupDirty);
  useDirtyReport(dirty, onDirtyChange);
  useEffect(() => { onSetupChange?.(setupFor !== null || saved !== null); }, [setupFor, saved, onSetupChange]);
  useEffect(() => { onSeatChange?.(seatFor !== null); }, [seatFor, onSeatChange]);

  // Only the latest read or change of the list is shown, so a slow older answer cannot undo a newer one.
  const listTurn = useRef(0);
  const readList = useCallback(async (keepOnFailure: boolean) => {
    const turn = ++listTurn.current;
    try {
      const list = await service.listInvitations();
      if (turn === listTurn.current) setRead(list);
    } catch {
      if (!keepOnFailure && turn === listTurn.current) setRead("failed");
    }
  }, [service]);

  const load = useCallback(async () => {
    setRead("checking");
    await readList(false);
  }, [readList]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An acceptance happens in the invitee's own browser, often minutes later, so a waiting invitation is checked again
  // on return and on a timer while this page is in view. A failed re-check keeps what is shown.
  const recheck = useCallback(() => {
    void readList(true);
  }, [readList]);
  useRereadOnReturn(recheck);
  useEffect(() => onStaffInvitationsChanged(organizationId => {
    if (organizationId === currentOrganization?.id) recheck();
  }), [currentOrganization?.id, recheck]);
  // Joining finishes on the server a few seconds after acceptance, so an accepted one with no role yet is still waited on.
  const waiting = Array.isArray(read) && read.some((invitation) => invitation.status === "pending"
    || (invitation.status === "accepted" && !invitation.practitionerRoleId));
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") recheck();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [waiting, recheck]);

  // An accepted invitation says nothing about the seat; the invitee's role does, so read it per list.
  useEffect(() => {
    for (const invitation of invitations) {
      const id = invitation.practitionerRoleId;
      if (invitation.status !== "accepted" || !id || seatReads.get(seatKey(id, invitation.practitionerId))?.pending) continue;
      void checkRoleSeat(id, invitation.practitionerId).catch(() => undefined);
    }
  }, [invitations, checkRoleSeat, seatReads]);

  const replace = (next: ClinicianInvitation) => {
    listTurn.current += 1;
    setRead((current) => (Array.isArray(current)
      ? [next, ...current.filter((invitation) => invitation.id !== next.id)]
      : [next]));
  };

  const save = async (sendNow: boolean) => {
    setProblem(null);
    setNotice(null);
    const practitionerRole = clinicalRoleTemplate(roleCode);
    if (sendNow && !practitionerRole) {
      setProblem("Choose their clinical role.");
      return;
    }
    if (inFlight.current) return;
    inFlight.current = true;
    const request: NewClinicianInvitation = {
      firstname: draft.firstname.trim(),
      lastname: draft.lastname.trim(),
      email: draft.email.trim(),
      ...(draft.npi?.trim() && { npi: draft.npi.trim() }),
      ...(draft.personalMobile?.trim() && { personalMobile: draft.personalMobile.trim() }),
      ...(practitionerRole && { practitionerRole }),
    };
    const digest = requestDigest({ request, send: sendNow });
    // A press whose answer is not known is repeated only exactly as it was first sent; anything else waits for it.
    const holder = invitationOperationHolder("create");
    const pending = frozen.current;
    const held = heldInvitationOperation(holder);
    const refuse = (text: string) => {
      inFlight.current = false;
      setProblem(text);
    };
    if (pending && pending.holder !== holder) return refuse("This invitation belongs to the earlier signed-in person and practice. Return there to check it.");
    if (pending && pending.digest !== digest) {
      return refuse("You changed the details after an invitation we could not check. Check that invitation first, or put its details back to send it again.");
    }
    if (!pending && held === "unreadable") return refuse(TRACKING_REFUSED);
    if (!pending && typeof held === "object") {
      setUnresolved(held.operationId);
      return refuse("An earlier invitation from this tab was not confirmed. Check the earlier invitation first, or start a new invitation instead.");
    }
    const operationId = pending?.operationId ?? newInvitationOperationId();
    const sent = pending ? { request: pending.request, send: pending.send } : { request, send: sendNow };
    if (!pending && !holdInvitationOperation(holder, { operationId, opening: openingId })) return refuse(TRACKING_REFUSED);

    setSaving(true);
    const press = inviteScope.start();
    const name = `${sent.request.firstname} ${sent.request.lastname}`.trim() || sent.request.email;
    const unknown = () => {
      frozen.current = { operationId, ...sent, digest, holder };
      setUnresolved(operationId);
    };
    try {
      const outcome = await service.createInvitation(sent.request, { send: sent.send, operationId, ...(typeof held === "object" && held.receipt?.invitationId && { originalInvitationId: held.receipt.invitationId }), transport: press.transport });
      press.admit();
      if (outcome.receipt) retainInvitationReceipt(holder, operationId, outcome.receipt);
      if (receiptOf(outcome).save !== "saved") {
        unknown();
        setProblem(invitationOutcomeNotice(outcome, name).text);
        return;
      }
      settledCreate(operationId, outcome, name);
    } catch (error) {
      if (isSaveRetired(error) || !press.belongs()) return;
      // NO ANSWER IS NOT A NO. It may have saved and sent, so this press is read back by its operation, through its
      // own transport, never repeated to find out. The entries stay in the form either way.
      if (invitationOutcomeUnknown(error) || !(error instanceof HttpError)) {
        unknown();
        let checked = service.checkInvitationOperation
          ? await Promise.resolve().then(() => service.checkInvitationOperation(operationId, { transport: press.transport })).catch(() => undefined)
          : undefined;
        if (!press.belongs()) return;
        try { if (checked?.receipt) retainInvitationReceipt(holder, operationId, checked.receipt); }
        catch { checked = undefined; }
        if (checked?.receipt.save === "saved") return settledCreate(operationId, checked, name);
        setProblem("We could not confirm whether the invitation was saved or sent. Press it again to repeat this same invitation; no second one is sent.");
        return;
      }
      if ((error.body as { reason?: string } | undefined)?.reason !== "operation-mismatch") {
        releaseInvitationOperation(holder, operationId);
        if (frozen.current?.operationId === operationId) frozen.current = undefined;
        setUnresolved(undefined);
      }
      const text = describeWriteFailure(error, "The invitation was not saved");
      const held = error.body as { reason?: string; recovery?: { reference?: unknown } } | undefined;
      setHeldHelp(held?.reason === "invitation-claim-held" && typeof held.recovery?.reference === "string"
        ? { reference: held.recovery.reference, opening: operationId, problem: text }
        : undefined);
      setProblem(text);
    } finally {
      inFlight.current = false;
      if (press.belongs()) setSaving(false);
    }
  };

  // A create whose result is known: the press is done, and the form gives way to what was saved.
  const settledCreate = (operationId: string, outcome: InvitationResult, name: string) => {
    releaseInvitationOperation(invitationOperationHolder("create"), operationId);
    frozen.current = undefined;
    setUnresolved(undefined);
    if (outcome.invitation) replace(outcome.invitation);
    else void load();
    onInvitationsChange?.();
    setDraft(EMPTY);
    setRoleCode("");
    setShowForm(false);
    setNotice(outcome.existing
      ? `An invitation to ${outcome.invitation?.email ?? draft.email.trim()} is already open, so nothing new was sent.`
      : invitationOutcomeNotice(outcome, name).text);
  };

  // Reads what the unresolved create did, through its own transport. It sends, saves and rotates nothing.
  const checkUnresolved = async () => {
    const operationId = unresolved;
    if (!operationId || inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setProblem(null);
    const press = inviteScope.start();
    try {
      const outcome = await press.step(() => service.checkInvitationOperation(operationId, { transport: press.transport }));
      retainInvitationReceipt(invitationOperationHolder("create"), operationId, outcome.receipt);
      if (outcome.receipt.save === "saved") settledCreate(operationId, outcome, outcome.invitation ? `${outcome.invitation.firstname} ${outcome.invitation.lastname}`.trim() : "");
      else setProblem("Still not confirmed. The invitation may yet have been saved, so check again in a moment.");
    } catch (error) {
      if (isSaveRetired(error) || !press.belongs()) return;
      setProblem("The invitation could not be checked just now. Try Check again in a moment.");
    } finally {
      inFlight.current = false;
      if (press.belongs()) setChecking(false);
    }
  };

  // A deliberate choice to stop waiting on the unresolved create. The server keeps whatever it did; a new invitation
  // to the same address finds and reuses it rather than making a second.
  const startOver = () => {
    if (unresolved) releaseInvitationOperation(invitationOperationHolder("create"), unresolved);
    frozen.current = undefined;
    setUnresolved(undefined);
    setProblem(null);
  };

  // Whether this row has a resend whose answer is not known, as the tab holds it (an unreadable record counts).
  const resendHeld = (invitationId: string): boolean => {
    void resendsHeld;
    const held = heldResends(invitationId);
    return held === "unreadable" || held.length > 0;
  };

  // Reads what this row's earlier, unconfirmed resends did, through the check's own transport. It sends and rotates
  // nothing, and lets go of each resend only once its result is known.
  const checkEarlier = async (invitation: ClinicianInvitation) => {
    const earlier = heldResends(invitation.id);
    if (earlier === "unreadable" || inFlight.current) return;
    inFlight.current = true;
    setProblem(null);
    setNotice(null);
    setBusyId(invitation.id);
    const press = inviteScope.start();
    const name = `${invitation.firstname} ${invitation.lastname}`.trim() || invitation.email;
    try {
      for (const operationId of earlier) {
        const checked = await press.step(() => service.checkInvitationOperation(operationId, { transport: press.transport })).catch((error) => {
          if (isSaveRetired(error)) throw error;
          return undefined;
        });
        if (checked?.receipt.save === "saved" && checked.receipt.send.state !== "unconfirmed") {
          releaseInvitationOperation(resendHolder(invitation.id, operationId), operationId);
          if (checked.invitation) replace(checked.invitation);
          setNotice(invitationOutcomeNotice(checked, name).text);
        }
      }
      const left = heldResends(invitation.id);
      if (left === "unreadable" || left.length > 0) setProblem(RESEND_UNCONFIRMED);
    } catch (error) {
      if (isSaveRetired(error) || !press.belongs()) return;
      setProblem(RESEND_UNCONFIRMED);
    } finally {
      inFlight.current = false;
      setResendsHeld((n) => n + 1);
      if (press.belongs()) setBusyId(null);
    }
  };

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    void save(true);
  };

  const act = async (invitation: ClinicianInvitation, kind: "resend" | "revoke") => {
    if (inFlight.current) return;
    inFlight.current = true;
    setProblem(null);
    setNotice(null);
    const name = `${invitation.firstname} ${invitation.lastname}`.trim() || invitation.email;
    const operationId = newInvitationOperationId();
    const holder = resendHolder(invitation.id, operationId);
    if (kind === "resend" && (heldResends(invitation.id) === "unreadable" || !holdInvitationOperation(holder, { operationId, opening: openingId }))) {
      inFlight.current = false;
      return setProblem(TRACKING_REFUSED);
    }
    setBusyId(invitation.id);
    const press = inviteScope.start();
    const shown = (outcome: InvitationOutcome) => {
      if (outcome.invitation) replace(outcome.invitation);
      setNotice(invitationOutcomeNotice(outcome, name).text);
    };
    try {
      if (kind === "revoke") {
        const withdrawn = await service.revokeInvitation(invitation.id, { transport: press.transport });
        press.admit();
        replace(withdrawn);
        return;
      }
      const outcome = await service.resendInvitation(invitation.id, { operationId, transport: press.transport });
      press.admit();
      if (outcome.receipt.send.state !== "unconfirmed") releaseInvitationOperation(holder, operationId);
      shown(outcome);
    } catch (error) {
      if (isSaveRetired(error) || !press.belongs()) return;
      if (kind === "resend" && invitationOutcomeUnknown(error)) {
        const checked = service.checkInvitationOperation
          ? await Promise.resolve().then(() => service.checkInvitationOperation(operationId, { transport: press.transport })).catch(() => undefined)
          : undefined;
        if (!press.belongs()) return;
        if (checked?.receipt.save === "saved" && checked.receipt.send.state !== "unconfirmed") {
          releaseInvitationOperation(holder, operationId);
          return shown(checked);
        }
        const read = await readBackResend(invitation, () => service.listInvitations({ transport: press.transport }));
        if (!press.belongs()) return;
        if (read.kind === "changed") replace(read.invitation);
        return setProblem(read.kind === "changed" ? RESEND_CHANGED : RESEND_UNCONFIRMED);
      }
      if (kind === "resend") releaseInvitationOperation(holder, operationId);
      setProblem(describeWriteFailure(error, kind === "resend" ? "The invitation was not sent again" : "The invitation was not revoked"));
    } finally {
      inFlight.current = false;
      setResendsHeld((n) => n + 1);
      if (press.belongs()) setBusyId(null);
    }
  };

  const makeMyself = async (event: React.FormEvent) => {
    event.preventDefault();
    setProblem(null);
    const practitionerRole = clinicalRoleTemplate(selfRoleCode);
    if (!practitionerRole) {
      setProblem("Choose your clinical role.");
      return;
    }
    supersede();
    setSaving(true);
    try {
      const result = await service.addMyPractitionerRole(selfNpi.trim() || undefined, practitionerRole);
      setSelfNpi("");
      setSelfRoleCode("");
      const target = { practitionerId: result.practitionerId, practitionerRoleId: result.practitionerRoleId };
      const role = await readPractitionerRole(result.practitionerRoleId).catch(() => undefined);
      const seated = role ? isClinicianEnabled(role) : undefined;
      if (role) notifyPractitionerRolesChanged(role);
      if (seated) setSetupFor({ ...target, name: "You" });
      else setSelfRole({ ...target, seatKnown: seated === false });
    } catch (error) {
      setProblem(describeWriteFailure(error, "Your practitioner role was not added"));
    } finally {
      setSaving(false);
    }
  };

  // After a reload the role made here is known only from the account, and adding it again is refused, so it is
  // picked up instead. Only a role with nothing but clinical codes is the self-made one, not an owner's Admin role.
  // Only roles held now count: an ended or future clinical role neither names the action nor is picked up.
  const heldHere = heldPractitionerRoles(ownRoles)
    .filter((role) => role.organization?.reference === `Organization/${currentOrganization?.id}`);
  const ownClinicalRole = heldHere.find((role) => role.id
    && Boolean(role.code?.length)
    && role.code!.every((code) => code.coding?.length && code.coding.every((coding) => coding.code && CLINICAL_ORGANIZATION_ROLE_CODES.has(coding.code))));
  // Someone who already holds a clinical role here is offered their own setup, not to become a clinician.
  const ownIsClinician = heldHere.some((role) => (role.code ?? []).some((code) => (code.coding ?? []).some((coding) => coding.code && CLINICAL_ORGANIZATION_ROLE_CODES.has(coding.code))));
  const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
  const rosterKey = organizationId ? JSON.stringify([viewer, organizationId]) : undefined;
  const [emptyRosterKey, setEmptyRosterKey] = useState<string>();
  // The reader can change when it refreshes the directory. One open panel asks once per practice and viewer.
  const rosterReader = useRef(readCurrentPractitioners);
  rosterReader.current = readCurrentPractitioners;
  const canReadRoster = readCurrentPractitioners !== undefined;

  useEffect(() => {
    setEmptyRosterKey(undefined);
    const readRoster = rosterReader.current;
    if (!rosterKey || ownIsClinician || !readRoster) return;
    let current = true;
    const stop = onPractitionerRolesChanged((role) => {
      if (!role || role.organization?.reference === `Organization/${organizationId}`) {
        current = false;
        setEmptyRosterKey(undefined);
      }
    });
    void readRoster().then(({ list, complete }) => {
      if (current && viewerEpoch() === viewer && complete && !rosterHasClinician(list)) setEmptyRosterKey(rosterKey);
    }).catch(() => {
      // The general label is already shown while the roster is unavailable.
    });
    return () => { current = false; stop(); };
  }, [canReadRoster, organizationId, ownIsClinician, rosterKey, viewer]);

  const newClinicianLabel = canReadRoster && rosterKey && emptyRosterKey === rosterKey
    ? "Make myself the first clinician" : "Make myself a clinician";
  const selfLabel = ownIsClinician ? "Set up my own appointments" : newClinicianLabel;
  const chooseSelf = async () => {
    const turn = supersede();
    setProblem(null);
    setMode("self");
    const own = ownClinicalRole;
    const practitionerId = own?.practitioner?.reference?.split("/")[1];
    if (!own?.id || !practitionerId) return;
    setSaving(true);
    try {
      const role = await readPractitionerRole(own.id).catch(() => undefined);
      if (turn !== opening.current) return;
      const target = { practitionerId, practitionerRoleId: own.id };
      if (role && isClinicianEnabled(role)) setSetupFor({ ...target, name: "You" });
      else setSelfRole({ ...target, seatKnown: role !== undefined });
    } finally {
      setSaving(false);
    }
  };

  // After a reload the step opened on the invite form although the owner's role and seat were kept. Once, as soon
  // as the account's own clinician role is known, it opens where they left off instead. Only while nothing has been
  // started here: a role added in this visit reaches the account mid-flow, and must not move the screen.
  const resumed = useRef(false);
  const untouched = mode === "invite" && !showForm && !selfRole && !seatFor && !setupFor && !saved;
  useEffect(() => {
    if (!resumeOwnRole || resumeRoleId || resumed.current || !ownClinicalRole || !untouched) return;
    resumed.current = true;
    void chooseSelf();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeOwnRole, ownClinicalRole]);
  useEffect(() => {
    if (!resumeRoleId || resumed.current || !untouched || !Array.isArray(read)) return;
    const invitation = read.find((i) => i.practitionerRoleId === resumeRoleId && i.practitionerId);
    if (!invitation) return;
    resumed.current = true;
    void checkSeatAndContinue({ practitionerId: invitation.practitionerId as string, practitionerRoleId: resumeRoleId, name: `${invitation.firstname} ${invitation.lastname} · ${invitation.email}`, eligibility: INVITEE_ELIGIBLE });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeRoleId, read]);

  const field = (key: "firstname" | "lastname" | "email" | "npi" | "personalMobile", label: string, props: React.ComponentProps<typeof Input> = {}, hint?: string) => (
    <div className="first-clinician__field">
      <Label htmlFor={`first-clinician-${key}`}>{label}</Label>
      {/* ak-field gives every type, tel included, the shared field shell. */}
      <Input
        className="ak-field"
        id={`first-clinician-${key}`}
        value={draft[key] ?? ""}
        onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
        disabled={saving}
        {...props}
      />
      {hint && <p className="first-clinician__hint">{hint}</p>}
    </div>
  );

  const roleField = (id: string, value: string, onChange: (code: string) => void, placeholder: string, hint: string) => (
    <div className="first-clinician__field">
      <Label htmlFor={id}>Clinical role</Label>
      <select className="ak-field" id={id} required value={value} onChange={(event) => onChange(event.target.value)} disabled={saving}>
        <option value="">{placeholder}</option>
        {CLINICAL_PICKER_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.items.map((item) => <option key={item.code} value={item.code}>{item.display}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="first-clinician__hint">{hint}</p>
    </div>
  );

  // A receptionist invited from Staff is not who this step waits on (R1 #6/#48).
  const formOpen = mode === "invite" && Array.isArray(read) && (showForm || invitations.length === 0);
  // A pending invitation leaves the seat open, so the owner can still take it; a seated clinician fills it.
  useEffect(() => { onModeChange?.(mode, selfLabel); }, [mode, selfLabel, onModeChange]);
  const seatedFor = ({ practitionerRoleId, practitionerId }: ClinicianInvitation) => {
    if (!practitionerRoleId) return undefined;
    const key = seatKey(practitionerRoleId, practitionerId);
    const answer = seats[key];
    return seatReads.get(key) === answer ? answer?.seated : undefined;
  };
  const offerSelf = ownIsClinician || !invitations.some((invite) => seatedFor(invite) === true);
  const composing = formOpen || (mode === "self" && !selfRole);

  if (setupFor) {
    return (
      <div className="first-clinician">
        <FirstClinicianAppointments
          {...setupFor}
          showHeading={!onSetupChange}
          onDirtyChange={setSetupDirty}
          onBack={() => { setSetupFor(null); setSelfRole(null); setMode("invite"); }}
          onDone={(warning) => {
            notifyPractitionerRolesChanged();
            setSaved({ target: setupFor, warning });
            setSetupFor(null);
          }}
        />
      </div>
    );
  }

  if (saved) {
    return (
      <div className="first-clinician">
        <div className="first-clinician__seat-note" role="status">
          <b>Appointment setup is saved.</b>
          <span>The step completes once this clinician can take appointments.{saved.warning ? " " + saved.warning : ""}</span>
          <button type="button" className="btn btn-blue-ghost" onClick={() => { setSetupFor(saved.target); setSaved(null); }}>
            Change appointment setup
          </button>
        </div>
        {showReadiness && (
          <div className="first-clinician__readiness">
            <h3 className="first-clinician__heading">Clinician appointment readiness</h3>
            <ClinicianReadinessPage />
          </div>
        )}
      </div>
    );
  }

  if (seatFor) {
    return (
      <div className="first-clinician">
        <FirstClinicianSeat
          {...seatFor}
          showHeading={!onSeatChange}
          onBack={() => setSeatFor(null)}
          onAssigned={() => {
            setSeatFor(null);
            setSelfRole(null);
            setSetupFor({ practitionerId: seatFor.practitionerId, practitionerRoleId: seatFor.practitionerRoleId, name: seatFor.name });
            void load();
            notifyPractitionerRolesChanged();
          }}
        />
      </div>
    );
  }

  return (
    <div className="first-clinician">
      {problem && (
        <DismissibleAlert status="error" onDismiss={() => setProblem(null)}>
          {problem}
          {heldHelp?.problem === problem && <HeldInvitationHelp reference={heldHelp.reference} opening={heldHelp.opening} />}
        </DismissibleAlert>
      )}
      {notice && <DismissibleAlert status="info" onDismiss={() => setNotice(null)}>{notice}</DismissibleAlert>}
      {unresolved && !frozen.current && (
        <DismissibleAlert status="warning">
          {heldInvitationNotice()}
          <button type="button" className="btn btn-blue" disabled={checking} onClick={() => void checkUnresolved()}>Check the invitation</button>
          <button type="button" className="btn btn-blue-ghost" disabled={checking} onClick={startOver}>Start a new invitation instead</button>
        </DismissibleAlert>
      )}

      {read === "checking" && <p className="first-clinician__muted" role="status">Checking invitation status…</p>}
      {read === "failed" && (
        <div className="first-clinician__failed">
          <p>We could not check your invitations, so nothing is shown rather than a list that may be wrong.</p>
          <button type="button" className="btn btn-blue-ghost" onClick={() => void load()}>Try again</button>
        </div>
      )}

      {!composing && invitations.length > 0 && (
        <div className="ahr-list-stack first-clinician__list">
          {invitations.map((invitation) => {
            const state = invitationStateOf(invitation, { seated: seatedFor(invitation) });
            const target = invitation.practitionerId && invitation.practitionerRoleId ? {
              practitionerId: invitation.practitionerId, practitionerRoleId: invitation.practitionerRoleId,
              name: `${invitation.firstname} ${invitation.lastname} · ${invitation.email}`, eligibility: INVITEE_ELIGIBLE,
            } : undefined;
            const busy = busyId === invitation.id || busyId === target?.practitionerRoleId;
            return (
              <div key={invitation.id} className="ahr-list-card">
                <div className="ahr-list-card-head">
                  <p className="ahr-list-card-title">{invitation.firstname} {invitation.lastname}</p>
                  <RowStatus tone={state.tone}>{state.words}</RowStatus>
                </div>
                <p className="first-clinician__detail">{state.detail}</p>
                {resendHeld(invitation.id) && (
                  <p className="first-clinician__detail">
                    An earlier link may not have gone. Sending another link starts a new email. The earlier one may still arrive, and only the newest link will work.
                  </p>
                )}
                {resendHeld(invitation.id) && heldResends(invitation.id) !== "unreadable" && (
                  <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void checkEarlier(invitation)}>
                    Check the earlier link
                  </button>
                )}
                <div className="first-clinician__actions">
                  {state.action === "send" && (
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void act(invitation, "resend")}>
                      Send invitation
                    </button>
                  )}
                  {state.action === "retry" && (
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void act(invitation, "resend")}>
                      Retry invitation
                    </button>
                  )}
                  {state.action === "resend" && (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void act(invitation, "resend")}>
                      {resendHeld(invitation.id) ? "Send another link" : "Resend invitation"}
                    </button>
                  )}
                  {state.action === "renew" && (
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void act(invitation, "resend")}>
                      Send a new link
                    </button>
                  )}
                  {state.action === "check-seat" && target && (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy}
                      onClick={() => void checkSeatAndContinue(target, "check")}>
                      Check seat status
                    </button>
                  )}
                  {state.action === "assign-seat" && !mayAssignSeat && <p className="first-clinician__detail">{SEAT_NEEDS_THE_GRANT}</p>}
                  {state.action === "assign-seat" && mayAssignSeat && target && (
                    <button
                      type="button"
                      className="btn btn-blue"
                      disabled={busy} onClick={() => void checkSeatAndContinue(target)}
                    >
                      Assign a seat to {invitation.firstname} {invitation.lastname}
                    </button>
                  )}
                  {state.action === "set-up" && target && (
                    <button
                      type="button"
                      className="btn btn-blue"
                      disabled={busy} onClick={() => void checkSeatAndContinue(target)}
                    >
                      Set up appointments
                    </button>
                  )}
                  {state.revocable && (
                    <button type="button" className="btn btn-red-ghost" disabled={busy} onClick={() => void act(invitation, "revoke")}>
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!composing && invitations.length > 0 && (
        <button type="button" className="btn btn-blue-ghost" onClick={() => void load()}>
          Check invitation status
        </button>
      )}

      {Array.isArray(read) && invitations.length > 0 && !showForm && mode === "invite" && (
        <>
          <button type="button" className="btn btn-blue-ghost" onClick={() => { supersede(); setShowForm(true); }}>Invite another clinician</button>
          {offerSelf && (
          <p className="first-clinician__switch">
            <button type="button" className="first-clinician__link" onClick={() => void chooseSelf()} disabled={saving}>
              {selfLabel}
            </button>
          </p>
          )}
        </>
      )}

      {formOpen && (
        <form id={inviteFormId} className="first-clinician__form" onSubmit={send}>
          <p className="first-clinician__muted">
            Send an invitation to their work email. They can accept using an existing Akashic account, even if
            they sign in with a different email.
          </p>
          <div className="first-clinician__row">
            {field("firstname", "First name", { required: true, autoComplete: "given-name" })}
            {field("lastname", "Last name", { required: true, autoComplete: "family-name" })}
          </div>
          {field("email", "Invitation email", { required: true, type: "email", autoComplete: "email" },
            "The work inbox where they should receive this invitation.")}
          {roleField("first-clinician-role", roleCode, setRoleCode, "Choose their clinical role",
            "Opens their clinical workspace when they sign in.")}
          {field("npi", "NPI, if held", { inputMode: "numeric", placeholder: "Enter their individual NPI" },
            "Helps identify duplicate practitioner records. A match does not automatically link them.")}
          {field("personalMobile", "Personal mobile (optional)", { type: "tel", placeholder: "Enter a personal mobile number" },
            "Helps us match this person to an existing account. Not shown to patients.")}
          <div className="first-clinician__seat-note">
            <b>An invitation does not assign a seat.</b>
            <span>After they accept the invitation, sign in, and have a practitioner role, you can assign a seat. {inviteSeatNote}</span>
          </div>
          {offerSelf && (
          <p className="first-clinician__switch">
            <button type="button" className="first-clinician__link" onClick={() => void chooseSelf()} disabled={saving}>
              {selfLabel}
            </button>
          </p>
          )}
          <OverlayActions className="first-clinician__form-actions">
            {offerDraft && (
              <button
                type="button"
                className="btn btn-blue-ghost"
                disabled={saving || !draft.email.trim() || !draft.firstname.trim() || !draft.lastname.trim()}
                onClick={() => void save(false)}
              >
                Save draft
              </button>
            )}
            <button type="submit" form={inviteFormId} className="btn btn-green" disabled={saving}>
              {saving ? "Saving…" : "Send invitation"}
            </button>
          </OverlayActions>
        </form>
      )}

      {mode === "self" && !selfRole && (
        <form id={selfFormId} className="first-clinician__form" onSubmit={makeMyself}>
          {signedInName && <p className="first-clinician__muted">{signedInName} &middot; signed in</p>}
          <div className="first-clinician__seat-note">
            <b>Your Admin role stays unchanged.</b>
            <span>Add a practitioner role to your existing account before assigning a clinician seat. No invitation is needed.</span>
          </div>
          <div className="first-clinician__field">
            <Label htmlFor="first-clinician-self-npi">Individual NPI, if held</Label>
            <Input
              className="ak-field"
              id="first-clinician-self-npi"
              inputMode="numeric"
              placeholder="Enter your individual NPI"
              value={selfNpi}
              onChange={(event) => setSelfNpi(event.target.value)}
              disabled={saving}
            />
            <p className="first-clinician__hint">We check whether this person already has an Akashic record. Any possible match must be resolved before continuing.</p>
          </div>
          {roleField("first-clinician-self-role", selfRoleCode, setSelfRoleCode, "Choose your clinical role",
            "Opens your clinical workspace beside your Admin one.")}
          <p className="first-clinician__muted">
            This action does not assign a seat. Once your practitioner role is confirmed, you can assign the
            included seat.
          </p>
          {/* Adding yourself is an option beside inviting, never the step itself; the way back stays open. */}
          <p className="first-clinician__switch">
            <button
              type="button"
              className="first-clinician__link"
              onClick={() => { supersede(); setSelfNpi(""); setSelfRoleCode(""); setMode("invite"); }}
              disabled={saving}
            >
              Invite someone instead
            </button>
          </p>
          <OverlayActions className="first-clinician__form-actions">
            <button type="submit" form={selfFormId} className="btn btn-green" disabled={saving}>
              {saving ? "Adding…" : "Add practitioner role"}
            </button>
          </OverlayActions>
        </form>
      )}

      {selfRole && (
        <div className="first-clinician__seat-note">
          <b>Your practitioner role is confirmed.</b>
          <span>{!mayAssignSeat ? SEAT_NEEDS_THE_GRANT : selfRole.seatKnown ? "No seat is assigned yet. You can assign the included seat now." : "We could not check whether you already hold a clinician seat."}</span>
          {mayAssignSeat && <button
            type="button"
            className="btn btn-blue"
            disabled={busyId !== null} onClick={() => void checkSeatAndContinue({ practitionerId: selfRole.practitionerId, practitionerRoleId: selfRole.practitionerRoleId, name: "You", eligibility: SELF_ELIGIBLE })}
          >
            {selfRole.seatKnown ? "Assign my clinician seat" : "Try again"}
          </button>}
        </div>
      )}

      {/* The approved invite and self frames show the form alone; readiness has its own door. */}
      {showReadiness && !formOpen && !(mode === "self" && !selfRole) && (
        <div className="first-clinician__readiness">
          <h3 className="first-clinician__heading">Clinician appointment readiness</h3>
          <ClinicianReadinessPage />
        </div>
      )}
    </div>
  );
};

export default FirstClinicianPanel;
