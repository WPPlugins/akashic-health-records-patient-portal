import type { Annotation, CodeableConcept, FamilyMemberHistory, FamilyMemberHistoryCondition, Range } from 'fhir/r4';

// Patient words for a family health history record, as the approved patient-portal deck draws them.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const YEAR_MONTH = /^(\d{4})-(\d{2})$/;

const conceptText = (concept?: CodeableConcept): string =>
    concept?.text?.trim() || concept?.coding?.find((coding) => coding.display)?.display?.trim() || '';

const sentenceCase = (text: string): string => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);

/** "March 2, 1954", "March 1954" or "1954", as much as the record holds. */
export const longDate = (value?: string): string => {
    if (!value) return '';
    const day = DATE_ONLY.exec(value);
    if (day) {
        return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
            .format(new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
    }
    const month = YEAR_MONTH.exec(value);
    if (month) {
        return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' })
            .format(new Date(Number(month[1]), Number(month[2]) - 1, 1));
    }
    return value.slice(0, 4);
};

const rangeWords = (range?: Range): string => {
    const low = range?.low?.value;
    const high = range?.high?.value;
    if (low !== undefined && high !== undefined) return `${low}–${high}`;
    if (low !== undefined) return `${low} or older`;
    if (high !== undefined) return `up to ${high}`;
    return '';
};

/** Who the record is about: the relationship first ("Mother"), then the name. */
export const relativeName = (record: FamilyMemberHistory): string =>
    sentenceCase(conceptText(record.relationship)) || record.name?.trim() || 'Family member';

const isDeceased = (record: FamilyMemberHistory): boolean =>
    record.deceasedBoolean === true
    || Boolean(record.deceasedAge || record.deceasedDate || record.deceasedRange || record.deceasedString);

const conditionCount = (record: FamilyMemberHistory): string => {
    const count = record.condition?.length ?? 0;
    return count > 0 ? `${count} condition${count === 1 ? '' : 's'}` : '';
};

/** The row: "Mother · 2 conditions · born 1954", "Father (deceased, age 71) · 3 conditions". */
export const familyHistoryRowLabel = (record: FamilyMemberHistory): string => {
    const deceasedAt = record.deceasedAge?.value;
    const who = isDeceased(record)
        ? `${relativeName(record)} (deceased${deceasedAt !== undefined ? `, age ${deceasedAt}` : ''})`
        : relativeName(record);

    const born = record.bornDate
        ? `born ${record.bornDate.slice(0, 4)}`
        : !isDeceased(record) && record.ageAge?.value !== undefined
            ? `age ${record.ageAge.value}`
            : '';

    return [who, conditionCount(record), born].filter(Boolean).join(' · ');
};

/** The line under the name: "Born March 2, 1954 · living". */
export const familyHistoryLifeLine = (record: FamilyMemberHistory): string => {
    const born = record.bornDate
        ? `Born ${longDate(record.bornDate)}`
        : record.ageAge?.value !== undefined
            ? `Age ${record.ageAge.value}`
            : rangeWords(record.ageRange) ? `Age ${rangeWords(record.ageRange)}` : '';

    let life = '';
    if (isDeceased(record)) {
        if (record.deceasedAge?.value !== undefined) life = `deceased, age ${record.deceasedAge.value}`;
        else if (record.deceasedDate) life = `deceased ${longDate(record.deceasedDate)}`;
        else if (rangeWords(record.deceasedRange)) life = `deceased, age ${rangeWords(record.deceasedRange)}`;
        else life = 'deceased';
    } else if (record.deceasedBoolean === false) {
        life = 'living';
    }

    return sentenceCase([born, life].filter(Boolean).join(' · '));
};

/** Why the record exists, in the words it was recorded with. */
export const familyHistoryReasons = (record: FamilyMemberHistory): string[] => [
    ...(record.reasonCode ?? []).map(conceptText),
    ...(record.reasonReference ?? []).map((reference) => reference.display?.trim() ?? ''),
].filter(Boolean);

export const noteTexts = (notes?: Annotation[]): string[] =>
    (notes ?? []).map((note) => note.text?.trim() ?? '').filter(Boolean);

export const conditionName = (condition: FamilyMemberHistoryCondition): string =>
    sentenceCase(conceptText(condition.code)) || 'Condition not named';

/** When it started: "Age 52", "Age 40–50", or the words or dates recorded. */
export const conditionOnset = (condition: FamilyMemberHistoryCondition): string => {
    if (condition.onsetAge?.value !== undefined) return `Age ${condition.onsetAge.value}`;
    if (rangeWords(condition.onsetRange)) return `Age ${rangeWords(condition.onsetRange)}`;
    if (condition.onsetString?.trim()) return condition.onsetString.trim();
    const start = longDate(condition.onsetPeriod?.start);
    const end = longDate(condition.onsetPeriod?.end);
    if (start && end) return `${start} to ${end}`;
    return start || end;
};

export const conditionOutcome = (condition: FamilyMemberHistoryCondition): string =>
    sentenceCase(conceptText(condition.outcome));
