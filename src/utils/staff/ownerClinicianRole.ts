import type { PractitionerRole } from 'fhir/r4';
import { STAFF_WORKSPACES, type StaffWorkspace, getPractitionerRoleOrganizationCodings, getPractitionerRoleWorkspaces, isClinicalOrganizationRole } from '../staffRoleCatalog';

const DIRECT_ROLE_PROOF_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/direct-practice-role-admission';
const AGENCY_PROVIDED_TAG_SYSTEM = 'https://akashichealthrecords.com/fhir/tags/agencyProvidedBy';
const COGNITO_GROUP_TAG_SYSTEM = 'https://akashichealthrecords.com/fhir/tags/cognitoGroup';

const workspacesOf = (role: PractitionerRole) =>
    getPractitionerRoleWorkspaces(role, role.meta?.tag?.find((tag) => tag.system === COGNITO_GROUP_TAG_SYSTEM)?.code);
const proved = (role: PractitionerRole) => (role.extension ?? []).some((extension) => extension.url === DIRECT_ROLE_PROOF_URL);
const agency = (role: PractitionerRole) => (role.meta?.tag ?? []).some((tag) => tag.system === AGENCY_PROVIDED_TAG_SYSTEM);

/** An Admin role proved only by ownership: it never opens the Practitioner workspace or uses a seat. */
export const isOwnerProvedRole = (role: PractitionerRole): boolean =>
    !proved(role) && !agency(role) && workspacesOf(role).includes(STAFF_WORKSPACES.ADMIN);

/** Practitioner and the seat belong on the person's proved clinician role, never on the owner role beside it. */
export const keepsPractitionerOff = (role: PractitionerRole, roles: readonly PractitionerRole[]): boolean =>
    isOwnerProvedRole(role) && roles.some((other) => other !== role && proved(other));

/** The workspaces a Workspaces save writes on this role: the owner role keeps everything but Practitioner. */
export const workspacesForRole = (role: PractitionerRole, roles: readonly PractitionerRole[], submitted: StaffWorkspace[]): StaffWorkspace[] => {
    if (!keepsPractitionerOff(role, roles)) return submitted;
    const without = (list: StaffWorkspace[]) => list.filter((workspace) => workspace !== STAFF_WORKSPACES.PRACTITIONER);
    return without(submitted).length > 0 ? without(submitted) : without(workspacesOf(role));
};

// Mirrors the sign-in: an owner's Admin role is proved by ownership, which never opens the Practitioner
// workspace. Only a separate clinician role does, so offer to make one until a proved role opens it.
export const ownerNeedsClinicianRole = (roles: readonly PractitionerRole[]): boolean =>
    roles.some((role) => !proved(role) && !agency(role) && workspacesOf(role).includes(STAFF_WORKSPACES.ADMIN))
    && !roles.some((role) => proved(role) && workspacesOf(role).includes(STAFF_WORKSPACES.PRACTITIONER));

/** The clinical job the new role carries: the first one the person already holds here. */
export const ownerClinicalCode = (roles: readonly PractitionerRole[]): string | undefined =>
    roles.flatMap((role) => getPractitionerRoleOrganizationCodings(role))
        .find((coding) => isClinicalOrganizationRole({ code: coding.code || '' }))?.code;
