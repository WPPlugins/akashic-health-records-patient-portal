import { useOptionalBillingContext } from "../../../services/BillingContext";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";

/** Whether Home may offer "Pay now": the bill hides Pay on the patients host and where the practice cannot take payment online. */
export const useBillsPayableHere = (): boolean => {
  const billing = useOptionalBillingContext();
  const entitlements = billing?.entitlementsUnavailable ? undefined : billing?.entitlements;
  return !isOrglessPatientsHost()
    && entitlements?.onlinePaymentReady !== false
    && entitlements?.directPatientPaymentsEnabled !== false;
};
