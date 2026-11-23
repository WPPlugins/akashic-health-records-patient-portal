import { useEffect, useMemo } from 'react';
import type { SetupStep } from '../utils/practiceSetupSteps';
import { practiceSetupHintGeneration, publishPracticeSetupHints, showPracticeSetupHints, type PracticeSetupSource } from '../utils/practiceSetupHints';
import { viewerEpoch } from '../utils/writeThroughHold';

export type PracticeSetupEvidence = Readonly<Record<PracticeSetupSource, unknown>>;

function useSourceGeneration(source: PracticeSetupSource, evidence: unknown, organizationId: string | undefined, viewer: number) {
    return useMemo(() => practiceSetupHintGeneration(source), [source, evidence, organizationId, viewer]);
}

export function usePracticeSetupHints(
    organizationId: string | undefined,
    steps: readonly SetupStep[],
    canManage: boolean,
    evidence: PracticeSetupEvidence,
): void {
    const viewer = viewerEpoch();
    // Only a read of the affected source can renew its generation, even when the steps stay the same.
    const organization = useSourceGeneration('Organization', evidence.Organization, organizationId, viewer);
    const location = useSourceGeneration('Location', evidence.Location, organizationId, viewer);
    const practitioner = useSourceGeneration('Practitioner', evidence.Practitioner, organizationId, viewer);
    const role = useSourceGeneration('PractitionerRole', evidence.PractitionerRole, organizationId, viewer);
    const schedule = useSourceGeneration('Schedule', evidence.Schedule, organizationId, viewer);
    const service = useSourceGeneration('HealthcareService', evidence.HealthcareService, organizationId, viewer);
    const stripe = useSourceGeneration('Stripe', evidence.Stripe, organizationId, viewer);
    const publication = useMemo(() => ({ steps, generations: [organization, location, practitioner, role, schedule, service, stripe] }),
        [steps, organizationId, viewer, organization, location, practitioner, role, schedule, service, stripe]);
    useEffect(() => {
        if (organizationId && canManage) {
            publishPracticeSetupHints(organizationId, publication.steps, viewer, publication.generations);
        }
    }, [organizationId, canManage, publication, viewer]);
    useEffect(() => {
        if (organizationId && canManage) return showPracticeSetupHints(organizationId, steps, viewer);
    }, [organizationId, canManage, steps, viewer]);
}
