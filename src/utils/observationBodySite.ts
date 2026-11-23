import type { Observation } from 'fhir/r4';

/** Where on the body a reading was taken, as the clinician wrote it, else its coded name. */
export const observationBodySite = (observation: Observation): string | undefined =>
    observation.bodySite?.text?.trim() || observation.bodySite?.coding?.find((coding) => coding.display?.trim())?.display?.trim() || undefined;

/** A reading's name with its body site after it ("Skin temperature, left knee"), so the patient sees what staff entered. */
export const withObservationSite = (name: string, observation: Observation): string => {
    const site = observationBodySite(observation);
    return name && site ? `${name}, ${site}` : name;
};
