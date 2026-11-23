import { useEffect, useState } from 'react';
import { useAuthServiceContext } from '../../services/AuthService';
import { credentials } from '../../services/authStorage';
import { arrivalDestination, withPortalArrival, type ArrivalAudience } from '../../utils/portalArrival';

export const PortalDeparturePage = () => {
    const { preparePortalArrival } = useAuthServiceContext();
    const [error, setError] = useState<string>();
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const abort = new AbortController();
        const params = new URLSearchParams(window.location.hash.split(/\?(.*)/s, 2)[1] ?? '');
        void (async () => {
            const destination = arrivalDestination(params.get('destination') ?? '');
            const audience = params.get('audience') as ArrivalAudience;
            const owner = params.get('owner');
            await credentials().ready();
            const view = credentials().current();
            const sourceEpoch = credentials().epoch();
            const independent = owner === 'signed-out' && (view.state === 'signed-out' || view.state === 'signed-in');
            if ((!independent && (!owner || owner !== credentials().epoch())) || !['patient', 'staff', 'contractor'].includes(audience)) throw new Error();
            const next = independent ? withPortalArrival(destination, 'resolve') : await preparePortalArrival(destination, audience, owner ?? 'changed');
            if (abort.signal.aborted || sourceEpoch !== credentials().epoch() || (!independent && owner !== credentials().epoch())) return;
            const target = new URL(next);
            const samePage = target.origin === window.location.origin && target.pathname === window.location.pathname && target.search === window.location.search;
            window.location.assign(next);
            if (samePage) window.location.reload();
        })().catch(() => { if (!abort.signal.aborted) setError('Go back and try again.'); });
        return () => abort.abort();
    }, [preparePortalArrival, attempt]);
    return <main className="mx-auto max-w-xl p-8">
        <h1 className="ak-page-title">{error ? 'We could not open this page' : 'Opening your portal…'}</h1>
        <p className="mt-3" role="status">{error ?? 'Taking you to the portal. It will check your account when you arrive.'}</p>
        {error && <button type="button" className="btn btn-blue mt-4" onClick={() => { setError(undefined); setAttempt(value => value + 1); }}>Try again</button>}
        <button type="button" className="btn btn-blue-ghost mt-4" onClick={() => window.history.back()}>Go back</button>
    </main>;
};
