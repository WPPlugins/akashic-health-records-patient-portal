import { useOptionalBillingContext } from '../services/BillingContext';

export function useInsuranceBillingEntitlement(practiceId: string | null) {
    const billing = useOptionalBillingContext();
    return Boolean(practiceId && billing?.billingOwner?.practiceId === practiceId
        && !billing.billingOwner.actingAsId && !billing.entitlementsUnavailable
        && billing.entitlements?.insuranceBillingEnabled === true);
}
