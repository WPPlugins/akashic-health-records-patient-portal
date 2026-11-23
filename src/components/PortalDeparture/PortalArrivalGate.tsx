import type { ArrivalOutcome } from '../../utils/portalArrival';

export const PortalArrivalGate = ({ outcome, requiresSignIn, returnPath, switchAccount, retry, abandon }: {
    outcome: ArrivalOutcome | 'checking'; switchAccount: () => void; retry: () => void; abandon: () => void;
    requiresSignIn?: boolean; returnPath?: string;
}) => {
    const signInAgain = outcome === 'switch-account' && requiresSignIn;
    const formInbox = returnPath?.split('?')[0] === '/dashboard/form-submissions';
    return <main className="mx-auto max-w-xl p-8">
    <h1 className="ak-page-title">{outcome === 'checking' ? 'Checking this page…' : signInAgain ? 'Sign in again' : outcome === 'switch-account' ? 'Switch account' : 'We could not open this page safely'}</h1>
    <p className="mt-3" role="status">{outcome === 'checking' ? 'Please wait before continuing.'
        : signInAgain ? formInbox ? 'Sign in again to open this practice’s form submissions.' : 'Sign in again to open this link.'
        : outcome === 'switch-account' ? 'This link is for a different account than the one signed in here. To open it, switch to the account it was sent to.' : 'Go back and try again.'}</p>
    {outcome === 'switch-account' && <button type="button" className="btn btn-blue mt-4" onClick={switchAccount}>{signInAgain ? 'Sign in again' : 'Switch account'}</button>}
    {outcome === 'unavailable' && <button type="button" className="btn btn-blue mt-4" onClick={retry}>Try again</button>}
    {outcome !== 'checking' && <button type="button" className="btn btn-blue-ghost mt-4" onClick={() => window.history.back()}>Go back</button>}
    {outcome !== 'checking' && <button type="button" className="btn btn-blue-ghost mt-4" onClick={abandon}>Close this page</button>}
</main>;
};
