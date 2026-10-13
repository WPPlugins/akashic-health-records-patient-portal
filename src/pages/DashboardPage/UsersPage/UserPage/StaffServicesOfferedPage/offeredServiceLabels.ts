import type { SelfBookableChoice } from '../../../../../config/serviceSelfBookable';
import type { TelehealthEligibleChoice } from '../../../../../config/serviceTelehealthEligible';

// One wording for a service's two per-person overrides, shared by the editor and the reading page.
export const SELF_BOOKABLE_CHOICE_LABELS: Record<SelfBookableChoice, string> = {
    default: 'Default',
    enabled: 'Enabled',
    disabled: 'Disabled',
};
export const TELEHEALTH_CHOICE_LABELS: Record<TelehealthEligibleChoice, string> = {
    default: 'Default',
    eligible: 'Yes',
    'not-eligible': 'No',
};
