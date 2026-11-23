import type { EntrySource } from '../../utils/ownEntryBody';

const ORDINARY_CHANGE = 'Changing this record without choosing a source may prevent it being shared.';

/**
 * Where a clinician's entry came from, as they state it. Nothing is chosen for them: an unanswered question keeps the
 * ordinary save, which records no authorship.
 */
export const OwnEntryQuestion = ({ name, value, onChange, editing, disabled, unansweredNote = ORDINARY_CHANGE }: {
    name: string;
    value: EntrySource | undefined;
    onChange: (value: EntrySource) => void;
    editing: boolean;
    disabled?: boolean;
    /** What saving an edit without an answer does, where the record type says more. */
    unansweredNote?: string;
}) => (
    <fieldset className="mb-4 rounded-md border border-border p-3" data-testid={name}>
        <legend className="px-1 text-sm font-semibold">{editing ? 'Where did the new information come from?' : 'Where did this information come from?'}</legend>
        <div className="mt-1 grid gap-2">
            {(['my-own-entry', 'from-elsewhere'] as const).map((option) => (
                <label key={option} className="flex items-center gap-2 text-sm">
                    <input type="radio" name={name} value={option} checked={value === option}
                           onChange={() => onChange(option)} disabled={disabled}/>
                    {option === 'my-own-entry'
                        ? 'My own work at this practice'
                        : 'Information from another record or person'}
                </label>
            ))}
        </div>
        {editing && value === undefined && unansweredNote && <p className="mt-1 text-xs text-muted-foreground">{unansweredNote}</p>}
    </fieldset>
);
