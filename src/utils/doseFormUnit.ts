import type { IValueSet } from '../services/ValueSetService';

const UCUM = 'http://unitsofmeasure.org';

// The product names its dose form ("amoxicillin 50 MG Oral Tablet"), which is the unit a supply is counted in.
const FORMS: Array<[RegExp, IValueSet]> = [
    [/\btablets?\b/i, { system: UCUM, code: '{tbl}', display: 'tablets' }],
    [/\bcapsules?\b/i, { system: UCUM, code: '{Capsule}', display: 'Capsule' }],
    [/\b(solution|suspension|syrup|elixir|liquid)\b/i, { system: UCUM, code: 'mL', display: 'milliliter' }],
];

export const doseFormUnit = (productName: string | undefined): IValueSet | undefined =>
    productName ? FORMS.find(([form]) => form.test(productName))?.[1] : undefined;

// A coded field holds one pick or a list of picks, each a value-set option or a CodeableConcept.
export const pickedName = (value: unknown): string | undefined => {
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === 'string') return first || undefined;
    if (!first || typeof first !== 'object') return undefined;
    const pick = first as { display?: unknown; text?: unknown; coding?: Array<{ display?: unknown }> };
    const name = pick.display ?? pick.text ?? pick.coding?.[0]?.display;
    return typeof name === 'string' && name ? name : undefined;
};
