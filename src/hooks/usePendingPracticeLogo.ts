import { useEffect, useRef } from 'react';
import { useAuthServiceContext } from '../services/AuthService';
import { useOrganizationServiceContext } from '../services/OrganizationService';
import { ORG_LOGO_EXTENSION_URL } from '../config/organizationExtensions';
import { environment } from '../environments/environment';
import { isScannedPhoto } from '../utils/fhirPhoto';
import { useSaveScope } from '../utils/saveOperation';
import { viewerEpoch } from '../utils/writeThroughHold';

const RECHECK_DELAYS = [3_000, 5_000, 10_000, 20_000, 30_000, 60_000];

/** Recheck a saved upload without saving settings or replacing a later practice or logo. */
export const usePendingPracticeLogo = () => {
    const { currentOrganization, wpOrganization, setWpOrganization } = useAuthServiceContext();
    const { fetchOrganizationAsCaller } = useOrganizationServiceContext();
    const organizationId = currentOrganization?.id;
    const photo = currentOrganization?.extension?.find(extension => extension.url === ORG_LOGO_EXTENSION_URL)?.valueAttachment;
    const key = typeof photo?.url === 'string' && photo.url.startsWith(`orgs/${organizationId}/logo_assets/`) && !isScannedPhoto(photo)
        ? photo.url : undefined;
    const scope = useSaveScope(organizationId && key ? `${organizationId}|${key}` : undefined);
    const viewer = viewerEpoch();
    const identity = `${viewer}|${organizationId}|${key}`;
    const budget = useRef({ identity, deadline: Date.now() + 15 * 60_000, attempts: 0 });
    if (budget.current.identity !== identity) budget.current = { identity, deadline: Date.now() + 15 * 60_000, attempts: 0 };
    const run = budget.current;

    useEffect(() => {
        const remaining = run.deadline - Date.now();
        if (!organizationId || !key || remaining <= 0 || run.attempts >= 20) return;
        const operation = scope.start(remaining);
        let timer: ReturnType<typeof setTimeout>;
        const stop = () => clearTimeout(timer);
        operation.transport.signal.addEventListener('abort', stop, { once: true });
        const read = async () => {
            if (!operation.belongs() || operation.transport.signal.aborted || ++run.attempts > 20) return;
            try {
                const fresh = await operation.step(() => fetchOrganizationAsCaller(
                    organizationId, environment.wpData?.installationId, organizationId, operation.transport,
                ));
                const held = wpOrganization.current;
                const heldLogoIndex = held?.extension?.findIndex(extension => extension.url === ORG_LOGO_EXTENSION_URL) ?? -1;
                const heldLogo = held?.extension?.[heldLogoIndex]?.valueAttachment;
                const freshLogo = fresh.extension?.find(extension => extension.url === ORG_LOGO_EXTENSION_URL)?.valueAttachment;
                if (!operation.belongs() || held?.id !== organizationId || heldLogo?.url !== key
                    || fresh.id !== organizationId || freshLogo?.url !== key) {
                    operation.retire();
                    return;
                }
                if (isScannedPhoto(freshLogo)) {
                    setWpOrganization({ ...held, extension: held.extension?.map((extension, index) => index === heldLogoIndex
                        ? { ...extension, valueAttachment: freshLogo } : extension) });
                    operation.retire();
                    return;
                }
            } catch {
                // A failed image read leaves the saved practice and any unsaved fields alone.
            }
            if (operation.belongs() && !operation.transport.signal.aborted && run.attempts < 20) {
                timer = setTimeout(() => void read(), RECHECK_DELAYS[Math.min(run.attempts, RECHECK_DELAYS.length - 1)]);
            } else operation.retire();
        };
        timer = setTimeout(() => void read(), RECHECK_DELAYS[Math.min(run.attempts, RECHECK_DELAYS.length - 1)]);
        return () => {
            stop();
            operation.transport.signal.removeEventListener('abort', stop);
            operation.retire();
        };
    }, [organizationId, key, scope, viewer, run, wpOrganization, setWpOrganization, fetchOrganizationAsCaller]);
};
