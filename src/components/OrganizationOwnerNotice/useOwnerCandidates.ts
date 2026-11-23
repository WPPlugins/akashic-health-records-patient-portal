import { useStaffRoleStanding } from '../../hooks/useStaffRoleStanding';
import type { PractitionerWithRoles } from '../../services/PractitionerService';
import type { OwnerCandidate } from './OrganizationOwnerNotice';
import { ownerCandidateIdsOf, ownerCandidatesOf, ownerStandingIsReading } from './ownerCandidates';

// Standing asks for `staff: manage`, so the caller says when it may be read, and only while a picker can open.
// Otherwise current practice staff are offered, and the server decides whether they may accept.
export const useOwnerCandidates = (practitioners: PractitionerWithRoles[], self: OwnerCandidate | undefined, readStanding: boolean, organizationId: string | undefined) => {
    const reads = useStaffRoleStanding(ownerCandidateIdsOf(practitioners, self?.id, organizationId), readStanding);
    const standing = readStanding ? reads : undefined;
    return {
        candidates: ownerCandidatesOf(practitioners, self, standing, organizationId),
        settling: ownerStandingIsReading(practitioners, self, standing, organizationId),
    };
};
