import { useId } from 'react';
import { isStaffPaymentMethod, STAFF_PAYMENT_METHODS, type StaffPaymentMethod } from '../../../utils/paymentModel';

type Props = {
    value?: StaffPaymentMethod;
    disabled?: boolean;
    onChange: (method?: StaffPaymentMethod) => void;
};

export default function StaffPaymentMethodField({ value, disabled, onChange }: Props) {
    const id = useId();
    return (
        <div className="flex flex-wrap items-center gap-2">
            <label htmlFor={id} className="ak-label">Payment method</label>
            <select
                id={id}
                className="ak-input"
                value={value ?? ''}
                disabled={disabled}
                onChange={({ target }) => onChange(isStaffPaymentMethod(target.value) ? target.value : undefined)}
            >
                <option value="">Not specified</option>
                {Object.entries(STAFF_PAYMENT_METHODS).map(([method, label]) => (
                    <option key={method} value={method}>{label}</option>
                ))}
            </select>
        </div>
    );
}
