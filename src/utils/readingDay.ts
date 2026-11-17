import { formatDate } from './dateUtils';
import type { ReadingMember, RecordEvent } from './patientRecordStream';

export const READINGS_DAY_PATH = '/dashboard/patient/diagnostics/observations';
export const readingsDayQuery = (day: string, readings: readonly { id?: string }[]): string =>
    new URLSearchParams({ day, ids: readings.map((reading) => reading.id).filter(Boolean).join(',') }).toString();

export const readingDay = (key: string, members: ReadingMember[]): RecordEvent => {
    const [day, answers] = key.split('/');
    const noun = answers ? 'questionnaire answer' : members.every((member) => member.laboratory) ? 'test result' : 'reading';
    const names = [...new Set(members.map((member) => member.name).filter((name): name is string => Boolean(name)))];
    const practices = new Set(members.map((member) => member.organizationId));
    const onePractice = practices.size === 1 && members[0].organizationId ? members[0] : undefined;
    return {
        id: `readings/${key}`,
        kind: 'readings',
        when: members.map((member) => member.when).sort().pop(),
        lead: '',
        title: `${members.length} ${members.length === 1 ? noun : `${noun}s`} on ${formatDate(day)}`,
        detail: names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ') || undefined,
        ...(onePractice ? { organizationId: onePractice.organizationId, organizationName: onePractice.organizationName } : {}),
        members,
        memberIds: members.map((member) => member.id),
        alsoMatches: names,
        to: `${READINGS_DAY_PATH}?${readingsDayQuery(day, members)}`,
    };
};

export const testResultEvents = (events: readonly RecordEvent[]): RecordEvent[] => events.flatMap((event) => {
    if (event.kind === 'results') return [event];
    if (event.kind !== 'readings') return [];
    const laboratory = event.members?.filter((member) => member.laboratory) ?? [];
    return laboratory.length ? [readingDay(event.id.slice('readings/'.length), laboratory)] : [];
});
