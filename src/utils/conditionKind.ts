import type { Condition } from 'fhir/r4';

// FHIR's condition categories in words a patient reads.
const KIND_WORDS: Record<string, string> = {
    'problem-list-item': 'On the problem list',
    'encounter-diagnosis': 'Diagnosed at a visit',
    'health-concern': 'Health concern',
};

export const conditionCategoryWords = (code: string | undefined): string | undefined =>
    code && Object.prototype.hasOwnProperty.call(KIND_WORDS, code) ? KIND_WORDS[code] : undefined;

export const conditionKindWords = (
    condition: Pick<Condition, 'category'>,
    wordsForCode = conditionCategoryWords,
): string | undefined => {
    for (const category of condition.category ?? []) {
        for (const coding of category.coding ?? []) {
            const words = wordsForCode(coding.code);
            if (words) return words;
        }
    }
    return undefined;
};

/**
 * What tells this condition apart from another of the same name that is not an exact copy (a problem-list entry and
 * the visit diagnosis behind it): its kind, only when such a twin exists, so other rows stay as they were.
 */
export const twinKindWords = (condition: Condition, all: readonly Condition[], nameOf: (condition: Condition) => string | undefined): string | undefined => {
    const name = nameOf(condition);
    const twin = name && all.some((other) => other !== condition && other.id !== condition.id && nameOf(other) === name);
    return twin ? conditionKindWords(condition) : undefined;
};
