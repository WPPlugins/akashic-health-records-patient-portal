import { Link } from 'react-router-dom';
import type { SummaryRow } from '../../utils/patientHealthSummary';
import './ConditionRecordLinks.css';

interface ConditionRecordLinksProps {
    records: SummaryRow[];
    onAbout?: (conditionId: string, name: string) => void;
}

export const ConditionRecordLinks = ({ records, onAbout }: ConditionRecordLinksProps) => (
    <details className="condition-record-links">
        <summary>{records.length} records</summary>
        <ul className="space-y-2">
            {records.map((record, index) => {
                const label = `Record ${index + 1}${record.detail ? ': ' + record.detail : ''}`;
                return <li key={record.id || index}>
                    {onAbout && record.id ? (
                        <button type="button" className="ak-link condition-record-links__link" onClick={() => onAbout(record.id, record.title)}>{label}</button>
                    ) : record.to ? (
                        <Link className="ak-link ahr-link-panel condition-record-links__link" to={record.to}>{label}</Link>
                    ) : label}
                </li>;
            })}
        </ul>
    </details>
);
