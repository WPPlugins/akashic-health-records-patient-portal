// The address carried to sign-in for one visit, held in memory after arrival.
type SignInHandoff = { email: string; verified: boolean; signupRequested?: boolean; sendCode?: boolean; helperInvitation?: boolean };
let handedEmail: SignInHandoff | undefined;

/** Consume the founder's cross-site address hint before the router renders it. It never verifies an account. */
export const captureFounderSignInEmail = () => {
    const helperInvitation = window.location.hash.startsWith('#helper-invite=');
    if (!helperInvitation && !window.location.hash.startsWith('#signup-email=')) return;
    const email = new URLSearchParams(window.location.hash.slice(1).split('?', 1)[0]).get(helperInvitation ? 'helper-invite' : 'signup-email')?.trim() ?? '';
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}#/login`);
    const valid = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    if (helperInvitation) handedEmail = { email: valid ? email : '', verified: false, helperInvitation: true };
    else if (valid) rememberSignInEmail(email);
};

/** A patient who has just verified their address: sign-in says so. */
export const rememberVerifiedEmail = (email: string) => {
    handedEmail = { email, verified: true };
};

/** Carries a sign-in address, with an optional request to send its first code. */
export const rememberSignInEmail = (email: string, options: { sendCode?: boolean } = {}) => {
    handedEmail = { email, verified: false, sendCode: options.sendCode };
};

/** A neutral account request is not proof that an address was verified or that an account exists. */
export const rememberRequestedSignupEmail = (email: string) => {
    handedEmail = { email, verified: false, signupRequested: true, sendCode: true };
};

/** Returns the handed address once, then forgets it, so a later visit to sign-in starts empty. */
export const takeSignInHandoff = (): SignInHandoff => {
    const handed = peekSignInHandoff();
    handedEmail = undefined;
    return handed;
};

export const peekSignInHandoff = (): SignInHandoff => handedEmail ?? { email: '', verified: false };

/** The address alone, for callers that only fill a field. */
export const takeVerifiedEmail = (): string => takeSignInHandoff().email;
