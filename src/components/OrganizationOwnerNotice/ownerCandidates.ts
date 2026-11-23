import type { PractitionerRole } from "fhir/r4";
import type { PractitionerWithRoles } from "../../services/PractitionerService";
import { heldPractitionerRoles } from "../../utils/heldPractitionerRoles";
import type { RoleStandingRead } from "../../utils/staff/staffSignInStanding";
import type { OwnerCandidate } from "./OrganizationOwnerNotice";

const currentPracticeRolesOf = (roles: PractitionerRole[], practitionerId: string, organizationId?: string): PractitionerRole[] =>
  organizationId ? heldPractitionerRoles(roles).filter((role) =>
    role.organization?.reference === `Organization/${organizationId}`
      && role.practitioner?.reference === `Practitioner/${practitionerId}`) : [];

export const ownerCandidateIdsOf = (practitioners: PractitionerWithRoles[], selfId?: string, organizationId?: string): string[] =>
  practitioners
    .filter(({ practitioner, roles }) => practitioner.active !== false && practitioner.id && practitioner.id !== selfId
      && currentPracticeRolesOf(roles, practitioner.id, organizationId).length > 0)
    .map(({ practitioner }) => practitioner.id as string);

type Standing = "proved" | "reading" | "refused";

// Only a read that names every current role not counted refuses. The server decides what an unread standing permits.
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

// Accepting ownership adds Admin; a candidate need not already hold it.
export const ownerCandidatesOf = (
  practitioners: PractitionerWithRoles[],
  self?: OwnerCandidate,
  standing?: Record<string, RoleStandingRead>,
  organizationId?: string,
): OwnerCandidate[] => {
  const held = practitioners.filter(({ practitioner }) => practitioner.active !== false && practitioner.id);
  const staff = held
    .filter((entry) => {
      const roles = currentPracticeRolesOf(entry.roles, entry.practitioner.id as string, organizationId);
      if (roles.length === 0) return false;
      if (!standing || entry.practitioner.id === self?.id) return true;
      return standingOf(roles, standing[entry.practitioner.id as string]) === "proved";
    })
    .map(nameOf)
    .filter((c) => c.name.trim() !== "");
  // The list does not show them, as at an agency-founded practice before it has an owner, so nominate decides.
  const listed = practitioners.some(({ practitioner }) => practitioner.id === self?.id);
  return organizationId && self && self.name.trim() !== "" && !listed ? [self, ...staff] : staff;
};

/** Whether anybody's standing is still being read, so an empty list is not yet an answer. */
export const ownerStandingIsReading = (
  practitioners: PractitionerWithRoles[],
  self?: OwnerCandidate,
  standing?: Record<string, RoleStandingRead>,
  organizationId?: string,
): boolean => Boolean(standing) && ownerCandidateIdsOf(practitioners, self?.id, organizationId).some((id) => {
  const read = standing?.[id];
  return !read || read.state === "loading";
});
