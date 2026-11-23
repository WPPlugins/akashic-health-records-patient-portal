import type { FoundingState } from '../../lib/billingCheckout';

/** An unpaid checkout may be resumed; a paid or unreadable purchase must be checked before another charge. */
export const purchaseNeedsConfirmation = (check: { status: string; state: FoundingState | null }, recoveryPhase: string): boolean =>
    check.status === 'checking' || check.status === 'failed' || check.state === 'provider-complete'
        || recoveryPhase === 'confirming' || recoveryPhase === 'slow';
