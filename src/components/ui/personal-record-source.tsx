import './personal-record-source.css';
import { personalSourceMarkers as markers } from '../../utils/personalRecordSource';
import { createdAtOrganization } from '../../utils/createdAtOrganization';
import { formatDate, formatDateTime } from '../../utils/dateUtils';
import { statusLabel } from '../../utils/fhirStatusVocabulary';
import { isPlaceholderDate } from '../../utils/placeholderDate';
import { useSubjectBirthDate } from '../../services/PatientService';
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
// A person or place by name only. An identifier or address is never shown in its place, and none is invented.
const reference = (value: unknown) => text(object(value)?.display);
// The other system's status in plain words: ours where we have them, else its own code spelled out ("on-hold" -> "On hold").
const statusWords = (value: string) => statusLabel(value) ?? (value.charAt(0).toUpperCase() + value.slice(1)).replace(/-/g, ' ');
const AUTHOR_WORDS: Record<string, string> = { requester: 'Ordered by', recorder: 'Recorded by', asserter: 'Reported by', informationSource: 'Reported by', performer: 'Done by' };
const DATE_WORDS: Record<string, string> = { authoredOn: 'Ordered', recordedDate: 'Recorded', issued: 'Issued', effectiveDateTime: 'Date', occurrenceDateTime: 'Date', performedDateTime: 'Done', onsetDateTime: 'Started' };
const whenWords = (value: string) => value.includes('T') ? formatDateTime(value) : formatDate(value);
export const PersonalRecordSource = ({ resource, className }: { resource?: unknown; className?: string }) => {
    const row = object(resource), details = source(resource);
    // A practice import keeps its copy with the practice records, so only who added it is said here.
    const addedBy = markers(resource).length ? undefined : createdAtOrganization(resource as Parameters<typeof createdAtOrganization>[0]).name;
    const practiceImport = !markers(resource).length;
    const birthDate = useSubjectBirthDate(resource);
    const authors = ['requester', 'recorder', 'asserter', 'informationSource', 'performer'].flatMap(name => {
        const value = row?.[name];
        return (Array.isArray(value) ? value : [value]).flatMap(value => {
            const label = reference(object(value)?.actor ?? value);
            return label ? [AUTHOR_WORDS[name] + ' ' + label] : [];
        });
    });
    const dates = ['authoredOn', 'recordedDate', 'issued', 'effectiveDateTime', 'occurrenceDateTime', 'performedDateTime', 'onsetDateTime'].flatMap(name => {
        const value = text(row?.[name]);
        if (!value) return [];
        return [DATE_WORDS[name] + ': ' + (isPlaceholderDate(value, birthDate) ? 'not given' : whenWords(value))];
    });
    return <span className={'ak-org-line personal-record-source' + (className ? ' ' + className : '')}>
        <span>Brought in from another health system</span>
        {practiceImport ? addedBy && <span>Added by {addedBy}</span> : details ? <>
            <span>Copied on {formatDateTime(details.at)}</span>
            <span>A copy of what was sent is kept.</span>
        </> : <span>Some details about where this came from are missing. The copy we kept is still available.</span>}
        {text(row?.status) && <span>Status at the other health system: {statusWords(text(row?.status) as string)}</span>}
        {dates.map((value, index) => <span key={index}>{value}</span>)}
        {authors.map((value, index) => <span key={index}>{value}</span>)}
        {row?.resourceType === 'MedicationRequest' && <span>This prescription came from another health system. It is not a new order.</span>}
    </span>;
};
