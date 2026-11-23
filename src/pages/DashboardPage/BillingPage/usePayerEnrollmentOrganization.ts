import { useInSandbox } from '../../../components/SandboxMode/sandboxSends';
import { environment } from '../../../environments/environment';
import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';

declare const AKASHIC_STEDI_MOCK_ENROLLMENT_ENABLED: boolean | undefined;

export const stediEnrollmentPath = '/organization-stedi-enrollment';
export const stediLiveEnrollmentPath = '/organization-stedi-live-enrollment';
export const insuranceEnrollmentPath = '/organization-insurance-enrollment';

export function usePayerEnrollmentOrganization() {
    const sandbox = useInSandbox();
    const { currentOrganization, actingAs } = useAuthServiceContext();
    const { canManage, activeWorkspace } = useStaffPermissionServiceContext();
    const { organizationId: authorizedPractice, mayCall } = useCapabilityServiceContext();
    const organizationId = currentOrganization?.id;
    const insuranceEnabled = useInsuranceBillingEntitlement(organizationId ?? null);
    if (actingAs || activeWorkspace !== STAFF_WORKSPACES.ADMIN
        || !canManage('billing') || !organizationId
        || authorizedPractice !== organizationId) return undefined;
    const stedi = sandbox && typeof AKASHIC_STEDI_MOCK_ENROLLMENT_ENABLED !== 'undefined' && AKASHIC_STEDI_MOCK_ENROLLMENT_ENABLED
        && mayCall('PUT', stediEnrollmentPath) === true;
    const canReadClearinghouse = mayCall('GET', insuranceEnrollmentPath) === true;
    const testClearinghouse = canReadClearinghouse && (sandbox || (environment.stediTestStack && insuranceEnabled));
    const claimMd = testClearinghouse && mayCall('POST', insuranceEnrollmentPath) === true;
    const stediLive = !sandbox && !environment.stediTestStack && canReadClearinghouse
        && mayCall('GET', stediLiveEnrollmentPath) === true && mayCall('POST', stediLiveEnrollmentPath) === true;
    if (!stedi && !claimMd && !stediLive) return undefined;
    return { organization: currentOrganization, organizationId, stedi, clearinghouse: testClearinghouse || stediLive, claimMd, stediLive };
}
