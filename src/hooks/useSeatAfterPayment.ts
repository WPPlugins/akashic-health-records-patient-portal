import { useEffect, useRef, useState } from 'react';
import { onBillingPaymentComplete, useBillingContext } from '../services/BillingContext.tsx';
import { usePractitionerRoleServiceContext } from '../services/PractitionerRoleService.tsx';
import { isClinicianEnabled } from '../utils/clinicianEnabled.ts';
import { useViewerScope } from './useViewerScope.ts';

export const PAYMENT_CONFIRMING = 'Waiting for payment to confirm.';
export const NEW_ROLE_SEATED = 'The new role has an enabled clinician seat.';
export const PAYMENT_STILL_CONFIRMING = 'Your payment has not confirmed yet. The seat will be turned on once it does.';
const SETTLE_MS = 130_000;
const POLL_MS = 5_000;

/**
 * A new role refused for checkout is not saved again here. Its seat is turned on by the paid-seat applier only
 * once the payment is confirmed, so this waits for the role itself to read as seated and says so.
 */
export const useSeatAfterPayment = (isHeld: () => boolean, release: () => void, say: (text: string) => void): void => {
    const { refreshBilling } = useBillingContext();
    const { readPractitionerRole } = usePractitionerRoleServiceContext();
    const scope = useViewerScope();
    const [waiting, setWaiting] = useState<{ roleId: string; scope: string; since: number; check: number } | null>(null);
    const latest = useRef({ isHeld, release, say, scope });
    latest.current = { isHeld, release, say, scope };

    useEffect(() => onBillingPaymentComplete((target, seatRoleId) => {
        if (target !== 'clinicianSeats' || !latest.current.isHeld()) return;
        latest.current.release();
        if (!seatRoleId) {
            latest.current.say(PAYMENT_STILL_CONFIRMING);
            return;
        }
        latest.current.say(PAYMENT_CONFIRMING);
        setWaiting({ roleId: seatRoleId, scope: latest.current.scope, since: Date.now(), check: 0 });
    }), []);

    useEffect(() => {
        if (!waiting) return;
        if (waiting.scope !== scope) { setWaiting(null); return; }
        if (Date.now() - waiting.since >= SETTLE_MS) {
            setWaiting(null);
            latest.current.say(PAYMENT_STILL_CONFIRMING);
            return;
        }
        let active = true;
        const timer = window.setTimeout(() => {
            void (async () => {
                await Promise.resolve(refreshBilling()).catch(() => undefined);
                const role = await readPractitionerRole(waiting.roleId).catch(() => undefined);
                if (!active) return;
                if (role && isClinicianEnabled(role) && role.active !== false) {
                    setWaiting(null);
                    latest.current.say(NEW_ROLE_SEATED);
                    return;
                }
                setWaiting((current) => current && { ...current, check: current.check + 1 });
            })();
        }, waiting.check === 0 ? 0 : POLL_MS);
        return () => { active = false; window.clearTimeout(timer); };
    }, [waiting, scope, refreshBilling, readPractitionerRole]);
};
