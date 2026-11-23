import { Link } from 'react-router-dom';
import { Card } from '../../../components/ui/card';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import CampaignMailingAddressSection from '../OrganizationPage/CampaignMailingAddressSection';

export default function CampaignSendingDomainPage() {
    const { activeWorkspace, permissionsSettled, canView, canManage } = useStaffPermissionServiceContext();
    const { USER_ROLES } = useAuthServiceContext();
    const mayViewCampaigns = Boolean(activeWorkspace) && canView('campaigns');
    const mayManageOrganization = canManage('organization');

    return (
        <div className="p-6 space-y-6">
            <div className="space-y-2">
                <Link className="btn btn-blue-ghost" to="/dashboard/campaigns">Back to campaigns</Link>
                <h1 className="ak-page-title">Marketing email setup</h1>
            </div>
            {!permissionsSettled ? (
                <p role="status">Checking your permissions.</p>
            ) : !mayViewCampaigns ? (
                <p>Campaigns are not available in this workspace.</p>
            ) : (
                <>
                    <Card id="sending-domain" className="p-6 space-y-3">
                        <h2 className="ak-section-title">Email domain</h2>
                        {activeWorkspace === USER_ROLES.ADMIN && mayManageOrganization ? (
                            <>
                                <p className="ak-card__description">Verify your practice’s email domain in Practice account.</p>
                                <Link className="btn btn-blue-ghost" to="/dashboard/organization/account?panel=email">Open email setup</Link>
                            </>
                        ) : (
                            <p>Ask a practice administrator to open Practice account and choose Email setup.</p>
                        )}
                    </Card>
                    <Card id="mailing-address" className="p-6">
                        {mayManageOrganization ? <CampaignMailingAddressSection key={activeWorkspace} /> : (
                            <p>Ask a practice administrator to manage the mailing address.</p>
                        )}
                    </Card>
                </>
            )}
        </div>
    );
}
