// (related-person financial disclosure) - the pure half of useCurrentBillingAccess, kept free of
// React/HTTP imports so it is testable without rendering or context (same split as
// relatedPersonAuthority.ts / careAccess.helpers.ts).
import type { MyProxy } from './useMyProxies.tsx';

export interface BillingAccess {
    /** May SEE the displayed patient's invoices and payments. */
    canView: boolean;
    /** May PAY on the displayed patient's behalf. Implies canView. */
    canPay: boolean;
}

export const NO_BILLING_ACCESS: BillingAccess = { canView: false, canPay: false };

/** A patient always has full access to their OWN money - changes nothing for the self case. */
export const SELF_BILLING_ACCESS: BillingAccess = { canView: true, canPay: true };

/** Self uses the signed-in patient. Shared billing uses the exact active link for the displayed patient. */
export const resolveBillingAccess = (
    displayedPatientId: string | undefined,
    loggedInPatientId: string | undefined,
    proxies: MyProxy[] | undefined,
    actingLinkId?: string,
): BillingAccess => {
    if (!displayedPatientId || !loggedInPatientId) return NO_BILLING_ACCESS;
    if (!actingLinkId) return displayedPatientId === loggedInPatientId ? SELF_BILLING_ACCESS : NO_BILLING_ACCESS;

    const proxy = proxies?.find((entry) => entry.subjectPatientId === displayedPatientId
        && entry.relatedPersonId === actingLinkId);
    if (!proxy) return NO_BILLING_ACCESS;

    const canView = proxy.allowBillingView === true;
    // pay view, mirrored from the server so a malformed row can never yield pay-without-view.
    return { canView, canPay: canView && proxy.allowBillingPay === true };
};
