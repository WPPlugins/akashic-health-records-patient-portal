import { useEffect, useRef, useState } from "react";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { ClinicianSeatConfirmDialog } from "../../../components/ClinicianSeat/ClinicianSeatField";
import { usePractitionerRoleServiceContext } from "../../../services/PractitionerRoleService";
import { onBillingPaymentComplete, useBillingContext } from "../../../services/BillingContext.tsx";
import { isClinicianEnabled, setClinicianEnabled } from "../../../utils/clinicianEnabled";
import { notifyPractitionerRolesChanged } from "../../../utils/practitionerRolesChanged";
import { HttpError } from "../../../services/HttpService";
import { useOptionalStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import { describeClinicianSeatCharge, isSeatPriceChanged } from "../../../utils/clinicianSeatCharge";
import { describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { isBillingLimitRefusal } from "../../../utils/billingLimitRefusal";

const ELLIPSIS = String.fromCharCode(8230);
const DOT = String.fromCharCode(183);
const SEAT_SETTLE_MS = 130_000;
const SEAT_SETTLE_POLL_MS = 5_000;

/** Step 5 once a practitioner is eligible: the seat is assigned here, and a paid one is priced and confirmed first. */
export const SEAT_NEEDS_THE_GRANT = "Assigning a clinician seat needs Clinician seats for your role. A practice administrator sets that under Role Permissions.";

export const FirstClinicianSeat = ({ practitionerRoleId, name, eligibility, onAssigned, onBack, showHeading = true }: {
  practitionerId: string;
  practitionerRoleId: string;
  name: string;
  /** What made them eligible, e.g. an accepted invitation and a sign-in. */
  eligibility: string;
  onAssigned: () => void;
  onBack: () => void;
  showHeading?: boolean;
}) => {
  const { readPractitionerRole, updatePractitionerRole } = usePractitionerRoleServiceContext();
  const mayAssign = useOptionalStaffPermissionServiceContext()?.canManage("clinicians") === true;
  const { addOnPricing, clinicianCount, clinicianCountSettling, entitlementsUnavailable, billingChecked, isLoading, billingStatus, refreshBilling } = useBillingContext();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Set once the server refuses the included seat, so a lagging refresh cannot show it as free again.
  const [includedTaken, setIncludedTaken] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // A paid seat is assigned by the server-kept request once its checkout is paid; this step shows when it lands.
  const awaitingPayment = useRef(false);
  const [settling, setSettling] = useState<{ since: number; check: number } | null>(null);
  const [paidUnassigned, setPaidUnassigned] = useState(false);
  const seatCharge = describeClinicianSeatCharge({
    enabledClinicians: clinicianCount,
    seatPriceCents: addOnPricing?.unitPriceCents?.clinicianSeats,
    hasSubscription: billingStatus === null ? undefined : billingStatus !== "free_basic",
  });
  const seatState: "checking" | "unknown" | "settling" | "included" | "paid" =
    !billingChecked || isLoading ? "checking"
    : billingStatus === null || clinicianCount === undefined || entitlementsUnavailable ? "unknown"
    : clinicianCountSettling || (includedTaken && seatCharge.chargeCents === 0) ? "settling"
    : seatCharge.chargeCents === 0 ? "included" : "paid";

  const assign = async (included: boolean) => {
    setProblem(null);
    setSaving(true);
    try {
      const role = await readPractitionerRole(practitionerRoleId);
      const saved = isClinicianEnabled(role) ? role
        : await updatePractitionerRole(setClinicianEnabled(role, true), included ? { expectIncludedSeat: true } : {});
      // Your own seat opens Seeing patients in this session once a renewed token carries it.
      notifyPractitionerRolesChanged(saved);
      void refreshBilling(isClinicianEnabled(role) ? undefined : { seatChanged: true });
      onAssigned();
    } catch (error) {
      if (isBillingLimitRefusal(error)) {
        // The app-wide billing modal offers checkout.
        awaitingPayment.current = true;
      } else if (isSeatPriceChanged(error)) {
        setIncludedTaken(true);
        await Promise.resolve(refreshBilling()).catch(() => undefined);
        setProblem("Your included clinician seat is already in use, so this seat is paid. Review the price below before you confirm.");
      } else if (!(error instanceof HttpError) && await readPractitionerRole(practitionerRoleId).then((read) => {
        if (isClinicianEnabled(read)) notifyPractitionerRolesChanged(read);
        return isClinicianEnabled(read);
      }, () => false)) {
        // No answer, but the seat is on the role: it is assigned, not retried or re-priced.
        void refreshBilling({ seatChanged: true });
        onAssigned();
      } else {
        setProblem(describeWriteFailure(error, "The clinician seat was not assigned"));
      }
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => onBillingPaymentComplete((upgradeTarget) => {
    if (upgradeTarget !== "clinicianSeats" || !awaitingPayment.current) return;
    awaitingPayment.current = false;
    setPaidUnassigned(false);
    setSettling({ since: Date.now(), check: 0 });
  }), []);

  useEffect(() => {
    if (!settling) return;
    let live = true;
    const landed = (role: Awaited<ReturnType<typeof readPractitionerRole>>) => {
      if (!live || !isClinicianEnabled(role)) return false;
      setSettling(null);
      notifyPractitionerRolesChanged(role);
      onAssigned();
      return true;
    };
    if (Date.now() - settling.since >= SEAT_SETTLE_MS) {
      setSettling(null);
      setPaidUnassigned(true);
      return;
    }
    const timer = window.setTimeout(() => {
      void Promise.resolve(refreshBilling({ seatChanged: true })).catch(() => undefined)
        .then(() => readPractitionerRole(practitionerRoleId).then(landed, () => false))
        .then((done) => { if (live && !done) setSettling((current) => current && { since: current.since, check: current.check + 1 }); });
    }, settling.check === 0 ? 0 : SEAT_SETTLE_POLL_MS);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settling]);

  if (!mayAssign) {
    return (
      <div className="first-clinician__form">
        {showHeading && <h3 className="first-clinician__heading">Assign a clinician seat</h3>}
        <p className="first-clinician__detail">{name}</p>
        <p className="first-clinician__detail">{SEAT_NEEDS_THE_GRANT}</p>
        <OverlayActions className="first-clinician__form-actions">
          <button type="button" className="btn btn-blue-ghost" onClick={onBack}>Back</button>
        </OverlayActions>
      </div>
    );
  }

  return (
    <div className="first-clinician__form">
      {showHeading && <h3 className="first-clinician__heading">Assign a clinician seat</h3>}
      <p className="first-clinician__detail">{name}</p>
      {problem && <DismissibleAlert status="error" onDismiss={() => setProblem(null)}>{problem}</DismissibleAlert>}
      {settling && <p className="first-clinician__detail" role="status">{`Payment received. Assigning the seat${ELLIPSIS}`}</p>}
      {paidUnassigned && !settling && (
        <DismissibleAlert status="warning">
          Your payment went through, but the seat is not assigned yet.{" "}
          <button type="button" className="btn btn-blue-ghost" disabled={saving}
            onClick={() => { setPaidUnassigned(false); setSettling({ since: Date.now(), check: 0 }); }}>
            Check again
          </button>
        </DismissibleAlert>
      )}
      <div className="first-clinician__seat-note">
        <b>Ready for seat assignment</b>
        <span>{eligibility}</span>
      </div>
      {seatState === "checking" && <p className="first-clinician__muted" role="status">{`Checking your clinician seats${ELLIPSIS}`}</p>}
      {seatState === "included" && (
        <>
          <p className="first-clinician__detail">No clinician seat is assigned yet. Your included seat is available.</p>
          <div className="first-clinician__seat-option">{`Included clinician seat ${DOT} $0`}</div>
        </>
      )}
      {seatState === "paid" && (
        <p className="first-clinician__detail">
          {`Your included seat is in use, so this seat is paid. ${seatCharge.headline}`}
        </p>
      )}
      {seatState === "unknown" && (
        <p className="first-clinician__detail">We could not read your clinician seats, so we cannot say whether this seat is included.</p>
      )}
      {seatState === "settling" && (
        <p className="first-clinician__detail">Your clinician seat count is still updating after a recent change, so we cannot say yet whether this seat is included.</p>
      )}
      <p className="first-clinician__hint">Assigning a seat does not finish appointment setup. Services and availability are next.</p>
      <OverlayActions className="first-clinician__form-actions">
        <button type="button" className="btn btn-blue-ghost" onClick={onBack} disabled={saving || !!settling}>Back</button>
        {seatState === "included" && (
          <button type="button" className="btn btn-green" disabled={saving} onClick={() => void assign(true)}>
            {saving ? `Assigning${ELLIPSIS}` : "Assign included seat"}
          </button>
        )}
        {seatState === "paid" && !settling && !paidUnassigned && (
          <button type="button" className="btn btn-green" disabled={saving} onClick={() => setConfirming(true)}>
            {saving ? `Assigning${ELLIPSIS}` : "Assign paid seat"}
          </button>
        )}
        {(seatState === "unknown" || seatState === "settling") && (
          <button type="button" className="btn btn-blue" onClick={() => void refreshBilling()}>Try again</button>
        )}
      </OverlayActions>
      <ClinicianSeatConfirmDialog open={confirming && seatState === "paid"} onOpenChange={setConfirming} seatCharge={seatCharge}
        onConfirm={() => { setConfirming(false); void assign(false); }} />
    </div>
  );
};

export default FirstClinicianSeat;
