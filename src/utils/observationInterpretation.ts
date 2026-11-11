import type { IValueSet } from '../services/ValueSetService';

// Codes that start with an underscore are group names, and some codes share a name (two "Carrier"s),
// so a clinician picks from one entry per name.
export const pickableInterpretations = (entries: IValueSet[]): IValueSet[] => {
    const seen = new Set<string>();
    return entries.filter((entry) => {
        if (entry.code?.startsWith('_')) return false;
        const name = entry.display?.trim().toLowerCase();
        if (!name) return true;
        if (seen.has(name)) return false;
        seen.add(name);
        return true;
    });
};
