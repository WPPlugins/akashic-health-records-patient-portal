import type { PractitionerRole } from 'fhir/r4';
import { heldPractitionerRoles } from './heldPractitionerRoles';
import { STAFF_ORGANIZATION_ROLE_SYSTEM, STAFF_WORKSPACES, getPractitionerRoleWorkspaces } from './staffRoleCatalog';

export const SANDBOX_ACCESS_CHANGED = 'akashic-sandbox-access-changed';
export const STAFF_SANDBOX_MODE_EXTENSION = 'https://akashichealthrecords.com/fhir/extensions/sandbox-mode-enabled';
export const staffRolesAtPractice = (roles: PractitionerRole[], organizationId: string) => heldPractitionerRoles(roles)
    .filter(role => role.organization?.reference === `Organization/${organizationId}`);
export const builtInStaffCodes = (roles: PractitionerRole[]) => roles.flatMap(role => (role.code ?? []).flatMap(concept => {
    const coding = concept.coding?.[0];
    return coding?.code && (!coding.system || coding.system === STAFF_ORGANIZATION_ROLE_SYSTEM) ? [coding.code] : [];
}));
const heldWorkspaces = (role: PractitionerRole) => {
    const group = role.meta?.tag?.find(tag => tag.system === 'https://akashichealthrecords.com/fhir/tags/cognitoGroup')?.code;
    const fallback = group === 'Admins' ? STAFF_WORKSPACES.ADMIN : group === 'PlatformManagers' ? STAFF_WORKSPACES.PLATFORM_MANAGER : group;
    return getPractitionerRoleWorkspaces(role, fallback);
};
export const canManageStaffSandbox = (roles: PractitionerRole[]) =>
    roles.some(role => heldWorkspaces(role).includes(STAFF_WORKSPACES.ADMIN)) ||
    builtInStaffCodes(roles).some(code => ['Admin', 'HR', 'healthcare-administrator', 'human-resources'].includes(code));
export function staffSandboxMode(roles: PractitionerRole[]) {
    const contractor = roles.some(role => role.meta?.tag?.some(tag => tag.system === 'https://akashichealthrecords.com/fhir/tags/agencyProvidedBy'));
    const leadership = roles.some(role => heldWorkspaces(role).some(workspace => workspace === STAFF_WORKSPACES.ADMIN || workspace === STAFF_WORKSPACES.PLATFORM_MANAGER)) ||
        builtInStaffCodes(roles).some(code => ['Admin', 'HR', 'PlatformManager', 'healthcare-administrator', 'human-resources'].includes(code));
    const locked = contractor || leadership;
    return { locked, enabled: locked || roles.some(role => {
        const fields = (role.extension ?? []).filter(field => field.url === STAFF_SANDBOX_MODE_EXTENSION);
        return fields.length === 1 && fields[0].valueBoolean === true && fields[0].extension === undefined
            && !Object.keys(fields[0]).some(key => key.startsWith('value') && key !== 'valueBoolean');
    }), reason: contractor ? 'Always on for contractor staff.' : leadership
        ? 'Always on for administrators, HR and platform managers.' : undefined };
}
export const setStaffSandboxMode = (role: PractitionerRole, enabled: boolean): PractitionerRole => ({ ...role,
    extension: [...(role.extension ?? []).filter(field => field.url !== STAFF_SANDBOX_MODE_EXTENSION),
        { url: STAFF_SANDBOX_MODE_EXTENSION, valueBoolean: enabled }],
});
