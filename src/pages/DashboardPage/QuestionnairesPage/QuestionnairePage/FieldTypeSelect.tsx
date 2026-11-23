import { useFormContext } from 'react-hook-form';
import type { IValueSet } from '../../../../services';
import { CustomSelectControl, type CustomSelectOption } from '../../../../components/ui/custom-select-control';
import { fieldTypeKeyOf, fieldTypePatch, namedFieldType } from './builderFields';

interface Props {
    path: string;
    options: IValueSet[];
}

const PLACEHOLDER: CustomSelectOption = { key: '__placeholder__', name: 'Choose a field type' };

// Field type in Field settings. Email address sits beside the item type it is stored as, and choosing it,
// or leaving it, writes the type and the email rule together so the two never disagree.
const FieldTypeSelect = ({ path, options }: Props) => {
    const { watch, setValue } = useFormContext();
    const current = fieldTypeKeyOf(watch(`${path}.type`), watch(`${path}.regex`));
    const email = namedFieldType('email');
    const choices: CustomSelectOption[] = options.flatMap((option) => {
        const choice = { key: option.code, name: option.display };
        return option.code === 'string' && email ? [choice, { key: email.key, name: email.label }] : [choice];
    });

    return (
        <div className="flex flex-col">
            {/* The select carries its own hidden label; this is its visible caption, read once. */}
            <span className="text-sm font-medium mb-1 flex items-center" aria-hidden="true">Field type</span>
            <CustomSelectControl label="Field type"
                                 hideLabelFromVision
                                 options={[PLACEHOLDER, ...choices]}
                                 value={choices.find((choice) => choice.key === current) ?? PLACEHOLDER}
                                 onChange={({ selectedItem }) => {
                                     const key = selectedItem?.key;
                                     if (!key || key === PLACEHOLDER.key || key === current) return;
                                     for (const [field, value] of Object.entries(fieldTypePatch(key, current))) {
                                         setValue(`${path}.${field}`, value, { shouldDirty: true });
                                     }
                                 }}/>
        </div>
    );
};

export default FieldTypeSelect;
