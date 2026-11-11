import type { SetupStep } from './practiceSetupSteps';
import { holdGeneration, viewerEpoch } from './writeThroughHold';

const sources = ['Organization', 'Location', 'Practitioner', 'PractitionerRole', 'Schedule', 'HealthcareService', 'Stripe'] as const;
export type PracticeSetupSource = typeof sources[number];
type Published = { organizationId: string; viewer: number; generations: number[]; steps: SetupStep[] };
let published: Published | undefined;
type Shown = { organizationId: string; viewer: number; steps: readonly SetupStep[] };
let shown: Shown | undefined;

export const practiceSetupHintGenerations = (): number[] => sources.map(source => holdGeneration(source));
export const practiceSetupHintGeneration = (source: PracticeSetupSource): number => holdGeneration(source);

// Share the rendered checklist, not a second calculation of whether its steps are done.
export function publishPracticeSetupHints(
    organizationId: string, steps: readonly SetupStep[], viewer: number,
    generations: readonly number[] = practiceSetupHintGenerations(),
): void {
    if (viewer !== viewerEpoch() || generations.length !== sources.length
        || sources.some((source, index) => holdGeneration(source) !== generations[index])) return;
    published = {
        organizationId, viewer, generations: [...generations],
        steps: steps.map(({ id, state }) => ({ id, state })),
    };
}

// While the dashboard is open its checklist is the answer, whatever writes are still settling.
export function showPracticeSetupHints(organizationId: string, steps: readonly SetupStep[], viewer: number): () => void {
    const entry = { organizationId, viewer, steps };
    shown = entry;
    return () => { if (shown === entry) shown = undefined; };
}

export function readPracticeSetupHints(organizationId: string | undefined): SetupStep[] | undefined {
    if (shown && organizationId && shown.organizationId === organizationId && shown.viewer === viewerEpoch()) {
        return shown.steps.map(({ id, state }) => ({ id, state }));
    }
    if (!published || !organizationId || published.organizationId !== organizationId || published.viewer !== viewerEpoch()
        || sources.some((source, index) => holdGeneration(source) !== published!.generations[index])) return undefined;
    return published.steps.map(step => ({ ...step }));
}
