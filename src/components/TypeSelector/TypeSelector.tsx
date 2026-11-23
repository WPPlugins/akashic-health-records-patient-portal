import React from 'react';
import { CustomSelectControl } from "../ui/custom-select-control";
import type { CustomSelectOption } from "../ui/custom-select-control";
import { Controller, useFormContext } from 'react-hook-form';
import { DismissibleAlert } from '../ui/dismissible-alert';
import { getNestedError } from '../../utils/formUtils.ts';

interface TypeSelectorProps {
    label: string;
    context: string;
    options: CustomSelectOption[];
    required?: boolean;
    requiredMessage?: string;
    disabled?: boolean;
    onChange?: (value: string) => void;
}

const TypeSelector: React.FC<TypeSelectorProps> = ({
                                                       label,
                                                       context,
                                                       options,
                                                       required = false,
                                                       requiredMessage,
                                                       disabled = false,
                                                       onChange
                                                   }) => {
    const { control, formState: { errors } } = useFormContext();

    const allOptions: CustomSelectOption[] = [
        { name: '', key: null },
        ...options
    ];

    return (
        <>
            <Controller key={context}
                        name={context}
                        control={control}
                        rules={{ required: required }}
                        render={({ field }) => (
                            <div ref={element => field.ref(element?.querySelector('button[role="combobox"]') ?? null)}>
                                <CustomSelectControl
                                                 label={label}
                                                 options={allOptions}
                                                 disabled={disabled}
                                                 value={allOptions.find(option => option.key === field.value) || allOptions[0]}
                                                 onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                     const selectedKey = newValue.selectedItem.key;
                                                     field.onChange(selectedKey);

                                                     if (onChange && selectedKey) {
                                                         onChange(selectedKey as string);
                                                     }
                                                 }}/>
                            </div>
                        )}/>

            {getNestedError(errors, context) && (
                <DismissibleAlert status="error">
                    {requiredMessage ?? `${label} is required`}
                </DismissibleAlert>
            )}
        </>
    );
};

export default TypeSelector;
