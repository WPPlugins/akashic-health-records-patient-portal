import { withPortalArrival } from '../../../utils/portalArrival';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuthServiceContext, useOrganizationServiceContext } from '../../../services';
import type { PracticeDirectory } from '../../../services/OrganizationService';
import { hostedMountContext, hostedPortalUrl } from '../../../utils/hostedMount';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { InputControl } from '../../../components/ui/input-control';
import { minimumSearchHint } from '../../../utils/searchQuery';

const MIN_PRACTICE_SEARCH_LENGTH = 3;

export const FindPractice = () => {
    const { currentUser, actingAs } = useAuthServiceContext();
    const { findPracticePortals } = useOrganizationServiceContext();
    const currentPortal = hostedMountContext() === 'frontend' ? hostedPortalUrl('patient') : undefined;
    const [query, setQuery] = useState('');
    const canSearch = query.trim().length >= MIN_PRACTICE_SEARCH_LENGTH;
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<PracticeDirectory | null>(null);
    const [error, setError] = useState<string>();
    const lives = useSaveScope(currentUser?.fhir?.id, () => { setResult(null); setBusy(false); setError(undefined); });
    const search = async (event: FormEvent) => {
        event.preventDefault();
        if (!canSearch || query.trim().length > 80) return;
        lives.renew();
        const life = lives.start();
        setBusy(true); setResult(null); setError(undefined);
        try {
            const found = await life.step(() => findPracticePortals(query.trim(), { signal: life.transport.signal }));
            if (life.belongs()) setResult(found);
        } catch (failure) {
            if (!isSaveRetired(failure) && life.belongs()) setError('We could not search practices just now. Try again.');
        } finally {
            if (life.belongs()) setBusy(false);
            life.retire();
        }
    };
    return (
        <section className="ak-card my-4 p-4" aria-label="Find a practice">
            <h2 className="ak-section-title">Find a practice</h2>
            <p className="text-sm text-ink-muted">
                Search for a practice’s patient portal. {actingAs
                    ? 'Adding a practice and sharing the patient’s record are separate steps.'
                    : 'Opening it does not add a practice or give it access to your record.'}
            </p>
            <form onSubmit={search} className="mt-2 flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1">
                    <InputControl label="Practice name" value={query} maxLength={80} minLength={MIN_PRACTICE_SEARCH_LENGTH}
                        help={query && !canSearch ? minimumSearchHint(MIN_PRACTICE_SEARCH_LENGTH, 'letters') : undefined}
                        onChange={value => { lives.renew(); setQuery(value ?? ''); setResult(null); setError(undefined); setBusy(false); }} />
                </div>
                <button className="btn btn-blue" type="submit" disabled={busy || !canSearch}>
                    {busy ? 'Searching…' : 'Find practice'}
                </button>
            </form>
            {error && <p role="alert" className="mt-2">{error}</p>}
            {result && <div className="mt-2" aria-live="polite">
                {result.practices.length === 0 && <p>{result.more
                    ? 'We could not check every practice. Try a more specific name.'
                    : 'No matching patient portals found. Try a more specific name or ask the practice for its portal address.'}</p>}
                <ul>{result.practices.map(practice => {
                    const isCurrentPortal = currentPortal === new URL(practice.url).href;
                    const label = `Open ${practice.name}`;
                    const linkClass = 'text-primary underline';
                    return <li key={practice.url} className="mt-2">
                        {isCurrentPortal
                            ? <Link className={linkClass} to="/dashboard/home">{label}</Link>
                            : <a className={linkClass} href={withPortalArrival(practice.url, 'resolve')}>{label}</a>}
                        <span className="block text-sm text-ink-muted">
                            {practice.hostname}{isCurrentPortal && ' · You are here'}
                        </span>
                    </li>;
                })}</ul>
                {result.more && result.practices.length > 0 && <p>There may be more practices. Try a more specific name.</p>}
            </div>}
        </section>
    );
};
