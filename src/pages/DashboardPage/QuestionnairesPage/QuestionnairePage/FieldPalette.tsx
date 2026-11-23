import { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import {
    AlignLeft, Calendar, CalendarClock, CheckSquare, CircleDot, Clock, FileText,
    Hash, Link, List, ListPlus, Mail, Paperclip, SlidersHorizontal, TextCursorInput,
    ToggleLeft, Type, Rows3,
} from 'lucide-react';
import { Button } from '../../../../components/ui/button';
import { InputControl } from '../../../../components/ui/input-control';
import { NAMED_FIELD_TYPES, type NamedFieldType } from './builderFields';

const icons = [TextCursorInput, Mail, AlignLeft, Link, Hash, Hash, SlidersHorizontal,
    Calendar, Clock, CalendarClock, ToggleLeft, CircleDot, List, CheckSquare,
    ListPlus, Paperclip, FileText, Rows3];
const groups = [
    { title: 'Text and numbers', keys: ['string', 'email', 'text', 'url', 'integer', 'decimal', 'quantity'] },
    { title: 'Choices', keys: ['boolean', 'radio', 'dropdown', 'checkboxes', 'open-choice'] },
    { title: 'Dates and time', keys: ['date', 'time', 'dateTime'] },
    { title: 'Files and layout', keys: ['attachment', 'display', 'group'] },
];

function FieldTile({ field, disabled, draggable, onAdd }: {
    field: NamedFieldType; disabled: boolean; draggable: boolean; onAdd: (key: string) => void;
}) {
    const { listeners, setNodeRef, isDragging } = useDraggable({
        id: `new-field-${field.key}`,
        data: { kind: 'new-questionnaire-field', fieldTypeKey: field.key, label: field.label },
        disabled: disabled || !draggable,
    });
    const Icon = icons[NAMED_FIELD_TYPES.indexOf(field)] ?? Type;
    return (
        <div ref={setNodeRef}>
        <Button type="button" variant="outline"
                className={`ak-editor-tile${isDragging ? ' is-dragging' : ''}`}
                disabled={disabled} {...(draggable ? listeners : {})}
                aria-label={`Add ${field.label.toLowerCase()}`}
                onClick={() => { if (!isDragging) onAdd(field.key); }}>
            <Icon aria-hidden="true"/>
            <span>{field.label}</span>
        </Button>
        </div>
    );
}

export default function FieldPalette({ disabled = false, draggable = true, destination, onAdd }: {
    disabled?: boolean; draggable?: boolean; destination?: string; onAdd: (key: string) => void;
}) {
    const [search, setSearch] = useState('');
    const query = search.trim().toLowerCase();
    const visible = NAMED_FIELD_TYPES.filter(field => field.label.toLowerCase().includes(query));
    return (
        <div className="ak-editor-palette">
            <InputControl type="search" label="Find a field" value={search}
                          placeholder="Search field types" onChange={value => setSearch(value ?? '')}/>
            <p className="ak-field-help">
                {draggable ? 'Choose a field to set it up, or drag it onto the form.' : 'Choose a field to set it up.'}
                {destination ? ` New fields go in ${destination}.` : ' New fields go at the end of the form.'}
            </p>
            {groups.map(group => {
                const fields = visible.filter(field => group.keys.includes(field.key));
                if (!fields.length) return null;
                return (
                    <details key={group.title} open className="ak-editor-field-group">
                        <summary>{group.title}</summary>
                        <div className="ak-editor-tiles">
                            {fields.map(field => <FieldTile key={field.key} field={field}
                                                           disabled={disabled} draggable={draggable} onAdd={onAdd}/>)}
                        </div>
                    </details>
                );
            })}
            {!visible.length && <p role="status" className="ak-field-help">No field types match. Try another word.</p>}
        </div>
    );
}
