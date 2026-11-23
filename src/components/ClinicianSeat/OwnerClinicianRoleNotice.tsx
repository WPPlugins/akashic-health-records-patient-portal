import { useState } from 'react';
import type { PractitionerRole } from 'fhir/r4';
import { useAuthServiceContext } from '../../services/AuthService';
import type { AdminGrantOutcome } from '../../utils/settleAdminGrant';
import { useClinicianInvitationService } from '../../services/ClinicianInvitationService';
import { usePractitionerRoleServiceContext } from '../../services/PractitionerRoleService';
import { clinicalRoleTemplate } from '../../utils/clinicalRoleChoice';
import { describeWriteFailure } from '../../utils/fetchFailureMessage';
import { notifyPractitionerRolesChanged } from '../../utils/practitionerRolesChanged';
import { getOrgRoleByCode } from '../../utils/staffRoleCatalog';
import { ownerClinicalCode, ownerNeedsClinicianRole } from '../../utils/staff/ownerClinicianRole';
import { DismissibleAlert } from '../ui/dismissible-alert';

export const OwnerClinicianRoleNotice = ({ practitionerId, roles, onAdded }: {
    practitionerId?: string;
    roles: readonly PractitionerRole[];
    onAdded(role: PractitionerRole): void;
}) => {
    const { currentUser, takeUpAdminGrant } = useAuthServiceContext() as ReturnType<typeof useAuthServiceContext> & {
        takeUpAdminGrant?: (organizationId: string, group?: string) => Promise<AdminGrantOutcome> };
    const { addMyPractitionerRole } = useClinicianInvitationService();
    const { readPractitionerRole } = usePractitionerRoleServiceContext();
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string>();
    const [added, setAdded] = useState(false);
    if (!practitionerId || currentUser?.fhir?.id !== practitionerId) return null;
    // Once the role is added the rule no longer holds, but the result still has to be said.
    if (added) return <DismissibleAlert status="success"><p role="status">{message ?? 'Your clinician role was added. Opening your Practitioner workspace…'}</p></DismissibleAlert>;
    if (!ownerNeedsClinicianRole(roles)) return null;
    const code = ownerClinicalCode(roles);
    const template = code ? clinicalRoleTemplate(code) : undefined;
    const add = async () => {
        if (!template) return;
        setBusy(true); setMessage(undefined);
        try {
            const result = await addMyPractitionerRole(undefined, template);
            const role = await readPractitionerRole(result.practitionerRoleId);
            setAdded(true); notifyPractitionerRolesChanged(role); onAdded(role);
            // The new role opens the Practitioner workspace in this session once a renewed token carries it.
            const organizationId = role.organization?.reference?.replace(/^Organization\//, '');
            const outcome = organizationId && takeUpAdminGrant
                ? await takeUpAdminGrant(organizationId, 'Practitioners').catch((): AdminGrantOutcome => 'pending') : 'pending';
            setMessage(outcome === 'granted'
                ? 'Your clinician role was added and your Practitioner workspace is open. Turn on its clinician seat here to see patients.'
                : 'Your clinician role was added. Turn on its clinician seat here. If the Practitioner workspace does not show yet, sign out and back in.');
        } catch (error) {
            setMessage(describeWriteFailure(error, 'Your clinician role was not added'));
        } finally { setBusy(false); }
    };
    return (
        <DismissibleAlert status="info">
            <p>Your owner role cannot open the Practitioner workspace, so turning it on here will not let you see patients.</p>
            {template
                ? <p>Add a clinician role for yourself as {getOrgRoleByCode(code!)?.display ?? code}. You can then turn on its clinician seat.{' '}
                    <button type="button" className="btn" disabled={busy} onClick={() => { void add(); }}>Add my clinician role</button></p>
                : <p>Add your clinical job, for example Physician, on the Roles tab first.</p>}
            {message && <p role="status">{message}</p>}
        </DismissibleAlert>
    );
};
