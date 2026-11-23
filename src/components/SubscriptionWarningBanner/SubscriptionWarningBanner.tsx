import React, { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useBillingContext } from '../../services/BillingContext.tsx';
import { useAuthServiceContext } from '../../services';
import { resolveSubscriptionWarning } from './subscriptionWarningCopy';
import { useSponsoredBilling } from './useSponsoredBilling';
import InsuranceFundingWarning from './InsuranceFundingWarning';

/**
 * The failing-card banner, at the top of every staff view.
 *
 * Spencer, 2026-08-14: *"a warning message at the top of admin view... if the card has already failed
 * as well as 1 retry then a warning should appear at the [top] of all staff views so everyone is aware
 * the subscription is about to expire and the system will stop working."*
 *
 * SEPARATE FROM `BillingGate`, deliberately. That component REPLACES the app when a subscription has
 * already stopped; this one sits ABOVE a working app while it still works. Folding the two together is
 * how a warning becomes a lockout - the practice can still see patients, and must, right up to the day
 * it cannot.
 */
export const SubscriptionWarningBanner: React.FC = () => {
    const { dunning, billingMode } = useBillingContext();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const [dismissed, setDismissed] = useState(false);

    const isAdmin = userRole === USER_ROLES.ADMIN;
    const sponsorship = useSponsoredBilling(billingMode, isAdmin && Boolean(dunning) && dunning?.stage !== 'none');
    const warning = resolveSubscriptionWarning(dunning, isAdmin, sponsorship);

    if (!warning) return null;
    // Dismissal is honoured only where the copy allows it. At the all-staff stage the flag is false,
    // so this can never hide the banner about the system stopping.
    if (warning.dismissible && dismissed) return null;

    const isError = warning.severity === 'error';

    return (
        <div
            role="status"
            data-subscription-warning={warning.severity}
            className={`flex flex-wrap items-center gap-3 border-b px-4 py-2.5 text-sm ${
                isError
                    ? 'border-destructive/30 bg-destructive/10 text-destructive'
                    : 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200'
            }`}
        >
            <AlertTriangle size={16} className="shrink-0" />
            <span className="min-w-0 flex-1 font-medium">{warning.message}</span>

            {warning.actionHref && (
                <a href={warning.actionHref} className="font-semibold underline underline-offset-2">
                    {warning.actionLabel}
                </a>
            )}

            {warning.dismissible && (
                <button
                    type="button"
                    onClick={() => setDismissed(true)}
                    className="font-semibold underline underline-offset-2"
                    aria-label="Dismiss subscription warning"
                >
                    Dismiss
                </button>
            )}
        </div>
    );
};

export default function PracticeBillingWarnings() {
    return <><SubscriptionWarningBanner /><InsuranceFundingWarning /></>;
}
