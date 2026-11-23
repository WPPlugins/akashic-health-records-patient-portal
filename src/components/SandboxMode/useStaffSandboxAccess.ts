import { useEffect, useState } from 'react';
import { useAuthServiceContext, useHttpService } from '../../services';
import { environment } from '../../environments/environment';
import { authSessionId } from '../../services/authStorage';
import { viewerEpoch } from '../../utils/writeThroughHold';
import { onPractitionerRolesChanged } from '../../utils/practitionerRolesChanged';

import { SANDBOX_ACCESS_CHANGED } from '../../utils/staffSandboxMode';
export function useStaffSandboxAccess(): boolean {
    const { wpOrganization, currentUser } = useAuthServiceContext();
    const { get } = useHttpService();
    const practice = wpOrganization?.current?.id;
    const session = authSessionId();
    const epoch = viewerEpoch();
    const key = `${session}/${epoch}/${practice}`;
    const [answer, setAnswer] = useState<{ key: string; enabled: boolean }>();
    useEffect(() => {
        if (!practice || !session || environment.inSandboxMode) return;
        let retired = false;
        let attempt = 0;
        const check = async () => {
            const mine = ++attempt;
            setAnswer(undefined);
            try {
                const mode = await get<{ enabled: boolean }>(`${environment.apiUrl}/my-sandbox-mode`, { organizationId: practice });
                if (!retired && mine === attempt && session === authSessionId() && epoch === viewerEpoch()) {
                    setAnswer({ key, enabled: mode.enabled === true });
                }
            } catch { /* No positive standing means no entry option. */ }
        };
        void check();
        const stopRoles = onPractitionerRolesChanged(() => void check());
        window.addEventListener('focus', check);
        window.addEventListener(SANDBOX_ACCESS_CHANGED, check);
        return () => { retired = true; stopRoles(); window.removeEventListener('focus', check); window.removeEventListener(SANDBOX_ACCESS_CHANGED, check); };
    }, [practice, currentUser, get, session, epoch, key]);
    // The exit remains available while a sandbox request checks the live standing.
    return environment.inSandboxMode || (answer?.key === key && answer.enabled);
}
