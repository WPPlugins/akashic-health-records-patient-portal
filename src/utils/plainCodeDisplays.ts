import type { IValueSet } from '../services';

// Coded choices read in the words a clinician uses; the stored code does not change.
export const withPlainDisplays = (options: IValueSet[], displays: Readonly<Record<string, string>>): IValueSet[] =>
    options.map((option) => (displays[option.code] ? { ...option, display: displays[option.code]! } : option));

export const PRESCRIPTION_INTENT_WORDS: Readonly<Record<string, string>> = {
    proposal: 'Suggested', plan: 'Planned', directive: "Patient's own instruction", order: 'Prescription',
    'original-order': 'Original prescription', 'reflex-order': 'Automatic follow-up', 'filler-order': "Pharmacy's order",
    'instance-order': 'Single dose', option: 'Option',
};

export const DOCUMENT_RECORD_STATUS_WORDS: Readonly<Record<string, string>> = {
    current: 'Current', superseded: 'Replaced', 'entered-in-error': 'Added by mistake',
};

export const DOCUMENT_REVIEW_WORDS: Readonly<Record<string, string>> = {
    preliminary: 'Draft', final: 'Final', amended: 'Amended', 'entered-in-error': 'Added by mistake',
};
