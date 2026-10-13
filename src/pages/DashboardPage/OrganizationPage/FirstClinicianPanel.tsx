import { useCallback, useEffect, useId, useState } from "react";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { RowStatus } from "../../../components/ui/row-meta";
import {
  useClinicianInvitationService,
  type ClinicianInvitation,
  type NewClinicianInvitation,
} from "../../../services/ClinicianInvitationService";
import { invitationStateOf, openClinicianInvitations } from "../../../utils/clinicianInvitationState";
import { describeFetchFailure, describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { usePractitionerRoleServiceContext } from "../../../services/PractitionerRoleService";
import { isClinicianEnabled } from "../../../utils/clinicianEnabled";
import { useDirtyReport } from "../../../hooks/useDirtyReport";
import { notifyPractitionerRolesChanged } from "../../../utils/practitionerRolesChanged";
import { HttpError } from "../../../services/HttpService";
import { CLINICAL_ROLE_GROUPS, clinicalRoleTemplate } from "../../../utils/clinicalRoleChoice";
import ClinicianReadinessPage from "./ClinicianReadinessPage";
import FirstClinicianSeat from "./FirstClinicianSeat";
import FirstClinicianAppointments from "./FirstClinicianAppointments";
import "./FirstClinicianPanel.css";

/**
 * Setup step 5: invite a clinician, or make yourself one. Nothing here assigns a seat until the person
 * holds a practitioner role and has signed in; then the included seat is assigned here. The step completes on readiness.
 */

type Read = "checking" | "failed" | ClinicianInvitation[];
type Mode = "invite" | "self";

const EMPTY: NewClinicianInvitation = { firstname: "", lastname: "", email: "", npi: "", personalMobile: "" };
const INVITEE_ELIGIBLE = "Invitation accepted, signed in, and practitioner role confirmed for this practice.";
const SELF_ELIGIBLE = "Your practitioner role is confirmed for this practice.";

export const FirstClinicianPanel = ({
  onDirtyChange,
  showReadiness = true,
  offerDraft = true,
  onSetupChange,
  onModeChange,
  onSeatChange,
  signedInName,
}: {
  onDirtyChange?: (dirty: boolean) => void;
  /** The setup step reports readiness beneath the invitations; the staff directory does not. */
  showReadiness?: boolean;
  offerDraft?: boolean;
  // Lets the host sheet retitle itself for appointment setup; the panel then drops its own heading.
  onSetupChange?: (inSetup: boolean) => void;
  // Lets the host sheet title each mode the way the approved frames do.
  onModeChange?: (mode: Mode) => void;
  onSeatChange?: (inSeat: boolean) => void;
  // The self mode names the account it adds a practitioner role to.
  signedInName?: string | null;
}) => {
  const service = useClinicianInvitationService();
  const inviteFormId = useId();
  const selfFormId = useId();
  const [read, setRead] = useState<Read>("checking");
  const [mode, setMode] = useState<Mode>("invite");
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<NewClinicianInvitation>(EMPTY);
  const [selfNpi, setSelfNpi] = useState("");
  const [roleCode, setRoleCode] = useState("");
  const [selfRoleCode, setSelfRoleCode] = useState("");
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [selfRole, setSelfRole] = useState<{ practitionerId: string; practitionerRoleId: string; seatKnown: boolean } | null>(null);
  const [seatFor, setSeatFor] = useState<Omit<React.ComponentProps<typeof FirstClinicianSeat>, "onAssigned" | "onBack"> | null>(null);
  const [setupFor, setSetupFor] = useState<{ practitionerId: string; practitionerRoleId: string; name: string } | null>(null);
  const [setupDirty, setSetupDirty] = useState(false);
  // A saved setup stays on screen; dropping back to the role form asked for a role already held.
  const [saved, setSaved] = useState<{ target: NonNullable<typeof setupFor>; warning?: string } | null>(null);

  const { readPractitionerRole } = usePractitionerRoleServiceContext();

  // A role that already holds a seat goes straight to appointment setup: offering the seat again would
  // price a second one for somebody already seated.
  const openSeatOrSetup = async (target: NonNullable<typeof seatFor>) => {
    setProblem(null);
    setBusyId(target.practitionerRoleId);
    try {
      const role = await readPractitionerRole(target.practitionerRoleId);
      if (isClinicianEnabled(role)) {
        setSelfRole(null);
        setSetupFor({ practitionerId: target.practitionerId, practitionerRoleId: target.practitionerRoleId, name: target.name });
      } else {
        setSeatFor(target);
      }
    } catch (error) {
      setProblem(describeFetchFailure(error, "This clinician's seat could not be checked"));
    } finally {
      setBusyId(null);
    }
  };

  const dirty = Object.values(draft).some((value) => Boolean(value?.trim())) || Boolean(selfNpi.trim()) || (setupFor !== null && setupDirty);
  useDirtyReport(dirty, onDirtyChange);
  useEffect(() => { onSetupChange?.(setupFor !== null || saved !== null); }, [setupFor, saved, onSetupChange]);
  useEffect(() => { onModeChange?.(mode); }, [mode, onModeChange]);
  useEffect(() => { onSeatChange?.(seatFor !== null); }, [seatFor, onSeatChange]);

  const load = useCallback(async () => {
    setRead("checking");
    try {
      setRead(await service.listInvitations());
    } catch {
      setRead("failed");
    }
  }, [service]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An accepted invitation says nothing about the seat; the invitee's role does, so read it per list.
  const [seats, setSeats] = useState<Record<string, boolean | undefined>>({});
  useEffect(() => {
    if (!Array.isArray(read)) return;
    let live = true;
    const roleIds = [...new Set(read.filter((i) => i.status === "accepted" && i.practitionerRoleId).map((i) => i.practitionerRoleId as string))];
    void Promise.all(roleIds.map(async (id) => [id, await readPractitionerRole(id).then(isClinicianEnabled, () => undefined)] as const))
      .then((pairs) => { if (live) setSeats(Object.fromEntries(pairs)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read]);

  const replace = (next: ClinicianInvitation) =>
    setRead((current) => (Array.isArray(current)
      ? [next, ...current.filter((invitation) => invitation.id !== next.id)]
      : [next]));

  const save = async (sendNow: boolean) => {
    setProblem(null);
    setNotice(null);
    const practitionerRole = clinicalRoleTemplate(roleCode);
    if (sendNow && !practitionerRole) {
      setProblem("Choose their clinical role.");
      return;
    }
    setSaving(true);
    try {
      const { invitation, existing } = await service.createInvitation({
        firstname: draft.firstname.trim(),
        lastname: draft.lastname.trim(),
        email: draft.email.trim(),
        ...(draft.npi?.trim() && { npi: draft.npi.trim() }),
        ...(draft.personalMobile?.trim() && { personalMobile: draft.personalMobile.trim() }),
        ...(practitionerRole && { practitionerRole }),
      }, { send: sendNow });
      replace(invitation);
      setDraft(EMPTY);
      setRoleCode("");
      setShowForm(false);
      if (existing) setNotice(`An invitation to ${invitation.email} is already open, so nothing new was sent.`);
    } catch (error) {
      // NO ANSWER IS NOT A NO. A timeout may have saved it, so check before offering a retry that
      // could look like a second invitation. The entries stay in the form either way.
      if (!(error instanceof HttpError)) {
        setRead("checking");
        try {
          const invitations = await service.listInvitations();
          setRead(invitations);
          const email = draft.email.trim().toLowerCase();
          if (invitations.some((invitation) => invitation.email === email && invitation.status !== "revoked")) {
            setDraft(EMPTY);
            setShowForm(false);
            setNotice("The invitation was saved.");
            return;
          }
        } catch {
          setRead("failed");
        }
      }
      setProblem(describeWriteFailure(error, "The invitation was not saved"));
    } finally {
      setSaving(false);
    }
  };

  const send = (event: React.FormEvent) => {
    event.preventDefault();
    void save(true);
  };

  const act = async (invitation: ClinicianInvitation, kind: "resend" | "revoke") => {
    setProblem(null);
    setBusyId(invitation.id);
    try {
      replace(kind === "resend" ? await service.resendInvitation(invitation.id) : await service.revokeInvitation(invitation.id));
    } catch (error) {
      setProblem(describeWriteFailure(error, kind === "resend" ? "The invitation was not sent again" : "The invitation was not revoked"));
    } finally {
      setBusyId(null);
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
        {CLINICAL_ROLE_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.items.map((item) => <option key={item.code} value={item.code}>{item.display}</option>)}
          </optgroup>
        ))}
      </select>
      <p className="first-clinician__hint">{hint}</p>
    </div>
  );

  // A receptionist invited from Staff is not who this step waits on (R1 #6/#48).
  const invitations = Array.isArray(read) ? openClinicianInvitations(read) : [];
  const formOpen = mode === "invite" && Array.isArray(read) && (showForm || invitations.length === 0);
  const composing = formOpen || (mode === "self" && !selfRole);

  if (setupFor) {
    return (
      <div className="first-clinician">
        <FirstClinicianAppointments
          {...setupFor}
          showHeading={!onSetupChange}
          onDirtyChange={setSetupDirty}
          onBack={() => setSetupFor(null)}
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
      {problem && <DismissibleAlert status="error" onDismiss={() => setProblem(null)}>{problem}</DismissibleAlert>}
      {notice && <DismissibleAlert status="info" onDismiss={() => setNotice(null)}>{notice}</DismissibleAlert>}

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
            const state = invitationStateOf(invitation, { seated: invitation.practitionerRoleId ? seats[invitation.practitionerRoleId] : undefined });
            const busy = busyId === invitation.id;
            return (
              <div key={invitation.id} className="ahr-list-card">
                <div className="ahr-list-card-head">
                  <p className="ahr-list-card-title">{invitation.firstname} {invitation.lastname}</p>
                  <RowStatus tone={state.tone}>{state.words}</RowStatus>
                </div>
                <p className="first-clinician__detail">{state.detail}</p>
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
                      Resend invitation
                    </button>
                  )}
                  {state.action === "renew" && (
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void act(invitation, "resend")}>
                      Send a new link
                    </button>
                  )}
                  {state.action === "assign-seat" && invitation.practitionerId && invitation.practitionerRoleId && (
                    <button
                      type="button"
                      className="btn btn-blue"
                      disabled={busy} onClick={() => void openSeatOrSetup({ practitionerId: invitation.practitionerId as string, practitionerRoleId: invitation.practitionerRoleId as string, name: `${invitation.firstname} ${invitation.lastname} · ${invitation.email}`, eligibility: INVITEE_ELIGIBLE })}
                    >
                      Assign a clinician seat
                    </button>
                  )}
                  {state.action === "set-up" && invitation.practitionerId && invitation.practitionerRoleId && (
                    <button
                      type="button"
                      className="btn btn-blue"
                      disabled={busy} onClick={() => void openSeatOrSetup({ practitionerId: invitation.practitionerId as string, practitionerRoleId: invitation.practitionerRoleId as string, name: `${invitation.firstname} ${invitation.lastname} · ${invitation.email}`, eligibility: INVITEE_ELIGIBLE })}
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

      {Array.isArray(read) && invitations.length > 0 && !showForm && mode === "invite" && (
        <button type="button" className="btn btn-blue-ghost" onClick={() => setShowForm(true)}>Invite another clinician</button>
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
            "An additional identity-matching clue, not a public practice contact.")}
          <div className="first-clinician__seat-note">
            <b>An invitation does not assign a seat.</b>
            <span>After they accept, sign in and hold a practitioner role, you can assign the included seat.</span>
          </div>
          <p className="first-clinician__switch">
            <button type="button" className="first-clinician__link" onClick={() => setMode("self")} disabled={saving}>
              Make myself the first clinician
            </button>
          </p>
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
              onClick={() => { setSelfNpi(""); setSelfRoleCode(""); setMode("invite"); }}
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
          <span>{selfRole.seatKnown ? "No seat is assigned yet. You can assign the included seat now." : "We could not check whether you already hold a clinician seat."}</span>
          <button
            type="button"
            className="btn btn-blue"
            disabled={busyId !== null} onClick={() => void openSeatOrSetup({ practitionerId: selfRole.practitionerId, practitionerRoleId: selfRole.practitionerRoleId, name: "You", eligibility: SELF_ELIGIBLE })}
          >
            {selfRole.seatKnown ? "Assign a clinician seat" : "Try again"}
          </button>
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
