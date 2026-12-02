import { useId } from 'react';
import { Input } from '../ui/input';

export const matchesRecordName = (query: string, ...names: Array<string | undefined>): boolean => {
    const name = names.filter(Boolean).join(' ').toLocaleLowerCase();
    return query.trim().toLocaleLowerCase().split(/\s+/).every(word => name.includes(word));
};

export function RecordNameFilter({ label, value, onChange }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
}) {
    const id = useId();
    return (
        <div className="w-full max-w-sm space-y-1">
            <label htmlFor={id} className="text-sm font-medium">{label}</label>
            <Input id={id} type="search" value={value} onChange={event => onChange(event.target.value)} />
        </div>
    );
}
