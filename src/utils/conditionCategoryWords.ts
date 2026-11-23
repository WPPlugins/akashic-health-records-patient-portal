import type { IValueSet } from '../services/ValueSetService';

// Plain names for the condition kinds people pick from. The stored code and system stay as they are.
const CONDITION_CATEGORY_WORDS: Record<string, string> = {
    'problem-list-item': 'Problem list',
    'health-concern': 'Health concern',
    'encounter-diagnosis': 'Visit diagnosis',
    sdoh: 'Social needs, such as housing, food or money',
    'functional-status': 'Ability to do daily tasks',
    'disability-status': 'Disability',
    'cognitive-status': 'Memory and thinking',
    'treatment-intervention-preference': 'Treatment preferences',
    'care-experience-preference': 'Care preferences',
};

// Only HL7 and US Core kinds; the same code from another source may mean something else.
const isStandard = (system?: string) => /^http:\/\/(terminology\.)?hl7\.org\//.test(system ?? '');

export const plainConditionCategories = (options: IValueSet[]): IValueSet[] =>
    options.map((option) => ({
        ...option,
        display: (isStandard(option.system) && CONDITION_CATEGORY_WORDS[option.code]) || option.display,
    }));
