import type { Organization } from 'fhir/r4';
import { BOOKING_LIMIT_RANGES, ORGANIZATION_CANCELLATION_CUTOFF_HOURS_EXTENSION_URL } from '../../config/bookingPolicy';
import { formatPhoneNumber } from '../phoneNumber';
import { UNREADABLE_ORGANIZATION_TAG } from '../patientOrganizations';

const HOUR_MS = 60 * 60 * 1000;
const hours = (count: number) => (count === 1 ? '1 hour' : `${count} hours`);
const span = (count: number) => (count >= 24 && count % 24 === 0 ? (count === 24 ? '1 day' : `${count / 24} days`) : hours(count));

export type CancellationPolicy = { cancellationCutoffHours: number; practicePhone?: string };
export type AppointmentCancellationPolicy = CancellationPolicy & { appointmentId: string; organizationId: string };

export const isCancellationCutoff = (hours: unknown): hours is number => {
    const { least, most } = BOOKING_LIMIT_RANGES.cancellationCutoffHours;
    return typeof hours === 'number' && Number.isInteger(hours) && hours >= least && hours <= most;
};

export const practiceCancellationPhone = (practice?: Organization): string | undefined =>
    practice?.telecom?.find(point => point.system === 'phone' && point.value?.trim())?.value?.trim();

export const practiceCancellationPolicy = (practice?: Organization): CancellationPolicy | undefined => {
    if (!practice || practice.meta?.tag?.some(tag => tag.system === UNREADABLE_ORGANIZATION_TAG.system
        && tag.code === UNREADABLE_ORGANIZATION_TAG.code)) return undefined;
    const hours = practice.extension?.find(extension => extension.url === ORGANIZATION_CANCELLATION_CUTOFF_HOURS_EXTENSION_URL)?.valueInteger;
    return isCancellationCutoff(hours) ? { cancellationCutoffHours: hours, practicePhone: practiceCancellationPhone(practice) } : undefined;
};

const callPractice = (phone?: string): string =>
    phone ? `Call the practice at ${formatPhoneNumber(phone)}` : 'Call the practice';

export const unknownCancellationCutoffLine = (phone?: string, request = false): string =>
    `We couldn’t check online cancellation. ${callPractice(phone)} to cancel this ${request ? 'request' : 'appointment'}.`;

// The server refuses a patient's cancel inside the practice's cutoff, so the patient is told to call instead.
export const cancelCutoffLine = (
    start: string | undefined, policy: CancellationPolicy | undefined, now = Date.now(), request = false,
): string | undefined => {
    const at = Date.parse(start ?? '');
    if (!policy || !Number.isFinite(at)) return undefined;
    const cutoff = policy.cancellationCutoffHours;
    if (cutoff === 0 || at - now >= cutoff * HOUR_MS) return undefined;
    const call = callPractice(policy.practicePhone);
    return request
        ? `Your requested time is less than ${span(cutoff)} away. ${call} to cancel or change this request.`
        : `This visit is less than ${span(cutoff)} away. ${call} to cancel or reschedule.`;
};
