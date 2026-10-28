import { useEffect, useState } from 'react';
import { Controller, useFormContext } from 'react-hook-form';
import { SelectControl } from '../ui/select-control';
import { TextControl } from '../ui/text-control';
import { Spinner } from '../ui/spinner';
import { DismissibleAlert } from '../ui/dismissible-alert';
import type { IValueSet } from '../../services';
import {
    isCodedServiceType, MIN_SNOMED_SEARCH_CHARS, usePracticeServiceCategories, useScopedServiceTypeSearch,
} from './useScopedServiceTypeSearch';

const NOT_CODED = 'Not a coded service type. Remove it and choose one from the search.';
const MUST_BE_CODED = 'Choose each service type from the search: a type without a SNOMED code cannot be saved.';

const sameConcept = (a: IValueSet, b: IValueSet) => a.system === b.system && a.code === b.code;

interface ServiceTypeFieldProps {
    disabled?: boolean;
}

// The full service editor's type: SNOMED concepts found by the search scoped to one of the practice's categories, the
// same search the slim editor uses. A type kept from before that is not SNOMED-coded is named, and the form is not
// sent until it is removed; the server would refuse it.
export const ServiceTypeField = ({ disabled = false }: ServiceTypeFieldProps) => {
    const { control } = useFormContext();
    const { categories, scopedCategories, loading } = usePracticeServiceCategories();
    const [categoryCode, setCategoryCode] = useState('');
    const [query, setQuery] = useState('');
    const category = categories.find((entry) => entry.code === categoryCode);
    const { results, searching } = useScopedServiceTypeSearch(category, query, disabled);

    useEffect(() => {
        if (!categoryCode && scopedCategories.length > 0) setCategoryCode(scopedCategories[0].code);
    }, [categoryCode, scopedCategories]);

    return (
        <Controller
            name="type"
            control={control}
            rules={{
                validate: (value: IValueSet[] | null | undefined) =>
                    (Array.isArray(value) && value.length > 0 && value.every(isCodedServiceType)) || MUST_BE_CODED,
            }}
            render={({ field, fieldState }) => {
                const chosen: IValueSet[] = Array.isArray(field.value) ? field.value : [];
                // Picking a type REPLACES the service's type: a recode is one choice, not an add and a separate Remove,
                // and a service the admin forgot to clear would otherwise be saved with both.
                const pick = (concept: IValueSet) => {
                    field.onChange([concept]);
                    setQuery('');
                };
                const remove = (concept: IValueSet) => field.onChange(chosen.filter((entry) => !sameConcept(entry, concept)));
                return (
                    <fieldset>
                        <legend>Service type</legend>
                        {chosen.length > 0 && (
                            <ul className="mb-2 rounded-md border">
                                {chosen.map((concept) => (
                                    <li key={(concept.system ?? '') + '|' + (concept.code ?? concept.display)}
                                        className="flex items-center justify-between gap-3 border-b px-3 py-2 last:border-b-0">
                                        <div className="min-w-0">
                                            <div className="truncate text-sm font-semibold">{concept.display || concept.code}</div>
                                            <div className="ak-field-help">
                                                {isCodedServiceType(concept) ? 'SNOMED ' + concept.code : NOT_CODED}
                                            </div>
                                        </div>
                                        <button type="button" className="btn btn-blue-ghost" disabled={disabled}
                                                aria-label={'Remove ' + (concept.display || concept.code)}
                                                onClick={() => remove(concept)}>
                                            Remove
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        <SelectControl
                            label="Category"
                            value={categoryCode}
                            options={[
                                ...(categoryCode ? [] : [{ label: loading ? 'Loading…' : 'Select a category…', value: '' }]),
                                ...scopedCategories.map((entry) => ({ label: entry.display, value: entry.code })),
                            ]}
                            onChange={(value) => {
                                setCategoryCode(value);
                                setQuery('');
                            }}
                        />
                        <TextControl
                            label="Search for a service type"
                            help={category ? 'Type how you say it, such as "new patient visit", "exam" or "consultation".' : 'Choose a category first.'}
                            value={query}
                            disabled={disabled || !category}
                            onChange={setQuery}
                        />
                        {category && query.trim().length > 0 && query.trim().length < MIN_SNOMED_SEARCH_CHARS && (
                            <div className="mt-2 text-sm text-muted-foreground">
                                Type at least {MIN_SNOMED_SEARCH_CHARS} characters to search.
                            </div>
                        )}
                        {searching && (
                            <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                                <Spinner /> Searching…
                            </div>
                        )}
                        {!searching && results.length > 0 && (
                            <ul className="mt-1 max-h-48 overflow-y-auto rounded-md border">
                                {results.map((result) => (
                                    <li key={result.code}>
                                        <button type="button" disabled={disabled}
                                                className="flex w-full items-center justify-between gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted"
                                                onClick={() => pick(result)}>
                                            <span className="truncate">{result.display}</span>
                                            <span className="shrink-0 text-xs text-muted-foreground">SNOMED {result.code}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                        {fieldState.error && (
                            <DismissibleAlert status="error">{fieldState.error.message || MUST_BE_CODED}</DismissibleAlert>
                        )}
                    </fieldset>
                );
            }}
        />
    );
};

export default ServiceTypeField;
