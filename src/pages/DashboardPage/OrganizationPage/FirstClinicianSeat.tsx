import { useState } from "react";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { ClinicianSeatConfirmDialog } from "../../../components/ClinicianSeat/ClinicianSeatField";
import { usePractitionerRoleServiceContext } from "../../../services/PractitionerRoleService";
import { useBillingContext } from "../../../services/BillingContext.tsx";
import { isClinicianEnabled, setClinicianEnabled } from "../../../utils/clinicianEnabled";
import { notifyPractitionerRolesChanged } from "../../../utils/practitionerRolesChanged";
import { HttpError } from "../../../services/HttpService";
import { useOptionalStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import { describeClinicianSeatCharge, isSeatPriceChanged } from "../../../utils/clinicianSeatCharge";
import { describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { isBillingLimitRefusal } from "../../../utils/billingLimitRefusal";

const ELLIPSIS = String.fromCharCode(8230);
const DOT = String.fromCharCode(183);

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
      const saved = await updatePractitionerRole(setClinicianEnabled(role, true), included ? { expectIncludedSeat: true } : {});
      // Your own seat opens Seeing patients in this session once a renewed token carries it.
      notifyPractitionerRolesChanged(saved);
      void refreshBilling({ seatChanged: true });
      onAssigned();
    } catch (error) {
      if (isBillingLimitRefusal(error)) {
        // The app-wide billing modal reports this refusal and offers checkout.
      } else if (isSeatPriceChanged(error)) {
        setIncludedTaken(true);
        await Promise.resolve(refreshBilling({ seatChanged: true })).catch(() => undefined);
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

  if (!mayAssign) {
    return (
      <div className="first-clinician__form">
        {showHeading && <h3 className="first-clinician__heading">Assign the first clinician seat</h3>}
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
      {showHeading && <h3 className="first-clinician__heading">Assign the first clinician seat</h3>}
      <p className="first-clinician__detail">{name}</p>
      {problem && <DismissibleAlert status="error" onDismiss={() => setProblem(null)}>{problem}</DismissibleAlert>}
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
        <button type="button" className="btn btn-blue-ghost" onClick={onBack} disabled={saving}>Back</button>
        {seatState === "included" && (
          <button type="button" className="btn btn-green" disabled={saving} onClick={() => void assign(true)}>
            {saving ? `Assigning${ELLIPSIS}` : "Assign included seat"}
          </button>
        )}
        {seatState === "paid" && (
          <button type="button" className="btn btn-green" disabled={saving} onClick={() => setConfirming(true)}>
            {saving ? `Assigning${ELLIPSIS}` : "Assign paid seat"}
          </button>
        )}
        {seatState === "unknown" && (
          <button type="button" className="btn btn-blue" onClick={() => void refreshBilling()}>Try again</button>
        )}
        {seatState === "settling" && (
          <button type="button" className="btn btn-blue" onClick={() => void refreshBilling({ seatChanged: true })}>Try again</button>
        )}
      </OverlayActions>
      <ClinicianSeatConfirmDialog open={confirming && seatState === "paid"} onOpenChange={setConfirming} seatCharge={seatCharge}
        onConfirm={() => { setConfirming(false); void assign(false); }} />
    </div>
  );
};

export default FirstClinicianSeat;
