import type { PractitionerRoleAvailableTime } from 'fhir/r4';
import { addCalendarDays, dayOfWeekOf } from './practiceTimezone';

const dayMap: Record<string, string> = {
    sun: 'Sun', mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat',
};
const dayCodes = Object.keys(dayMap);

export const formatScheduleTime = (t?: string): string => {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const period = h >= 12 ? 'PM' : 'AM';
    return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${period}`;
};

/** Hours are the site's wall time. An optional range contains inclusive dates on the site's calendar. */
export const formatScheduleHours = (
    availableTime: PractitionerRoleAvailableTime[] | undefined,
    siteClock?: string | null,
    range?: { start: string; end: string },
): string => {
    const includedDays = new Set<string>();
    if (range) {
        if (range.start > range.end) return '';
        // A week covers every weekday regardless of how long the block runs.
        let date = range.start;
        for (let i = 0; i < 7 && date <= range.end; i += 1) {
            includedDays.add(dayCodes[dayOfWeekOf(date)]);
            date = addCalendarDays(date, 1);
        }
    }

    const available = (availableTime ?? []).filter(
        (t) => t.allDay || (t.availableStartTime && t.availableEndTime),
    );
    if (!available.length) return 'No availability set';

    // One entry per day with its own time range, e.g. "Mon 9:00 AM-5:00 PM, Wed 9:00 AM-5:00 PM".
    const parts: string[] = [];
    for (const t of available) {
        const timeRange = t.allDay
            ? 'All day'
            : `${formatScheduleTime(t.availableStartTime)}–${formatScheduleTime(t.availableEndTime)}${siteClock ? ' ' + siteClock : ''}`;
        for (const day of t.daysOfWeek ?? []) {
            if (range && !includedDays.has(day)) continue;
            parts.push(`${dayMap[day] ?? day} ${timeRange}`);
        }
    }
    if (parts.length) return parts.join(', ');
    return range ? '' : 'No availability set';
};
