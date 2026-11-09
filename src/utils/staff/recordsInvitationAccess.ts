import type { Coding, Organization } from 'fhir/r4';
import { getHigherPermissionLevel, getOrganizationRolePermissionProfile, getRoleDefaultPermissionLevel } from '../staffAccess';
import { getWorkspaceFromFormValue, STAFF_WORKSPACES } from '../staffRoleCatalog';

export const hasRecordsInvitationAccess = (organization: Organization | null | undefined, codings: Coding[]): boolean =>
    codings.some(coding => getHigherPermissionLevel(
        getOrganizationRolePermissionProfile(organization, coding)?.permissions.records ?? 'none',
        getRoleDefaultPermissionLevel(coding, 'records'),
    ) !== 'none');

export const recordsInvitationNeedsAccess = (
    organization: Organization | null | undefined,
    codings: Coding[],
    workspaces: string[],
    pending = false,
): boolean => workspaces.length > 0
    && workspaces.every(workspace => getWorkspaceFromFormValue(workspace) === STAFF_WORKSPACES.RECORDS)
    && (pending || !hasRecordsInvitationAccess(organization, codings));
