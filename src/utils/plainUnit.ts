// Records carry units as UCUM codes ("mm[Hg]", "[degF]"); a person reads the common unit. Stored values never change:
// this is display only, and a unit not listed here is shown as recorded.
const DEGREE = String.fromCharCode(176);
const SQUARED = String.fromCharCode(178);
const CUBED = String.fromCharCode(179);
const MICRO = String.fromCharCode(181);
// Cell counts are sent as powers of ten ("10*3/uL"), with micro as "u" or the micro sign.
const COUNT_WORDS: Record<string, string> = { '10*3': 'thousand', '10*6': 'million', '10*9': 'billion', '10*12': 'trillion' };
const COUNT_UNITS = Object.fromEntries(Object.entries(COUNT_WORDS).flatMap(([power, word]) => [
    ['uL', MICRO + 'L'], [MICRO + 'L', MICRO + 'L'], ['mL', 'mL'], ['L', 'L'], ['mm3', 'mm' + CUBED],
].map(([per, shown]) => [power + '/' + per, word + ' per ' + shown])));
const PLAIN_UNITS: Record<string, string> = {
    'mm[Hg]': 'mmHg',
    '[degF]': DEGREE + 'F',
    'Cel': DEGREE + 'C',
    '[lb_av]': 'lb',
    '[oz_av]': 'oz',
    '[in_i]': 'in',
    '[ft_i]': 'ft',
    'kg/m2': 'kg/m' + SQUARED,
    '{beats}/min': 'beats/min',
    '{breaths}/min': 'breaths/min',
    '{PackYears}': 'pack-years',
    '{pack-years}': 'pack-years',
    'Years Used': 'years',
    'Packs/Day': 'packs per day',
    'packs/day': 'packs per day',
    '[iU]/L': 'IU/L',
    '[IU]/L': 'IU/L',
    '[iU]': 'IU',
    '[IU]': 'IU',
    ...COUNT_UNITS,
    'ug/dL': MICRO + 'g/dL',
    'ug/L': MICRO + 'g/L',
    'ug/mL': MICRO + 'g/mL',
    'umol/L': MICRO + 'mol/L',
    'uL': MICRO + 'L',
    'u[IU]/mL': MICRO + 'IU/mL',
    'u[iU]/mL': MICRO + 'IU/mL',
    'mL/min/{1.73_m2}': 'mL/min/1.73 m' + SQUARED,
    'meq/L': 'mEq/L',
};

// Worded only when nothing better was sent: a recorded "Beats / minute" is kept over these.
const BARE_UNITS: Record<string, string> = { '/min': 'per minute', a: 'years' };

// Own keys only: a saved unit such as "constructor" must not find an Object built-in.
const listed = (units: Record<string, string>, unit: string): string | undefined =>
    Object.prototype.hasOwnProperty.call(units, unit) ? units[unit] : undefined;

/** A unit in the words people use, or the unit as recorded when it is not one of the coded forms above. */
export const plainUnit = (unit: string | undefined): string => {
    const recorded = unit?.trim() ?? '';
    return listed(PLAIN_UNITS, recorded) ?? listed(BARE_UNITS, recorded) ?? recorded;
};

/**
 * The unit to show for a quantity. A code with a common short form wins over spelled-out words
 * ("millimeter of mercury", "kilogram / (meter ^ 2)"); otherwise the human unit, else the code.
 */
export const shownUnit = (quantity: { unit?: string; code?: string } | undefined): string => {
    const code = quantity?.code?.trim() ?? '';
    const coded = listed(PLAIN_UNITS, code);
    if (coded) return coded;
    return plainUnit(quantity?.unit?.trim() || code);
};
