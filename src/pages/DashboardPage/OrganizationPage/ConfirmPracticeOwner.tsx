import { useEffect, useState, type ReactNode } from "react";
import { CheckboxControl } from "../../../components/ui/checkbox-control";
import { RadioGroup, RadioGroupItem } from "../../../components/ui/radio-group";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useOrganizationOwnerService, type OwnerState } from "../../../services/OrganizationOwnerService.tsx";
import { useRefreshSessionOrganization } from "../../../hooks/useRefreshSessionOrganization";


interface ConfirmPracticeOwnerProps {
  organizationId: string;
  onConfirmed: () => void;
  /** Shown instead unless the practice was founded directly or the reader is the owner its agency named. */
  nominatePath: ReactNode;
  /** Whether anybody on staff besides the reader could be named; the server names only existing staff. */
  canNameSomeoneElse: boolean;
  /** Opens adding a staff member, for a practice whose owner is not on its staff yet. */
  onAddStaff: () => void;
  /** What the Staff page still needs before anyone can be added, so this card names it instead. */
  staffBlockers?: string[];
}

// A practice its founder set up directly, or the owner its agency named: they attest in their own words
// and become its Owner. A direct founder setting it up for someone else, and anybody at an agency or of
// unknown origin, nominates an owner instead.
const ConfirmPracticeOwner = ({
  organizationId, onConfirmed, nominatePath, canNameSomeoneElse, onAddStaff, staffBlockers = [],
}: ConfirmPracticeOwnerProps) => {
  const { fetchOwner, nominateOwner, acceptOwner, declineOwner } = useOrganizationOwnerService();
  const refreshOrganization = useRefreshSessionOrganization();
  const auth = useAuthServiceContext() as { currentUser?: { fhir?: { resourceType?: string; id?: string } } };
  const fhir = auth?.currentUser?.fhir;
  const practitionerId = fhir?.resourceType === "Practitioner" ? fhir.id : undefined;

  // undefined while reading, null when the read failed.
  const [state, setState] = useState<OwnerState | null | undefined>(undefined);
  const [agreed, setAgreed] = useState(false);
  // A direct founder may own the practice or be setting it up for its owner; nothing is assumed.
  const [who, setWho] = useState<"" | "self" | "other">("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [declined, setDeclined] = useState(false);

  useEffect(() => {
    let active = true;
    fetchOwner(organizationId)
      .then((next) => { if (active) setState(next); })
      .catch(() => { if (active) setState(null); });
    return () => { active = false; };
  }, [organizationId, fetchOwner]);

  const attestation = state?.attestation;

  const named = state?.foundingOrigin === "agency" && state.youAreTheNamedOwner === true;
  const nominee = state?.status === "nominated" && state.youAreTheNominee === true;
  if (state && state.foundingOrigin !== "direct" && !named && !nominee) return <>{nominatePath}</>;

  const answerNomination = async (accepting: boolean) => {
    if (accepting && (!attestation || !agreed)) return;
    setSaving(true);
    setError(null);
    try {
      if (!accepting) {
        setState({ ...(await declineOwner(organizationId)), attestation, foundingOrigin: state?.foundingOrigin });
        setDeclined(true);
        return;
      }
      const next = await acceptOwner(organizationId, { statementVersion: (attestation as { version: string }).version });
      if (next.needsOwner) {
        setError("Ownership was not recorded. Nothing else changed. Please try again.");
        return;
      }
      await refreshOrganization();
      onConfirmed();
    } catch {
      setError(accepting
        ? "Ownership was not recorded. Nothing else changed. Please try again."
        : "Your answer was not recorded. Nothing changed. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  if (nominee) {
    return (
      <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Your owner nomination">
        <div className="ak-card__title">You have been named as this practice&apos;s owner</div>
        <div className="practice-setup__next">
          {state?.nominatedByName ?? "An administrator"} named you as the owner of this practice. Accept to take it on,
          or decline if it should be someone else.
        </div>
        {attestation ? (
          <div className="practice-setup__attest">
            <CheckboxControl label={attestation.text} checked={agreed} onChange={setAgreed} disabled={saving} />
          </div>
        ) : (
          <p role="alert" className="text-sm text-destructive">
            The owner statement could not be loaded just now. Reload the page to try again.
          </p>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="practice-setup__actions">
          <button type="button" className="btn btn-red-ghost" onClick={() => void answerNomination(false)} disabled={saving}>
            Decline
          </button>
          <button
            type="button"
            className={`btn btn-blue${saving ? " btn-busy" : ""}`}
            onClick={() => void answerNomination(true)}
            disabled={!attestation || !agreed || saving}
          >
            Accept
          </button>
        </div>
      </section>
    );
  }

  const confirm = async () => {
    if (!attestation || !practitionerId || !agreed) return;
    setSaving(true);
    setError(null);
    try {
      const next = await nominateOwner(organizationId, practitionerId, { statementVersion: attestation.version });
      if (next.needsOwner) {
        setError("Ownership was not recorded. Nothing else changed. Please try again.");
        return;
      }
      await refreshOrganization();
      onConfirmed();
    } catch {
      setError("Ownership was not recorded. Nothing else changed. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const asking = !named;
  const attesting = named || who === "self";

  return (
    <>
    <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Confirm practice owner">
      <div className="ak-card__title">{asking ? "Who owns this practice?" : "Confirm you own this practice"}</div>
      {declined && <div className="practice-setup__next">You declined being named as owner.</div>}
      <div className="practice-setup__next">
        {asking
          ? "The owner is the administrator this practice's subscription and continuity belong to."
          : "The contractor that set up this practice named you as its owner. Confirm to accept ownership."}
      </div>
      {asking && (
        <RadioGroup
          value={who}
          onValueChange={(value) => { setWho(value as "self" | "other"); setAgreed(false); setError(null); }}
          className="practice-setup__choices flex flex-col gap-2"
          disabled={saving}
          aria-label="Who owns this practice?"
        >
          <div className="flex items-center gap-2">
            <RadioGroupItem value="self" id="practice-owner-self" />
            <label htmlFor="practice-owner-self" className="ak-label cursor-pointer">I own or run this practice</label>
          </div>
          <div className="flex items-center gap-2">
            <RadioGroupItem value="other" id="practice-owner-other" />
            <label htmlFor="practice-owner-other" className="ak-label cursor-pointer">I&apos;m setting it up for someone else</label>
          </div>
        </RadioGroup>
      )}
      {!attesting ? null : state === undefined ? (
        <div className="practice-setup__next">Checking this practice&apos;s owner</div>
      ) : !attestation ? (
        <p role="alert" className="text-sm text-destructive">
          The owner statement could not be loaded just now. Reload the page to try again.
        </p>
      ) : (
        // Set apart from the choices: flush under the second option it read as part of it.
        <div className="practice-setup__attest">
          <CheckboxControl label={attestation.text} checked={agreed} onChange={setAgreed} disabled={saving} />
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {attesting && attestation && (
      <div className="practice-setup__actions">
        <button
          type="button"
          className={`btn btn-blue${saving ? " btn-busy" : ""}`}
          onClick={() => void confirm()}
          disabled={!attestation || !practitionerId || !agreed || saving}
        >
          Confirm
        </button>
      </div>
      )}
    </section>
    {asking && who === "other" && (canNameSomeoneElse ? nominatePath : (
      <section className="ak-card ak-card--panel practice-setup" aria-label="Add the practice owner as staff">
        <div className="practice-setup__next">
          The owner has to be on this practice&apos;s staff before you can name them.
          {staffBlockers.length > 0
            ? ` Staff can be added once this practice has ${staffBlockers.join(", ")}. Add those to the practice details first; this question waits here.`
            : " Add them as a staff member first; this question waits here until they are added."}
        </div>
        {staffBlockers.length === 0 && (
          <div className="practice-setup__actions">
            <button type="button" className="btn btn-blue" onClick={onAddStaff}>Add a staff member</button>
          </div>
        )}
      </section>
    ))}
    </>
  );
};

export default ConfirmPracticeOwner;
