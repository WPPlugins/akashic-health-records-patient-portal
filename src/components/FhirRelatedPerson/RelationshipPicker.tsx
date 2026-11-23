import { useId, useState } from 'react';
import { Command } from 'cmdk';
import { ChevronDown } from 'lucide-react';
import type { IValueSet } from '../../services';
import { Button, buttonVariants } from '../ui/button';
import { Field, FieldLabel } from '../ui/field';
import { Input } from '../ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { relationshipType } from './FhirRelations';

const COMMON_CODES = new Set([
  'HUSB', 'WIFE', 'DOMPART', 'MTH', 'FTH', 'DAU', 'SON', 'NSIS', 'BRO', 'FRND', 'C',
]);
const searchText = (value: string) => value.toLowerCase().replace(/[\s-]+/g, '');
const relationships = relationshipType.flatMap(({ label, items }) => items.map(relationship => ({
  relationship,
  search: [relationship.display, label, label === 'Mother' || label === 'Father' ? 'Parent' : ''].map(searchText),
})));

type RelationshipPickerProps = {
  value: readonly IValueSet[] | undefined;
  onChange: (value: IValueSet[]) => void;
  disabled: boolean;
};

export function RelationshipPicker({ value, onChange, disabled }: RelationshipPickerProps) {
  const triggerId = useId();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const selected = value ?? [];
  const selectedCodes = new Set(selected.map(item => item.code));
  const needle = searchText(query);
  const choices = relationships.filter(({ relationship, search }) =>
    !selectedCodes.has(relationship.code)
    && (needle ? search.some(text => text.includes(needle)) : showAll || COMMON_CODES.has(relationship.code)),
  );

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) {
      setQuery('');
      setShowAll(false);
    }
  };

  return (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={triggerId}>Relationship</FieldLabel>
      <Popover open={open && !disabled} onOpenChange={changeOpen}>
        <PopoverTrigger id={triggerId} disabled={disabled} aria-label="Add relationship"
          className={buttonVariants({ variant: 'outline', size: 'lg', className: 'justify-between px-3' })}>
          Add relationship
          <ChevronDown aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Relationships"
          className="w-[var(--radix-popover-trigger-width)] max-w-[var(--radix-popover-content-available-width)] max-h-[var(--radix-popover-content-available-height)] overflow-auto p-2">
          <Command shouldFilter={false} label="Search relationships">
            <Command.Input value={query} onValueChange={setQuery} asChild>
              <Input placeholder="Search relationships" />
            </Command.Input>
            {choices.length === 0 && (
              <p role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
                {needle ? 'No matching relationships.' : 'No more choices here.'}
              </p>
            )}
            <div id={listId}>
              <Command.List label="Relationships" className="mt-1 max-h-52 overflow-y-auto">
                {choices.map(({ relationship }) => (
                  <Command.Item key={relationship.code} value={relationship.code}
                    className="cursor-pointer rounded px-2 py-1.5 text-sm data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground"
                    onSelect={() => {
                      onChange([...selected, relationship]);
                      changeOpen(false);
                    }}>
                    {relationship.display}
                  </Command.Item>
                ))}
              </Command.List>
            </div>
          </Command>
          {!needle && (
            <Button variant="link" className="px-2" aria-expanded={showAll} aria-controls={listId}
              onClick={() => setShowAll(current => !current)}>
              {showAll ? 'Show common relationships' : 'More relationships'}
            </Button>
          )}
        </PopoverContent>
      </Popover>
      {selected.length > 0 && (
        <ul aria-label="Selected relationships" className="flex flex-wrap gap-2">
          {selected.map((item, index) => (
            <li key={item.code + ':' + index} className="flex items-center gap-1 rounded-full bg-muted px-3 text-sm">
              <span>{item.display || item.code}</span>
              <Button variant="ghost" size="icon-sm" disabled={disabled}
                aria-label={`Remove ${item.display || item.code}`}
                onClick={() => onChange(selected.filter((_, at) => at !== index))}>
                <span aria-hidden="true">×</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}
