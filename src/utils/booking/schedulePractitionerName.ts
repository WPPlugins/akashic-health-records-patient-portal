import type { Practitioner, Schedule } from 'fhir/r4';
import { formatFhirHumanName } from '../fhirHumanName';

// A Schedule actor display is a snapshot from when the block was saved, so it goes stale when the name
// changes later. The saved display is only the fallback for a record the viewer cannot read.
export const schedulePractitionerName = (
    schedule: Schedule,
    practitioners: Practitioner[],
    fallback = 'Practitioner not recorded',
): string => {
    const ref = schedule.actor?.find((a) => a.reference?.startsWith('Practitioner/'));
    const id = ref?.reference?.split('/').pop();
    const current = id ? practitioners.find((p) => p.id === id) : undefined;
    return formatFhirHumanName(current?.name).trim() || ref?.display || fallback;
};
