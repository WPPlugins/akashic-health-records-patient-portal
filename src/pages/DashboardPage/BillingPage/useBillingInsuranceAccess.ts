import { useAuthServiceContext } from '../../../services/AuthService';
import { useOptionalBillingContext } from '../../../services/BillingContext';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { invoicePatientCandidatesPath } from '../../../utils/invoicePatientSearch';
import { billingPatientCoveragePath, productEligibilityPath, testEligibilityPath } from '../../../utils/insuranceRouteAvailability';
import { STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';
import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { stediTestFixture } from '../../../utils/stediTestFixture';
import { insuranceClearinghousePath } from './useInsuranceClearinghouseAccess';

export const billingInsuranceRoute = 'insurance';
export const billingInsuranceLink = {
    id: 'billing-insurance',
    label: 'Insurance',
    to: `/dashboard/billing/${billingInsuranceRoute}`,
    activeMatch: 'prefix',
} as const;

export function useBillingInsuranceAccess() {
    const { currentOrganization, actingAs } = useAuthServiceContext();
    const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
    const { organizationId: authorizedPractice, mayCall, state } = useCapabilityServiceContext();
    const organizationId = currentOrganization?.id;
    const billing = useOptionalBillingContext();
    const entitled = useInsuranceBillingEntitlement(organizationId ?? null);
    const inBilling = Boolean(organizationId && activeWorkspace === STAFF_WORKSPACES.BILLING && !actingAs && canManage('billing'));
    const mayCheck = (path: string) => mayCall('GET', `${path}/*`) === true && mayCall('POST', `${path}/*`) === true;
    const eligible = inBilling && authorizedPractice === organizationId
        && mayCall('GET', invoicePatientCandidatesPath) === true
        && mayCall('GET', billingPatientCoveragePath) === true
        && mayCall('GET', insuranceClearinghousePath) === true
        && (mayCheck(productEligibilityPath) || (stediTestFixture(organizationId) && mayCheck(testEligibilityPath)));
    const checkingEntitlement = billing?.billingOwner?.practiceId === organizationId && billing?.billingChecked === false;
    return {
        organizationId: eligible && entitled ? organizationId : undefined,
        loading: (inBilling && state === 'loading') || (eligible && checkingEntitlement),
    };
}
