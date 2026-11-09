import type { PractitionerRole } from "fhir/r4";
import type { PractitionerWithRoles } from "../../services/PractitionerService";
import { heldPractitionerRoles } from "../../utils/heldPractitionerRoles";
import type { RoleStandingRead } from "../../utils/staff/staffSignInStanding";
import { getPractitionerRoleWorkspaces, STAFF_WORKSPACES } from "../../utils/staffRoleCatalog";
import type { OwnerCandidate } from "./OrganizationOwnerNotice";

const COGNITO_GROUP_TAG_SYSTEM = "https://akashichealthrecords.com/fhir/tags/cognitoGroup";

// Roles in force that hold the Admin workspace as stored; a legacy role with no workspaces is read by its group tag.
const storedAdminRolesOf = (roles: PractitionerRole[]): PractitionerRole[] =>
  heldPractitionerRoles(roles).filter((role) => getPractitionerRoleWorkspaces(
    role,
    role.meta?.tag?.find((tag) => tag.system === COGNITO_GROUP_TAG_SYSTEM)?.code,
  ).includes(STAFF_WORKSPACES.ADMIN));

/** The people whose standing decides whether they are offered: stored Admin holders, the signed-in person apart. */
export const adminHolderIdsOf = (practitioners: PractitionerWithRoles[], selfId?: string): string[] =>
  practitioners
    .filter(({ practitioner, roles }) => practitioner.id && practitioner.id !== selfId && storedAdminRolesOf(roles).length > 0)
    .map(({ practitioner }) => practitioner.id as string);

type Standing = "proved" | "reading" | "refused";

// Only a read that names every Admin role not counted refuses. What it cannot settle stays offered, and nominate decides.
const standingOf = (roles: PractitionerRole[], read: RoleStandingRead | undefined): Standing => {
  if (!read || read.state === "loading") return "reading";
  if (read.state === "failed") return "proved";
  const refused = roles.every((role) => read.answer.roles.find((entry) => entry.roleId === role.id)?.standing === "not-counted");
  return refused ? "refused" : "proved";
};

const nameOf = ({ practitioner }: PractitionerWithRoles): OwnerCandidate => {
  const name = practitioner.name?.[0];
  return {
    id: practitioner.id as string,
    name: name?.text ?? [name?.given?.join(" "), name?.family].filter(Boolean).join(" ") ?? (practitioner.id as string),
  };
};

// Who can be named owner: nominate and transfer refuse anyone without an Admin role.
// `standing` is what could be read per person, and is left out when the viewer may not read it. The signed-in person is
// judged on the stored role alone: nominate does not ask for a proof, and accepting is how a founder's role is proved.
export const ownerCandidatesOf = (
  practitioners: PractitionerWithRoles[],
  self?: OwnerCandidate,
  standing?: Record<string, RoleStandingRead>,
): OwnerCandidate[] => {
  const held = practitioners.filter(({ practitioner }) => practitioner.active !== false && practitioner.id);
  const staff = held
    .filter((entry) => {
      const admin = storedAdminRolesOf(entry.roles);
      if (admin.length === 0) return false;
      if (!standing || entry.practitioner.id === self?.id) return true;
      return standingOf(admin, standing[entry.practitioner.id as string]) === "proved";
    })
    .map(nameOf)
    .filter((c) => c.name.trim() !== "");
  // The list does not show them, as at an agency-founded practice before it has an owner, so nominate decides.
  const listed = held.some(({ practitioner }) => practitioner.id === self?.id);
  return self && self.name.trim() !== "" && !listed ? [self, ...staff] : staff;
};

/** Whether anybody's standing is still being read, so an empty list is not yet an answer. */
export const ownerStandingIsReading = (
  practitioners: PractitionerWithRoles[],
  self?: OwnerCandidate,
  standing?: Record<string, RoleStandingRead>,
): boolean => Boolean(standing) && adminHolderIdsOf(practitioners, self?.id).some((id) => {
  const read = standing?.[id];
  return !read || read.state === "loading";
});
