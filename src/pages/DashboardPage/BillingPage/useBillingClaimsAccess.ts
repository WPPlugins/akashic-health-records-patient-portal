import { useEffect, useState } from 'react';
import { useInSandbox } from '../../../components/SandboxMode/sandboxSends';
import { environment } from '../../../environments/environment';
import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useOptionalBillingContext } from '../../../services/BillingContext';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useHttpService } from '../../../services/HttpService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { insuranceUnavailableStatuses } from '../../../utils/insuranceRouteAvailability';
import { useSaveScope } from '../../../utils/saveOperation';
import { viewerEpoch } from '../../../utils/writeThroughHold';

export const billingClaimsApiPath = '/insurance-claims';

export function useBillingClaimsAccess() {
    const { currentOrganization, actingAs } = useAuthServiceContext();
    const billing = useOptionalBillingContext();
    const capabilities = useCapabilityServiceContext();
    const { canView } = useStaffPermissionServiceContext();
    const sandbox = useInSandbox();
    const organizationId = currentOrganization?.id;
    const entitled = useInsuranceBillingEntitlement(organizationId ?? null);
    const owner = billing?.billingOwner;
    const eligible = organizationId && !sandbox && !actingAs && owner?.practiceId === organizationId
        && !owner.actingAsId && canView('billing');
    const granted = capabilities.organizationId === organizationId
        && capabilities.mayCall('GET', billingClaimsApiPath) === true;
    return {
        organizationId,
        generation: owner?.generation,
        entitled,
        canRead: Boolean(eligible && granted),
        loading: Boolean(eligible && !granted && capabilities.state === 'loading'),
    };
}

export function useBillingClaimsNavigation(inBillingWorkspace: boolean) {
    const { organizationId, generation, entitled, canRead } = useBillingClaimsAccess();
    const { get } = useHttpService();
    const subject = inBillingWorkspace && canRead && !entitled && organizationId
        ? `${organizationId}|${generation}|${viewerEpoch()}` : undefined;
    const [savedFor, setSavedFor] = useState<string>();
    const scope = useSaveScope(subject, () => setSavedFor(undefined));
    const [attempt, setAttempt] = useState(0);
    useRereadOnReturn(() => setAttempt(value => value + 1), Boolean(subject));

    useEffect(() => {
        if (!subject || !organizationId) return;
        const operation = scope.start();
        void operation.step(() => get<{ hasClaims?: unknown }>(`${environment.fhirBaseApi}${billingClaimsApiPath}?presence=true`, {
            organizationId, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
        })).then(answer => {
            if (operation.belongs()) setSavedFor(answer?.hasClaims === true ? subject : undefined);
        }).catch(() => {
            if (operation.belongs()) setSavedFor(undefined);
        }).finally(() => operation.retire());
        return () => operation.retire();
    }, [attempt, get, organizationId, scope, subject]);

    return inBillingWorkspace && canRead && (entitled || Boolean(subject && savedFor === subject));
}
