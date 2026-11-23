import { useEffect, useState } from 'react';
import { environment } from '../environments/environment';
import { useAuthServiceContext } from '../services/AuthService';
import { useOptionalPublicFormService } from '../services/PublicFormService';
import { isWpAdminMount } from '../utils/mountContext';
import { useSaveScope } from '../utils/saveOperation';
import { syncPublicFormPicker } from '../utils/wpAdminApi';

export function WordPressFormPickerSync() {
    const auth = useAuthServiceContext();
    const listPublicForms = useOptionalPublicFormService()?.listPublicForms;
    const installationId = environment.wpData?.installationId;
    const organizationId = auth.currentOrganization?.id;
    const isAdministrator = auth.userRole === auth.USER_ROLES.ADMIN || auth.availableWorkspaces.includes(auth.USER_ROLES.ADMIN);
    const canSync = isWpAdminMount() && !environment.inSandboxMode && !auth.actingAs && isAdministrator
        && auth.credentialEpoch && installationId?.startsWith('practice-connected:')
        && organizationId && organizationId === auth.wpOrganization.current?.id;
    const owner = canSync ? JSON.stringify([auth.credentialEpoch, organizationId, installationId]) : undefined;
    const scope = useSaveScope(owner);
    const [failedFor, setFailedFor] = useState<string>();
    const [attempt, setAttempt] = useState(0);
    const { getValidToken } = auth;

    useEffect(() => {
        if (!owner || !organizationId || !installationId || !listPublicForms) return;
        const operation = scope.start();
        setFailedFor(undefined);
        void (async () => {
            try {
                const published = await operation.step(() => listPublicForms({ organizationId, ...operation.transport }));
                const forms = published.filter(form => form.active === true).map(({ questionnaireId, formHandle, title }) => ({
                    questionnaireId, handle: formHandle, title,
                }));
                await operation.step(() => syncPublicFormPicker(installationId, forms,
                    { getToken: getValidToken, organizationId }, operation.transport), true);
            } catch {
                if (operation.belongs()) setFailedFor(owner);
            } finally {
                operation.retire();
            }
        })();
        return () => operation.retire();
    }, [owner, organizationId, installationId, listPublicForms, scope, getValidToken, attempt]);

    if (!owner || failedFor !== owner) return null;
    return <div role="status" className="flex flex-wrap items-center gap-2">
        <p>WordPress could not load your published forms.</p>
        <button type="button" className="btn btn-blue-ghost" onClick={() => setAttempt(value => value + 1)}>Try again</button>
    </div>;
}
