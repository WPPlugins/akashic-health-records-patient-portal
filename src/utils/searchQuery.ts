// The SNOMED terminology server rejects shorter term searches (HAPI-0389).
export const MIN_SNOMED_SEARCH_CHARS = 3;
export const MIN_RECORD_SEARCH_LENGTH = 2;

export const minimumSearchHint = (minimum: number, unit: 'characters' | 'letters' = 'characters'): string =>
    `Type at least ${minimum} ${minimum === 1 ? unit.slice(0, -1) : unit} to search`;
