import type { Observation } from 'fhir/r4';
import { isFromAnotherHealthSystem } from './personalRecordSource';

// Another health system can send an impossible date for a record it holds no date for (Epic sends early-1970 times).
// An imported record dated before the patient was born cannot be right, so screens say only that the date is not
// given; the kept copy still holds what was sent. Local records, and any date on or after birth, show as recorded.
export const DATE_NOT_GIVEN = 'Date not given';

/** Whether a date falls before the birth date; false when either is missing or unreadable. */
export const isPlaceholderDate = (value: unknown, birthDate?: string): boolean => {
    if (typeof value !== 'string' || !birthDate) return false;
    const at = Date.parse(value);
    const born = Date.parse(birthDate);
    return Number.isFinite(at) && Number.isFinite(born) && at < born;
};

/** Whether this record's date came from another health system and cannot be real. */
export const isDateNotGiven = (record: unknown, value: unknown, birthDate?: string): boolean =>
    isFromAnotherHealthSystem(record) && isPlaceholderDate(value, birthDate);


const takenAt = (observation: Observation): number => {
    const at = Date.parse(observation.effectiveDateTime ?? observation.effectivePeriod?.start ?? observation.effectiveInstant ?? '');
    return Number.isFinite(at) ? at : Number.MIN_SAFE_INTEGER;
};

/** Readings newest first by when they were taken; a reading with no date goes last. */
export const newestFirst = (observations: readonly Observation[]): Observation[] =>
    [...observations].sort((a, b) => takenAt(b) - takenAt(a));

/** Moves records with no usable date after every dated one, keeping each group's order. */
export const datedFirst = <T,>(items: readonly T[], undated: (item: T) => boolean): T[] =>
    [...items.filter((item) => !undated(item)), ...items.filter(undated)];
