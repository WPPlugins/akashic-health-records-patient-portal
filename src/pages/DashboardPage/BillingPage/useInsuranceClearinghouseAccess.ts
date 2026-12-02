import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { getPractitionerRoleWorkspaces, STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';


export const insuranceClearinghousePath = '/organization-insurance-clearinghouse';

export function useInsuranceClearinghouseAccess() {
    const { currentOrganization, userRole, USER_ROLES, actingAs, practitionerRoles, getCognitoGroup, activateWorkspace } =
        useAuthServiceContext();
    const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
    const { organizationId: authorizedPractice, mayCall } = useCapabilityServiceContext();
    const organizationId = currentOrganization?.id;
    const entitled = useInsuranceBillingEntitlement(organizationId ?? null);
    if (!organizationId || !entitled || authorizedPractice !== organizationId || actingAs || !userRole
        || mayCall('GET', insuranceClearinghousePath) !== true) return undefined;
    const canEdit = userRole === USER_ROLES?.ADMIN && activeWorkspace === STAFF_WORKSPACES.ADMIN
        && canManage('billing') && mayCall('PUT', insuranceClearinghousePath) === true;
    const holdsAdminHere = activeWorkspace !== STAFF_WORKSPACES.ADMIN
        && practitionerRoles?.some(role => role.active !== false
            && role.organization?.reference === `Organization/${organizationId}`
            && getPractitionerRoleWorkspaces(role, getCognitoGroup(role)).includes(STAFF_WORKSPACES.ADMIN));
    const switchToAdmin = holdsAdminHere ? () => activateWorkspace(STAFF_WORKSPACES.ADMIN) : undefined;
    return { organizationId, canEdit, switchToAdmin };
}
