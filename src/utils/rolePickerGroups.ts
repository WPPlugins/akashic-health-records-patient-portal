import type { StaffRoleGroup } from './staffRoleCatalog';

const COMMON_ROLE_CODES = [
    'physician',
    'nurse-practitioner',
    'physician-assistant',
    'registered-nurse',
    'receptionist',
    'billing-specialist',
];

export const commonRolesFirst = (groups: readonly StaffRoleGroup[]): StaffRoleGroup[] => {
    const options = groups.flatMap(group => group.items);
    const common = COMMON_ROLE_CODES.flatMap(code => {
        const option = options.find(item => item.code === code);
        return option ? [option] : [];
    });
    const commonCodes = new Set(common.map(item => item.code));
    return [
        ...(common.length ? [{ label: 'Common roles', items: common }] : []),
        ...groups.map(group => ({
            ...group,
            items: group.items.filter(item => !commonCodes.has(item.code)),
        })).filter(group => group.items.length > 0),
    ];
};
