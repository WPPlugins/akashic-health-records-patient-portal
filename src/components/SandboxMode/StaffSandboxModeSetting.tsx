import { useState } from 'react';
import type { PractitionerRole } from 'fhir/r4';
import { useAuthServiceContext, usePractitionerRoleServiceContext, usePractitionerServiceContext } from '../../services';
import { environment } from '../../environments/environment';
import { SANDBOX_ACCESS_CHANGED, canManageStaffSandbox, setStaffSandboxMode, staffRolesAtPractice, staffSandboxMode } from '../../utils/staffSandboxMode';
import { useSaveScope } from '../../utils/saveOperation';

export function StaffSandboxModeSetting({ roles, practitionerId, compact = false }: {
    roles: PractitionerRole[]; practitionerId: string; compact?: boolean;
}) {
    const auth = useAuthServiceContext();
    const { updatePractitionerRole } = usePractitionerRoleServiceContext();
    const { setPractitionerState, setPractitionersList } = usePractitionerServiceContext();
    const organizationId = auth.wpOrganization?.current?.id ?? '';
    const held = staffRolesAtPractice(roles, organizationId);
    const mode = staffSandboxMode(held);
    const label = compact ? 'Practice with sample patients' : 'Sandbox Mode';
    const mayEdit = !environment.inSandboxMode && canManageStaffSandbox(staffRolesAtPractice(auth.practitionerRoles, organizationId));
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState('');
    const scope = useSaveScope(`${organizationId}/${practitionerId}`, () => { setPending(false); setMessage(''); });

    const change = async () => {
        if (pending || mode.locked || !mayEdit || !held.length) return;
        const operation = scope.start();
        setPending(true); setMessage('');
        try {
            const answers = await operation.step(() => Promise.allSettled(held.map(role => {
                if (!role.id || !role.meta?.versionId) return Promise.reject(new Error('Reload to check the current roles.'));
                return updatePractitionerRole(setStaffSandboxMode(role, !mode.enabled), {
                    organizationId, expectedVersion: role.meta.versionId, transport: operation.transport,
                });
            })), true);
            operation.admit();
            const saved = new Map<string, PractitionerRole>();
            answers.forEach((answer, index) => { if (answer.status === 'fulfilled') saved.set(held[index].id!, answer.value); });
            const replace = (current: PractitionerRole[]) => current.map(role => saved.get(role.id!) ?? role);
            setPractitionerState(current => current?.practitioner.id === practitionerId ? { ...current, roles: replace(current.roles) } : current);
            setPractitionersList(current => current.map(person => person.practitioner.id === practitionerId
                ? { ...person, roles: replace(person.roles) } : person));
            if (auth.currentUser?.fhir?.id === practitionerId) saved.forEach(role => auth.upsertCurrentUserPractitionerRole(role));
            window.dispatchEvent(new Event(SANDBOX_ACCESS_CHANGED));
            setMessage(answers.some(answer => answer.status === 'rejected')
                ? 'Not every role was confirmed. Reload to check before trying again.' : compact ? 'Saved.' : 'Sandbox Mode saved.');
        } catch {
            if (operation.belongs()) setMessage('The change could not be confirmed. Reload to check before trying again.');
        } finally { if (operation.belongs()) setPending(false); operation.retire(); }
    };
    if (!organizationId || !held.length) return null;
    return <div role="presentation" className={compact ? 'text-sm' : 'ak-card space-y-2'} onClick={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}>
        <span>{label}: </span>
        {mayEdit && !mode.locked ? <button type="button" role="switch" aria-checked={mode.enabled}
            aria-label={label} disabled={pending} onClick={() => void change()} className="btn btn-blue-ghost">
            {pending ? 'Saving…' : mode.enabled ? 'Enabled' : 'Disabled'}
        </button> : <strong>{mode.enabled ? 'Enabled' : 'Disabled'}</strong>}
        {!compact && <p className="ak-field-help">Sandbox Mode: lets this person practice with made-up patients.</p>}
        {mode.reason && <p className="ak-field-help">{mode.reason}</p>}
        {environment.inSandboxMode && mayEdit === false && !compact && <p className="ak-field-help">Change this on the live practice staff page.</p>}
        {message && <p role="status" className="ak-field-help">{message}</p>}
    </div>;
}
