import { useId } from 'react';
import type { BillingAddress } from '../lib/billingCheckout';

export const PracticeBillingAddress = ({ address, checked, onChange, disabled = false }: {
    address?: BillingAddress;
    checked: boolean;
    onChange(checked: boolean): void;
    disabled?: boolean;
}) => {
    const id = useId();
    if (!address) return null;
    return <div className="my-3 text-sm">
        <label htmlFor={id} className="flex items-start gap-2">
            <input id={id} type="checkbox" checked={checked} disabled={disabled}
                onChange={event => onChange(event.target.checked)} />
            <span>Use the practice address for billing
                <span className="block break-words text-muted-foreground">
                    {[address.line1, address.line2, address.city, address.state, address.postal_code, address.country].filter(Boolean).join(', ')}
                </span>
            </span>
        </label>
        <p className="mt-1 text-muted-foreground">Leave this unchecked to enter a different billing address.</p>
    </div>;
};
