import type { Encounter } from 'fhir/r4';
import { describeEncounterForPicker } from './encounterPickerLabel';

/**
 * The visit chart vitals belong to: the one the chart was opened in (its route id), once that same visit for this
 * patient has loaded. A visit left over from earlier, or one whose read failed, is never used in its place.
 */
export const vitalsVisit = (encounter: Encounter | undefined, patientId: string | undefined, openVisitId: string | undefined): Encounter | undefined =>
    openVisitId && encounter?.id === openVisitId && patientId && encounter.subject?.reference === `Patient/${patientId}` ? encounter : undefined;

/** Tells staff before they save whether these vitals go to a visit. */
export const vitalsVisitLine = (visit: Encounter | undefined): string =>
    visit
        ? `These vitals will be saved to this visit: ${describeEncounterForPicker(visit)}.`
        : "These vitals won't be tied to a visit. To add them to a visit, record them from that visit.";
