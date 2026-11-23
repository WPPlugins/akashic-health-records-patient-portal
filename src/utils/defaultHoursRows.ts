import { DEFAULT_WORKDAY_END, DEFAULT_WORKDAY_START } from './scheduleDefaultWorkweek';

// New hours rows open 09:00-17:00, keyed the way the form's serializer reads them.
export const defaultHoursRows = (
    days: { code: string }[],
    startKey: string = 'availableStartTime',
    endKey: string = 'availableEndTime',
) =>
    days.map((day) => ({
        available: false,
        daysOfWeek: [day.code],
        allDay: false,
        [startKey]: DEFAULT_WORKDAY_START,
        [endKey]: DEFAULT_WORKDAY_END,
    }));
