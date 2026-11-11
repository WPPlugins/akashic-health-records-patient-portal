import './personal-record-source.css';
import { personalSourceMarkers as markers } from '../../utils/personalRecordSource';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
export { hasPersonalRecordSource } from '../../utils/personalRecordSource';
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const entries = (value: unknown) => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value : undefined;
const source = (resource: unknown) => {
    const found = markers(resource);
    if (found.length !== 1) return undefined;
    const values = entries(object(found[0])?.extension);
    const field = (name: string) => {
        const matches = values.filter(value => object(value)?.url === name);
        if (matches.length !== 1) return undefined;
        const row = object(matches[0]);
        return text(row?.valueString ?? row?.valueUri ?? row?.valueDateTime);
    };
    const item = field('source'), edition = field('source-edition'), version = field('original-version'), sha256 = field('original-sha256'), at = field('retrieved-at');
    if (!item || !/^https:\/\/[^\s?#]+$/.test(item) || !edition || !version || version === 'null' || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)
        || !at || !Number.isFinite(Date.parse(at)) || !field('operation') || !field('acceptance') || !field('mapping')) return undefined;
    return { item, edition, version, sha256, at };
};
const reference = (value: unknown) => {
    const row = object(value), identifier = object(row?.identifier);
    return text(row?.display) ?? text(identifier?.value) ?? text(row?.reference);
};
const AUTHOR_WORDS: Record<string, string> = { requester: 'Ordered by', recorder: 'Recorded by', asserter: 'Reported by', informationSource: 'Reported by', performer: 'Done by' };
const DATE_WORDS: Record<string, string> = { authoredOn: 'Ordered', recordedDate: 'Recorded', issued: 'Issued', effectiveDateTime: 'Date', occurrenceDateTime: 'Date', performedDateTime: 'Done', onsetDateTime: 'Started' };
const whenWords = (value: string) => value.includes('T') ? formatDateTime(value) : formatDate(value);
export const PersonalRecordSource = ({ resource, className }: { resource?: unknown; className?: string }) => {
    const row = object(resource), details = source(resource);
    const authors = ['requester', 'recorder', 'asserter', 'informationSource', 'performer'].flatMap(name => {
        const value = row?.[name];
        return (Array.isArray(value) ? value : [value]).flatMap(value => {
            const label = reference(object(value)?.actor ?? value);
            return label ? [AUTHOR_WORDS[name] + ' ' + label] : [];
        });
    });
    const dates = ['authoredOn', 'recordedDate', 'issued', 'effectiveDateTime', 'occurrenceDateTime', 'performedDateTime', 'onsetDateTime'].flatMap(name => {
        const value = text(row?.[name]); return value ? [DATE_WORDS[name] + ': ' + whenWords(value)] : [];
    });
    return <span className={'ak-org-line personal-record-source' + (className ? ' ' + className : '')}>
        <span>Brought in from another health system</span>
        {details ? <>
            <span>Copied on {formatDateTime(details.at)}</span>
            <span>A copy of what was sent is kept.</span>
        </> : <span>Some details about where this came from are missing. The copy we kept is still available.</span>}
        {text(row?.status) && <span>Status at the other health system: {text(row?.status)}</span>}
        {dates.map((value, index) => <span key={index}>{value}</span>)}
        {authors.map((value, index) => <span key={index}>{value}</span>)}
        {row?.resourceType === 'MedicationRequest' && <span>This prescription came from another health system. It is not a new order.</span>}
    </span>;
};
