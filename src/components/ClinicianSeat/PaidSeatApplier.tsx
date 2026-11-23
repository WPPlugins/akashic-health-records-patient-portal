import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { holdBillingLimitPrompt, useBillingContext, type PaidSeat } from "../../services/BillingContext.tsx";
import { usePractitionerRoleServiceContext } from "../../services/PractitionerRoleService";
import { useOptionalStaffPermissionServiceContext } from "../../services/StaffPermissionService";
import { HttpError } from "../../services/HttpService";
import { setClinicianEnabled } from "../../utils/clinicianEnabled";
import { notifyPractitionerRolesChanged } from "../../utils/practitionerRolesChanged";
import { useViewerScope } from "../../hooks/useViewerScope.ts";
import { useRereadOnReturn } from "../../hooks/useRereadOnReturn.ts";

const TRIES = 3;
const RETRY_MS = 15_000;

const refusalReason = (error: unknown): unknown =>
  error instanceof HttpError ? (error.body as { reason?: unknown } | undefined)?.reason : undefined;

type Request = { tries: number; busy: boolean; settled: boolean };

/**
 * Assigns the clinician seats a checkout has paid for, on whichever page an administrator opens next, so a closed tab
 * or a different screen never leaves a paid seat unassigned. The server applies each one once, and only to an
 * unchanged role. A failed try is repeated a few times and again when the administrator returns to the page.
 */
export const PaidSeatApplier = () => {
  const { paidSeats, refreshBilling } = useBillingContext();
  const { readPractitionerRole, updatePractitionerRole } = usePractitionerRoleServiceContext();
  const mayAssign = useOptionalStaffPermissionServiceContext()?.canManage("clinicians") === true;
  const scope = useViewerScope();
  const scopeNow = useRef(scope);
  scopeNow.current = scope;
  // Each paid request is known by its role and when it was paid, so a later purchase for the same role is its own.
  const requests = useRef(new Map<string, Request>());
  const [retryTick, setRetryTick] = useState(0);

  const apply = useCallback(async (seat: PaidSeat, startedFor: string): Promise<"done" | "retry"> => {
    let name = "A clinician";
    const release = holdBillingLimitPrompt("clinicianSeats");
    try {
      const role = await readPractitionerRole(seat.practitionerRoleId);
      if (scopeNow.current !== startedFor) return "done";
      name = role.practitioner?.display?.trim() || name;
      // The seat was asked for on an active role, so a saved role waiting on it is activated with it.
      const saved = await updatePractitionerRole(setClinicianEnabled({ ...role, active: true }, true), { applyPaidSeat: true });
      notifyPractitionerRolesChanged(saved);
      if (scopeNow.current === startedFor) toast.success(`${name} now has the clinician seat you paid for.`);
      return "done";
    } catch (error) {
      if (refusalReason(error) === "PAID_SEAT_ROLE_CHANGED") {
        if (scopeNow.current === startedFor) {
          toast.warning(`${name}'s staff role changed after payment, so the paid clinician seat was not assigned. `
            + "Assign it again from their staff record.");
        }
        return "done";
      }
      if (refusalReason(error) === "PAID_SEAT_GONE") return "done";
      console.error("Could not assign a paid clinician seat:", error);
      return "retry";
    } finally {
      release();
      void refreshBilling({ seatChanged: true });
    }
  }, [readPractitionerRole, updatePractitionerRole, refreshBilling]);

  useEffect(() => {
    if (!mayAssign || !paidSeats?.length) return;
    const startedFor = scope;
    for (const seat of paidSeats) {
      const key = `${startedFor}|${seat.practitionerRoleId}|${seat.paidAt}`;
      const request = requests.current.get(key) ?? { tries: 0, busy: false, settled: false };
      requests.current.set(key, request);
      if (request.busy || request.settled || request.tries >= TRIES) continue;
      request.busy = true;
      request.tries += 1;
      void apply(seat, startedFor).then((outcome) => {
        request.busy = false;
        if (outcome === "done") request.settled = true;
        else if (request.tries < TRIES) window.setTimeout(() => setRetryTick((n) => n + 1), RETRY_MS);
      });
    }
  }, [mayAssign, paidSeats, scope, retryTick, apply]);

  // Coming back to the page tries an unsettled request again, as a fresh visit would.
  useRereadOnReturn(useCallback(() => {
    requests.current.forEach((request) => { if (!request.settled && !request.busy) request.tries = 0; });
    void refreshBilling();
  }, [refreshBilling]));

  return null;
};

export default PaidSeatApplier;
