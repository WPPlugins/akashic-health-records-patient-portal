// src/pages/DashboardPage/BillingPage/BillingSettingsTab.tsx
// The "Settings" sub-tab of the Pricing options page (BillingCatalog.tsx): the org-wide billing policy -
// sales tax rate, default payment terms for new invoices, and the allow-partial-payments house default
// (Task 5b). All were MOVED here from the PM workspace / Overview page in the billing-workspace-v2 pass
// (they're pricing concerns, so they belong with the catalog). billing:manage staff edit inline; everyone
// else who can see the Pricing options page gets a read-only summary - the same visibility model as the
// other catalog sub-tabs (see BillingCatalog.tsx).
import { useCallback, useState } from 'react';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService.tsx';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { getOrganizationTaxRate } from '../../../utils/organizationTaxRate';
import { getDefaultNetDays, getOrgAllowPartialPayments } from '../../../utils/organizationInvoiceTerms';
import { viewerEpoch } from '../../../utils/writeThroughHold';
import TaxSettingsSection from '../FormSubmissionNotificationsPage/TaxSettingsSection.tsx';
import InvoiceTermsSettingsSection, { netDaysLabel } from './InvoiceTermsSettingsSection';
import AllowPartialPaymentsSettingsSection from './AllowPartialPaymentsSettingsSection';
import InsuranceBillingSettingsSection from './InsuranceBillingSettingsSection';
import InsuranceClearinghouseSettings from './InsuranceClearinghouseSettings';
import PayerEnrollmentSettings from './PayerEnrollmentSettings';
import { useInsuranceBillingSettingsAccess } from './useInsuranceBillingSettingsAccess';
import { useInsuranceClearinghouseAccess } from './useInsuranceClearinghouseAccess';
import { usePayerEnrollmentOrganization } from './usePayerEnrollmentOrganization';

const BillingSettingsTab = () => {
    const { canManage } = useStaffPermissionServiceContext();
    const { currentOrganization } = useAuthServiceContext();
    const showInsuranceBilling = useInsuranceBillingSettingsAccess();
    const payerEnrollment = usePayerEnrollmentOrganization();
    const clearinghouseAccess = useInsuranceClearinghouseAccess();
    const [enrollmentVersion, setEnrollmentVersion] = useState(0);
    const refreshEnrollment = useCallback(() => setEnrollmentVersion(version => version + 1), []);
    const clearinghouseSettings = clearinghouseAccess && <InsuranceClearinghouseSettings
        key={`${clearinghouseAccess.organizationId}|${viewerEpoch()}|${clearinghouseAccess.canEdit}`}
        {...clearinghouseAccess} onChoiceChanged={refreshEnrollment} />;

    if (canManage('billing')) {
        return (
            <div className="space-y-8">
                <TaxSettingsSection />
                <InvoiceTermsSettingsSection />
                <AllowPartialPaymentsSettingsSection />
                {showInsuranceBilling && <InsuranceBillingSettingsSection />}
                {clearinghouseSettings}
                {payerEnrollment && <PayerEnrollmentSettings key={`${payerEnrollment.organizationId}|${viewerEpoch()}|${enrollmentVersion}`}
                    {...payerEnrollment} />}
            </div>
        );
    }

    return (
        <div className="space-y-8">
            <dl className="ak-facts">
                <div className="ak-facts__item">
                    <dt>Sales tax rate</dt>
                    <dd>{getOrganizationTaxRate(currentOrganization ?? undefined)}%</dd>
                </div>
                <div className="ak-facts__item">
                    <dt>Default payment terms</dt>
                    <dd>{netDaysLabel(getDefaultNetDays(currentOrganization ?? undefined))}</dd>
                </div>
                <div className="ak-facts__item">
                    <dt>Partial payments</dt>
                    <dd>
                        {getOrgAllowPartialPayments(currentOrganization ?? undefined)
                            ? 'Allowed'
                            : 'Not allowed'}
                    </dd>
                </div>
            </dl>
            {clearinghouseSettings}
        </div>
    );
};

export default BillingSettingsTab;
