/**
 * Where a reader of a profile's history can see working-hours changes: the Schedules button they have, or who to ask.
 * At own scope Schedules offers only Manage My Schedule and no staff picker; practice-wide, everyone, the reader
 * included, is chosen by name and opened with Manage Schedule.
 */
export const hoursHistoryNote = (mayManageSchedules: boolean, onlyOwnSchedules: boolean, ownProfile: boolean): string => {
    const steps = !mayManageSchedules || (onlyOwnSchedules && !ownProfile)
        ? undefined
        : onlyOwnSchedules
            ? 'go to Schedules and choose Manage My Schedule'
            : `go to Schedules, choose ${ownProfile ? 'your name' : 'this person'} and choose Manage Schedule`;
    return 'Changes to working hours are not listed here. ' + (steps
        ? `To see them, ${steps}, then choose Show changes on a period.`
        : 'Ask your practice administrator if you need to see them.');
};
