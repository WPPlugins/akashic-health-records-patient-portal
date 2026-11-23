import type { Coding, Organization, PractitionerRole } from 'fhir/r4';
import type { PractitionerWithRoles } from '../../services/PractitionerService';
import { formatFhirHumanName } from '../fhirHumanName';
import { heldPractitionerRoles } from '../heldPractitionerRoles';
import { codingsMayOpenPractitionerWorkspace } from '../staffAccess';
import {
    getPractitionerRoleOrganizationCodings,
    getPractitionerRoleWorkspaces,
    getWorkspaceFromFormValue,
    STAFF_WORKSPACES,
} from '../staffRoleCatalog';

const COGNITO_GROUP_TAG_SYSTEM = 'https://akashichealthrecords.com/fhir/tags/cognitoGroup';

const holdsOnlyPractitioner = (workspaces: string[]): boolean => workspaces.length > 0
    && workspaces.every(workspace => getWorkspaceFromFormValue(workspace) === STAFF_WORKSPACES.PRACTITIONER);

// The token mint drops the Practitioner workspace without the grant, so holding only that workspace leaves no workspace.
export const practitionerInvitationNeedsGrant = (
    organization: Organization | null | undefined,
    codings: Coding[],
    workspaces: string[],
): boolean => holdsOnlyPractitioner(workspaces) && !codingsMayOpenPractitionerWorkspace(organization, codings);

export const NO_OPEN_WORKSPACE_REASON = 'This practice does not give their organization roles the Practitioner workspace, so they would have no workspace to open. Turn on Practitioner workspace for their role under Role Permissions, or leave them another workspace.';

export interface WorkspaceStanding { organization: Organization | null | undefined; codings: Coding[]; workspaces: string[] }

/** One person's standing, read as the token mint reads it: the union across the roles in force, so an ended one grants nothing. */
export const workspaceStandingOf = (organization: Organization | null | undefined, roles: PractitionerRole[]): WorkspaceStanding => {
    const held = heldPractitionerRoles(roles);
    return {
        organization,
        codings: held.flatMap(role => getPractitionerRoleOrganizationCodings(role)),
        workspaces: held.flatMap(role => getPractitionerRoleWorkspaces(role, role.meta?.tag?.find(tag => tag.system === COGNITO_GROUP_TAG_SYSTEM)?.code)),
    };
};

const opensNothing = ({ organization, codings, workspaces }: WorkspaceStanding): boolean =>
    practitionerInvitationNeedsGrant(organization, codings, workspaces);

// Only a change that causes it: somebody already in this state stays editable, or unrelated saves would be blocked.
export const newlyOpensNothing = (before: WorkspaceStanding, after: WorkspaceStanding): boolean =>
    opensNothing(after) && !opensNothing(before);

/** Who a change to the practice's settings would newly leave with no workspace to open, by name. */
export const peopleLeftWithNothingToOpen = (
    people: PractitionerWithRoles[],
    before: Organization | null | undefined,
    after: Organization | null | undefined,
): string[] => people
    .filter(({ practitioner, roles }) => practitioner.active !== false
        && newlyOpensNothing(workspaceStandingOf(before, roles), workspaceStandingOf(after, roles)))
    .map(({ practitioner }) => formatFhirHumanName(practitioner.name?.[0]) || 'A staff member');
