import type { HealthcareService } from 'fhir/r4';
import { getServiceSelfBookableDefault } from '../../../../../config/serviceSelfBookable';
import type { TelehealthEligibleChoice } from '../../../../../config/serviceTelehealthEligible';

// One wording for the editor and the reading page.
// Whether patients can book it online, and where that is set: the service, unless this person carries an older override.
export const selfBookingLine = (service: HealthcareService | undefined, override: boolean | undefined): string =>
    override === undefined
        ? `${getServiceSelfBookableDefault(service) ? 'Yes' : 'No'}, set on the service`
        : `${override ? 'Yes' : 'No'} for this person only`;

export const TELEHEALTH_CHOICE_LABELS: Record<TelehealthEligibleChoice, string> = {
    default: 'Default',
    eligible: 'Yes',
    'not-eligible': 'No',
};
