import { HttpError } from '../services/HttpService';
import { AKASHIC_SUPPORT_ADDRESS } from '../config/support';
import { relayServerFailure } from './fetchFailureMessage';

const SPENT_CODE = 'This setup code has already been used or is not valid, so no administrator was added. '
    + 'If you already finished signing up, sign in instead. If not, email '
    + `${AKASHIC_SUPPORT_ADDRESS} with the practice name and we will issue a new setup code.`;
const HAS_ADMIN = 'This practice already has an administrator. Sign in as that administrator, '
    + 'or ask them to send you a staff invitation.';
const OTHER_PRACTICE = 'This setup code was issued for a different practice. Open the sign-up page '
    + 'of the practice the code was sent for.';

/**
 * The server refusal of a first-administrator signup, with the step that can still work. Undefined when the
 * server did not answer, so the caller keeps its own sentence. Retrying cannot change any of these refusals.
 */
export function describeFoundingRefusal(error: unknown): string | undefined {
    if (!(error instanceof HttpError)) return undefined;
    const said = error.message.toLowerCase();
    if (said.includes('setup token is invalid') || said.includes('already been used')) return SPENT_CODE;
    if (said.includes('already has an administrator')) return HAS_ADMIN;
    if (said.includes('does not match this organization')) return OTHER_PRACTICE;
    return relayServerFailure(error, '') || undefined;
}
