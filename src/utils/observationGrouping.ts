import type { DiagnosticReport, Observation } from 'fhir/r4';
import { referenceTarget } from './referenceTarget';

const CATEGORY_SYSTEM = 'http://terminology.hl7.org/CodeSystem/observation-category';
const hasCategory = (observation: Observation, code: string): boolean =>
    Boolean(observation.category?.some((category) => category.coding?.some((coding) =>
        coding.code === code && (!coding.system || coding.system === CATEGORY_SYSTEM))));

export const isLaboratoryObservation = (observation: Observation): boolean => hasCategory(observation, 'laboratory');
export const isVitalSignObservation = (observation: Observation): boolean =>
    !isLaboratoryObservation(observation) && hasCategory(observation, 'vital-signs');

export const reportedObservationIds = (reports: readonly DiagnosticReport[], observations: readonly Observation[]): Set<string> => {
    const byId = new Map(observations.filter((observation) => observation.id).map((observation) => [observation.id!, observation]));
    const pending = reports.flatMap((report) => (report.result ?? []).map((result) => result.reference));
    const covered = new Set<string>();
    while (pending.length) {
        const id = referenceTarget(pending.pop(), 'Observation')?.id;
        if (!id || covered.has(id)) continue;
        covered.add(id);
        // A held report also holds its panel's descendants; they cannot become standalone results.
        pending.push(...(byId.get(id)?.hasMember ?? []).map((member) => member.reference));
    }
    return covered;
};
