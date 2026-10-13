const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// Parse a FHIR date/datetime string. Date-only values (FHIR `date`, e.g. birthDate "1967-11-20")
// are parsed as LOCAL midnight so they render on the same calendar day in any timezone -
// `new Date("YYYY-MM-DD")` parses as UTC and shifts a day west of UTC. Datetime strings (with a
// time and/or zone) keep their explicit instant.
const parseFhirDate = (dateString: string): Date => {
    const match = DATE_ONLY_PATTERN.exec(dateString);
    if (match) {
        return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    }
    return new Date(dateString);
};

export const formatDate = (dateString: string | undefined): string => {
    if (!dateString) return '';

    try {
        const date = parseFhirDate(dateString);
        return new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        }).format(date);
    } catch (error) {
        console.error('Error formatting date:', error);
        return dateString;
    }
};

/**
 * Month and day, no year - "Jul 14".
 *
 * For lists where every entry is recent and the year is the same on all of them, so printing it four
 * times a row is noise the reader has to skip. Shares `parseFhirDate` with `formatDate` deliberately:
 * the date-only-is-local-midnight rule above is easy to get wrong twice, and a second copy is how one
 * surface ends up a day out from another.
 */
export const formatShortDate = (dateString: string | undefined): string => {
    if (!dateString) return '';

    try {
        return new Intl.DateTimeFormat('en-US', {
            month: 'short',
            day: 'numeric',
        }).format(parseFhirDate(dateString));
    } catch (error) {
        console.error('Error formatting date:', error);
        return dateString;
    }
};

/** The month written out - "March 4, 1978". A value that is not a date is shown as stored. */
export const formatLongDate = (dateString: string | undefined): string => {
    if (!dateString) return '';

    const date = parseFhirDate(dateString);
    return Number.isNaN(date.getTime())
        ? dateString
        : new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(date);
};

/** Month and year - "March 2026". An invalid date gives '' rather than "Invalid Date". */
export const formatMonthYear = (dateString: string | undefined): string => {
    if (!dateString) return '';

    const date = parseFhirDate(dateString);
    return Number.isNaN(date.getTime())
        ? ''
        : new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(date);
};

/** The time of day with its zone - "9:00 AM CDT". A value that is not a date is shown as stored. */
export const formatTimeOfDay = (dateString: string | undefined): string => {
    if (!dateString) return '';

    const date = parseFhirDate(dateString);
    return Number.isNaN(date.getTime())
        ? dateString
        : new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(date);
};

export const formatDateTime =(dateString: string | undefined): string => {
    if (!dateString) return '';

    try {
        const date = parseFhirDate(dateString);
        return new Intl.DateTimeFormat('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZoneName: 'short'
        }).format(date);
    } catch (error) {
        console.error('Error formatting date:', error);
        return dateString;
    }
};

export const calculateAge = (birthDate: string): number | null => {
    if (!birthDate) return null;

    try {
        const birth = parseFhirDate(birthDate);
        const today = new Date();

        let age = today.getFullYear() - birth.getFullYear();
        const monthDiff = today.getMonth() - birth.getMonth();

        if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
            age--;
        }

        return age;
    } catch (error) {
        console.error('Error calculating age:', error);
        return null;
    }
};

/**
 * How an age is written when it stands on its own.
 *
 * Spencer, reviewing the receptionist decks 2026-08-25: *"the same fact is spelled two ways, one
 * click apart"* - the patients list said `47 years old` and the quick view one click into it said
 * `42 yrs`.
 *
 * THE DEFECT WAS NOT THE WORDING, IT WAS THAT NOTHING DECIDED IT. Three surfaces each built the
 * string themselves, so there was no place where a reader could see that a choice had been made, and
 * no way for the next surface to inherit it. A shared function is the fix; which wording it holds is
 * almost incidental.
 *
 * `years old` over `yrs` because it is what two of the three already said, and because a subline
 * reading `47 yrs - Male - (319) 555-0142` is already dense with abbreviation - the six characters buy
 * nothing a receptionist scanning a list needs.
 *
 * Not for the parenthetical after a birth date, which is a different context and is ALSO spelled two
 * ways today (`13 Aug 1979 (47)` on the profile card, `(47 years)` on the patient info card). That pair
 * wants settling too; it is not this one.
 */
export const patientAgeLabel = (age: number | null | undefined): string | null =>
    age == null ? null : `${age} years old`;

export const toLocalDateTimeInput = (date: Date): string => {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/**
 * The day, then the month written out, then the year - "5 September 2026". Hardcodes en-GB's
 * ordering: 'en-US' renders month first for the same options, and the practice's setup, BAA and
 * account surfaces settled on the deck's day-first reading instead.
 */
export const formatDayMonthYear = (dateString: string | undefined): string => {
    if (!dateString) return '';

    const date = parseFhirDate(dateString);
    return Number.isNaN(date.getTime())
        ? dateString
        : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
};

export const formatDateRange = (startDate?: string, endDate?: string): string => {
    if (!startDate && !endDate) return '';

    const formattedStart = startDate ? formatDate(startDate) : '';
    const formattedEnd = endDate ? formatDate(endDate) : '';

    if (formattedStart && formattedEnd) {
        return `${formattedStart} - ${formattedEnd}`;
    }

    if (formattedStart) {
        return `From ${formattedStart}`;
    }

    return `Until ${formattedEnd}`;
};
