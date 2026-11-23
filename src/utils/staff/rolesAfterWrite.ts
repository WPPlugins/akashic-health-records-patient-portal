import type { PractitionerRole } from 'fhir/r4';
import type { PractitionerWithRoles } from '../../services/PractitionerService';
import { compareVersions, overlayHeld } from '../writeThroughHold';

const belongsTo = (role: PractitionerRole, person: string | undefined, organizationId: string | undefined): boolean =>
    Boolean(person && organizationId && role.id && role.practitioner?.reference === `Practitioner/${person}`
        && role.organization?.reference === `Organization/${organizationId}`);

/** A returned write updates only its person at the current practice, without changing their profile or other roles. */
export const staffAfterRoleWrite = (staff: PractitionerWithRoles, role: PractitionerRole, organizationId?: string): PractitionerWithRoles => {
    if (!belongsTo(role, staff.practitioner.id, organizationId)) return staff;
    const previous = staff.roles.find(item => item.id === role.id);
    if (previous && compareVersions(previous, role) === 1) return staff;
    return { ...staff, roles: [...staff.roles.filter(item => item.id !== role.id), role] };
};

/** Only actual server reads settle the hold. A lagging composed staff response cannot undo the saved role. */
export const staffWithHeldRoleWrites = (staff: PractitionerWithRoles, organizationId: string | undefined, started: number): PractitionerWithRoles => {
    if (!organizationId) return staff;
    return { ...staff, roles: overlayHeld('PractitionerRole', staff.roles,
        role => belongsTo(role, staff.practitioner.id, organizationId), Date.now(), false, started) };
};
