import { useMemo, useState } from 'react';
import { CustomSelectControl } from '../../../components/ui/custom-select-control';
import type { CustomSelectOption } from '../../../components/ui/custom-select-control';
import SearchSelect from '../../../components/SearchSelect/SearchSelect';
import type { PractitionerComboOption } from './PractitionerCombobox';

const ALL_PRACTITIONERS_KEY = 'all-practitioners';
const MAX_MATCHES = 10;

/** Practitioners whose name holds every typed word, in name order; nothing until something is typed. */
export const practitionerNameMatches = (options: readonly PractitionerComboOption[], query: string) => {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return [];
    return options
        .filter((option) => terms.every((term) => option.name.toLocaleLowerCase().includes(term)))
        .sort((left, right) => left.name.localeCompare(right.name))
        .slice(0, MAX_MATCHES);
};

interface DeskPractitionerFilterProps {
    options: PractitionerComboOption[];
    selectedKey: string | undefined;
    onSelect: (key: string | undefined) => void;
}

/** The receptionist deck's pair: a Practitioner select, and a name search that picks from it. */
const DeskPractitionerFilter = ({ options, selectedKey, onSelect }: DeskPractitionerFilterProps) => {
    const [query, setQuery] = useState('');

    const selectOptions = useMemo<CustomSelectOption[]>(
        () => [
            { key: ALL_PRACTITIONERS_KEY, name: 'All practitioners' },
            ...options.map((option) => ({ key: option.key, name: option.name })),
        ],
        [options],
    );
    const matches = useMemo(
        () => practitionerNameMatches(options, query).map((option) => ({ value: option.key, label: option.name })),
        [options, query],
    );

    return (
        <>
            <div className="ahr-appointments-practitioner-filter">
                <CustomSelectControl
                    label="Practitioner"
                    options={selectOptions}
                    value={selectedKey ?? ALL_PRACTITIONERS_KEY}
                    onChange={({ selectedItem }: { selectedItem: CustomSelectOption }) =>
                        onSelect(selectedItem.key === ALL_PRACTITIONERS_KEY ? undefined : selectedItem.key)}
                />
            </div>
            <div className="ahr-appointments-practitioner-search">
                <SearchSelect
                    value={query}
                    options={matches}
                    placeholder="Search practitioners by name…"
                    ariaLabel="Search practitioners by name"
                    noResultsText="No matching practitioners found."
                    onValueChange={setQuery}
                    onSelect={(option) => {
                        onSelect(option.value);
                        setQuery('');
                    }}
                />
            </div>
        </>
    );
};

export default DeskPractitionerFilter;
