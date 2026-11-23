import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { environment } from '../../environments/environment';
import { useAuthServiceContext } from '../../services';
import { useHttpService } from '../../services/HttpService';
import { useOptionalStaffPermissionServiceContext } from '../../services/StaffPermissionService';
import { useTenant } from '../../services/TenantService';
import { useSaveScope, type SaveOperation } from '../../utils/saveOperation';

type Notice = 'insufficient-balance' | 'refill-failed';

function PracticeFundingWarning({ organizationId, isAdmin }: { organizationId: string; isAdmin: boolean }) {
    const { get } = useHttpService();
    const scope = useSaveScope(organizationId);
    const [notice, setNotice] = useState<Notice>();

    useEffect(() => {
        let current: SaveOperation | undefined;
        const refresh = async () => {
            if (document.hidden || current?.belongs()) return;
            const operation = scope.start();
            current = operation;
            try {
                const response = await operation.step(() => get<{ fundingNotice?: unknown }>(
                    `${environment.apiUrl}/Stripe/subscription-notice`,
                    { organizationId, cache: 'no-store', quietErrorStatus: [403, 404], ...operation.transport },
                ));
                const next = response?.fundingNotice;
                setNotice(next === 'insufficient-balance' || next === 'refill-failed' ? next : undefined);
            } catch {
                if (operation.belongs()) setNotice(undefined);
            } finally {
                operation.retire();
            }
        };
        void refresh();
        const timer = window.setInterval(refresh, 60_000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
            current?.retire();
        };
    }, [organizationId, get, scope]);

    if (!notice) return null;
    return (
        <div role="status" className="ahr-funding-notice flex flex-wrap items-center gap-3 border-b px-4 py-2.5 text-sm">
            <AlertTriangle size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 flex-1 font-medium">
                {notice === 'refill-failed'
                    ? 'The insurance claims refill failed. New claims and eligibility checks are paused.'
                    : 'The prepaid insurance balance is too low for new work. Check the funding balance before trying again.'}
                {!isAdmin && ' Ask a practice administrator to check funding.'}
            </span>
            {isAdmin && <a className="font-semibold underline" href="#/dashboard/subscription">Check insurance funding</a>}
        </div>
    );
}

export default function InsuranceFundingWarning() {
    const { currentOrganization, currentUser, userRole, USER_ROLES, credentialEpoch, actingAs } = useAuthServiceContext();
    const tenant = useTenant();
    const permissions = useOptionalStaffPermissionServiceContext();
    const organizationId = currentOrganization?.id;
    const isAdmin = userRole === USER_ROLES.ADMIN;
    if (!organizationId || !currentUser || actingAs || tenant.kind !== 'production'
        || userRole === USER_ROLES.PATIENT || userRole === USER_ROLES.RELATED_PERSON
        || (!isAdmin && !permissions?.canManage('billing'))) return null;
    return <PracticeFundingWarning key={JSON.stringify([organizationId, currentUser.fhir?.id, credentialEpoch, userRole])}
        organizationId={organizationId} isAdmin={isAdmin} />;
}
