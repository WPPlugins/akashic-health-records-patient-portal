// The saved visit label already starts with "Visit" when the visit has no type, and older labels spell a
// same-day visit as a range; name the visit once and give one date.
export const visitLine = (display: string): string => {
    const text = display.replace(/\((.+) - \1\)$/, '($1)');
    return /^Visit\b/.test(text) ? text : `Visit: ${text}`;
};
