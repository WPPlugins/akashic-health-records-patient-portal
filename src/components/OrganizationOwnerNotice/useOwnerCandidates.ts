import { useStaffRoleStanding } from '../../hooks/useStaffRoleStanding';
import type { PractitionerWithRoles } from '../../services/PractitionerService';
import type { OwnerCandidate } from './OrganizationOwnerNotice';
import { adminHolderIdsOf, ownerCandidatesOf, ownerStandingIsReading } from './ownerCandidates';

// Standing asks for `staff: manage`, so the caller says when it may be read, and only while a picker can open.
// Otherwise the stored Admin holders are offered, and nominate's refusal says why.
export const useOwnerCandidates = (practitioners: PractitionerWithRoles[], self: OwnerCandidate | undefined, readStanding: boolean) => {
    const reads = useStaffRoleStanding(adminHolderIdsOf(practitioners, self?.id), readStanding);
    const standing = readStanding ? reads : undefined;
    return {
        candidates: ownerCandidatesOf(practitioners, self, standing),
        settling: ownerStandingIsReading(practitioners, self, standing),
    };
};
