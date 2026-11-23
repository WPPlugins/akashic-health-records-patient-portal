import { formatPhoneNumber } from '../phoneNumber';

export interface SelfBookingGuardMessage {
    /** The refusal itself, always shown. */
    readonly refusal: string;
    /** What to do about it. Never empty: there is always either a colleague or a telephone. */
    readonly remedy: string;
}

export interface SelfBookingGuardMessageInput {
    readonly practitionerName: string;
    /** The existing appointment's start, already formatted for the patient's own clock. */
    readonly existingStartLabel?: string;
    /** The visit's name, as the patient chose it. */
    readonly serviceName?: string;
    readonly organizationName: string;
    readonly organizationPhone?: string;
    /**
 * How many OTHER practitioners offering this visit the patient could still book with.
 *
 * Counted from the same list the picker renders, so the sentence cannot promise a choice the screen
 * does not offer. A negative or non-finite count is treated as none: over-promising an alternative
 * that is not there sends the patient hunting, which is worse than the telephone.
 */
    readonly otherPractitionersAvailable: number;
}

const available = (count: number): number =>
    Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;

export const buildSelfBookingGuardMessage = (
    input: SelfBookingGuardMessageInput,
): SelfBookingGuardMessage => {
    const service = input.serviceName?.trim();
    // The API confirms the refusal and can name a date. Its response has no number for the limit.
    const refusal = `You have reached the online booking limit${service ? ` for ${service}` : ''} with ${input.practitionerName} at this practice.`
        + (input.existingStartLabel ? ` An upcoming visit is on ${input.existingStartLabel}.` : '');

    const phone = input.organizationPhone?.trim();
    const contact = phone
        ? `call ${input.organizationName} at ${formatPhoneNumber(phone)}`
        : `contact ${input.organizationName}`;

    const others = available(input.otherPractitionersAvailable);

    if (others === 0) {
        return {
            refusal,
            remedy: `Please ${contact} to arrange another.`,
        };
    }

    return {
        refusal,
        remedy: others === 1
            ? `Choose the other practitioner above to book this visit, or ${contact} to book another `
                + `with ${input.practitionerName}.`
            : `Choose a different practitioner above to book this visit, or ${contact} to book another `
                + `with ${input.practitionerName}.`,
    };
};

export const selfBookingGuardText = (input: SelfBookingGuardMessageInput): string => {
    const { refusal, remedy } = buildSelfBookingGuardMessage(input);
    return `${refusal} ${remedy}`;
};
