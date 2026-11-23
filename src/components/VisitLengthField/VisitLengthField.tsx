import { SelectControl } from '../ui/select-control';
import { TextControl } from '../ui/text-control';
import { Spacer } from '../ui/spacer';
import { DURATION_QUICK_PICK_MINUTES, formatDurationLabel } from '../../config/appointmentDuration';

interface VisitLengthFieldProps {
    value: string;
    customMinutes: string;
    onChange: (value: string) => void;
    onCustomMinutesChange: (minutes: string) => void;
    disabled?: boolean;
    customError?: string;
}

// How long a service's visits usually take, shared by every editor that sets it.
export const VisitLengthField = ({ value, customMinutes, onChange, onCustomMinutesChange, disabled, customError }: VisitLengthFieldProps) => (
    <>
        <SelectControl
            label="Visit length"
            help="How long this visit usually takes. The front desk can change it on any booking."
            value={value}
            disabled={disabled}
            options={[
                { label: 'Practice default', value: '' },
                ...DURATION_QUICK_PICK_MINUTES.map((minutes) => ({ label: formatDurationLabel(minutes), value: String(minutes) })),
                { label: 'Custom\u2026', value: 'custom' },
            ]}
            onChange={onChange}
        />
        {value === 'custom' && (
            <>
                <Spacer margin={2} />
                <TextControl
                    label="Visit length in minutes"
                    type="number"
                    value={customMinutes}
                    disabled={disabled}
                    onChange={onCustomMinutesChange}
                />
                {customError && <p role="alert" className="ak-field-error">{customError}</p>}
            </>
        )}
    </>
);

export default VisitLengthField;
