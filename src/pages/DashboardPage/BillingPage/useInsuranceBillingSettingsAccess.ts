import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';

export function useInsuranceBillingSettingsAccess() {
    const { currentOrganization, actingAs } = useAuthServiceContext();
    const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
    const { organizationId: authorizedPractice, mayCall } = useCapabilityServiceContext();
    const practiceId = currentOrganization?.id ?? null;
    const entitled = useInsuranceBillingEntitlement(practiceId);

    return entitled && !actingAs && authorizedPractice === practiceId
        && activeWorkspace === STAFF_WORKSPACES.ADMIN && canManage('billing')
        && mayCall('PUT', '/organization-insurance-billing') === true;
}
