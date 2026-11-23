const CBC_NAME = /\b(?:cbc|complete\s+blood\s+(?:cell\s+)?count)\b/i;
const CBC_PANEL_ALIAS = /^(?:short\s+blood\s+count|hemogram\b.*?)\s+panel\b/i;

/** NIH also returns short blood count and hemogram panels for CBC searches. */
export function cbcFallbackMatches<T extends { display?: string }>(query: string, results: T[]): T[] {
    if (!CBC_NAME.test(query)) return results;
    return results.filter(({ display = '' }) => CBC_NAME.test(display) || CBC_PANEL_ALIAS.test(display));
}
