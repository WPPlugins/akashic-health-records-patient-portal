/**
 * WHETHER A CLASSIFICATION CAN BE NAMED ON AN OBSERVATION, as a lookup rather than a branch.
 *
 * The twin of `unitIsMutableFor`, out of the same 300-line chain and failing the same way: with no
 * profile nothing ran, the flag kept its initial `false`, and the field rendered read-only AND empty
 * while the record catalogue marks it required. An observation stored with no category could then
 * never be saved at all - not its classification, not its unit, not a typo in a note.
 *
 * Measured on a live record 2026-09-16: the control carried `pointer-events: none` on itself and its
 * parent, so no click a user can make reached it, and Save refused with "Classification of type of
 * observation (Read Only) is required".
 */

/**
 * THE RULE: a profile FIXES the classification - a vital sign is vital-signs, a lab result is
 * laboratory - so naming it again would only be a way to contradict the profile. Values are copied
 * from the branches they replace.
 *
 * `us-core-pulse-oximetry` is named here rather than left to the default. Its branch sets neither of
 * these two flags, so leaving it out would take the terminal `true` - and every other vital sign in
 * the table is `false`, because US Core fixes their category to vital-signs. Oxygen saturation is one
 * of them.
 */
const CATEGORY_IS_MUTABLE_BY_PROFILE: Record<string, boolean> = {
    "us-core-average-blood-pressure": false,
    "us-core-care-experience-preference": false,
    "us-core-observation-adi-documentation": false,
    "us-core-observation-lab": false,
    "us-core-observation-occupation": false,
    "us-core-observation-pregnancyintent": false,
    "us-core-observation-pregnancystatus": false,
    "us-core-observation-screening-assessment": false,
    "us-core-observation-sexual-orientation": true,
    "us-core-smokingstatus": false,
    "us-core-treatment-intervention-preference": false,
    "us-core-vital-signs": false,
    "pediatric-bmi-for-age": false,
    "pediatric-weight-for-height": false,
    "us-core-blood-pressure": false,
    "us-core-bmi": false,
    "us-core-body-height": false,
    "us-core-body-temperature": false,
    "us-core-body-weight": false,
    "us-core-head-circumference": false,
    "us-core-heart-rate": false,
    "us-core-pulse-oximetry": false,
    "us-core-respiratory-rate": false,
    "head-occipital-frontal-circumference-percentile": false,
};

/** An unknown or absent profile leaves the classification open: nothing has fixed it, so somebody
 * must be able to name it - which is the only route a record stored without one has. */
export const categoryIsMutableFor = (profile?: string): boolean =>
    profile === undefined ? true : CATEGORY_IS_MUTABLE_BY_PROFILE[profile] ?? true;
