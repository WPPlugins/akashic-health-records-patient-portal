import type { Organization } from 'fhir/r4';
import { getOrganizationPolicyFlags } from '../../config/bookingPolicy';
import { formatPhoneNumber } from '../phoneNumber';

const HOUR_MS = 60 * 60 * 1000;
const hours = (count: number) => (count === 1 ? '1 hour' : `${count} hours`);
const span = (count: number) => (count >= 24 && count % 24 === 0 ? (count === 24 ? '1 day' : `${count / 24} days`) : hours(count));

// The server refuses a patient's cancel inside the practice's cutoff, so the patient is told to call instead of
// being offered a Cancel that fails. Undefined when the practice is unknown, has no cutoff, or the visit is outside it.
export const cancelCutoffLine = (
    start: string | undefined, practice: Organization | undefined, now = Date.now(), request = false,
): string | undefined => {
    const at = Date.parse(start ?? '');
    const cutoff = getOrganizationPolicyFlags(practice).cancellationCutoffHours;
    if (!practice || !Number.isFinite(at) || cutoff === 0 || at - now >= cutoff * HOUR_MS) return undefined;
    const phone = practice.telecom?.find((point) => point.system === 'phone' && point.value?.trim())?.value?.trim();
    const call = phone ? `Call the practice at ${formatPhoneNumber(phone)}` : 'Call the practice';
    return request
        ? `Your requested time is less than ${span(cutoff)} away. ${call} to cancel or change this request.`
        : `This visit is less than ${span(cutoff)} away. ${call} to cancel or reschedule.`;
};
