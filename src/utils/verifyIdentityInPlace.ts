import { loadStripe } from '@stripe/stripe-js/pure';
import { environment } from '../environments/environment';
import { publishableKeyForStack } from './stripePublishableKey';

const OPEN_ERROR = 'We could not open identity verification. Try again.';

export const verifyIdentityInPlace = async (
    start: () => Promise<{ clientSecret: string }>,
    isCurrent: () => boolean,
): Promise<boolean> => {
    const key = publishableKeyForStack(environment.stripePublicKey, environment.production);
    if (!key) throw new Error(OPEN_ERROR);
    const stripe = await loadStripe(key).catch(() => null);
    if (!stripe) throw new Error(OPEN_ERROR);
    if (!isCurrent()) return false;

    const { clientSecret } = await start();
    if (!isCurrent()) return false;
    if (typeof clientSecret !== 'string' || !clientSecret) throw new Error(OPEN_ERROR);

    // Stripe owns the modal. Keep its short-lived credential out of storage, URLs and logs.
    try {
        const { error } = await stripe.verifyIdentity(clientSecret);
        return isCurrent() && !error;
    } catch {
        throw new Error(OPEN_ERROR);
    }
};
