import { minimumSearchHint } from '../../../../utils/searchQuery';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { environment } from '../../../../environments/environment';
import { useHttpService } from '../../../../services/HttpService';
import { isStediPayerId } from '../../../../utils/stediPayerId';
import { writeThroughViewer } from '../../../../utils/writeThroughHold';

const MIN_PAYER_SEARCH_LENGTH = 2;

export const stediPayerSearchPath = '/stedi-payers';

type Payer = { stediId: string; name: string; primaryPayerId?: string };
type Result = { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; payers: Payer[] };

export default function StediPayerSearch({ organizationId, onChoose }: {
    organizationId: string;
    onChoose: (payer: Payer) => void;
}) {
    const { get } = useHttpService();
    const label = useId();
    const active = useRef<AbortController | null>(null);
    const [query, setQuery] = useState('');
    const [result, setResult] = useState<Result>({ status: 'idle' });
    useEffect(() => () => active.current?.abort(), [organizationId]);

    const search = async (event: FormEvent) => {
        event.preventDefault();
        const term = query.trim();
        if (term.length < MIN_PAYER_SEARCH_LENGTH || result.status === 'loading') return;
        active.current?.abort();
        const controller = new AbortController();
        active.current = controller;
        const viewer = writeThroughViewer();
        const current = () => !controller.signal.aborted && writeThroughViewer() === viewer;
        setResult({ status: 'loading' });
        try {
            const answer = await get<{ payers?: Payer[] }>(
                environment.fhirBaseApi + stediPayerSearchPath + '?' + new URLSearchParams({ query: term }),
                { organizationId, cache: 'no-store', signal: controller.signal, quietErrorStatus: [400, 403, 404, 503] },
            );
            if (!current()) return;
            if (!Array.isArray(answer?.payers)) throw new Error('Payer search was not answered');
            setResult({ status: 'ready', payers: answer.payers.filter(payer => payer
                && typeof payer.stediId === 'string' && isStediPayerId(payer.stediId)
                && typeof payer.name === 'string' && Boolean(payer.name.trim())
                && (payer.primaryPayerId === undefined || typeof payer.primaryPayerId === 'string')) });
        } catch {
            if (current()) setResult({ status: 'failed' });
        }
    };

    return (
        <form onSubmit={search} className="mb-4 space-y-2" aria-label="Stedi insurer search">
            <label htmlFor={label} className="ak-label">Find an insurer in Stedi</label>
            <div className="flex flex-wrap items-center gap-2">
                <input id={label} type="search" className="ak-input min-w-0 flex-1" placeholder="Insurer name or payer ID"
                    value={query} maxLength={80} onChange={event => {
                        active.current?.abort();
                        setQuery(event.target.value);
                        setResult({ status: 'idle' });
                    }} />
                <button type="submit" className="btn btn-blue-ghost" disabled={query.trim().length < MIN_PAYER_SEARCH_LENGTH || result.status === 'loading'}>
                    Search insurers
                </button>
            </div>
            {query && query.trim().length < MIN_PAYER_SEARCH_LENGTH && (
                <p role="status">{minimumSearchHint(MIN_PAYER_SEARCH_LENGTH)}</p>
            )}
            {result.status === 'loading' && <p role="status">Searching insurers…</p>}
            {result.status === 'failed' && <p role="alert">We couldn’t search Stedi. Enter the insurer and Stedi payer ID below.</p>}
            {result.status === 'ready' && (result.payers.length ? (
                <ul className="space-y-1" aria-label="Matching insurers">
                    {result.payers.map(payer => (
                        <li key={payer.stediId}>
                            <button type="button" className="btn btn-blue-ghost text-left" onClick={() => {
                                onChoose(payer);
                                setQuery('');
                                setResult({ status: 'idle' });
                            }}>
                                {payer.name} · Stedi {payer.stediId}{payer.primaryPayerId && ` · Payer ${payer.primaryPayerId}`}
                            </button>
                        </li>
                    ))}
                </ul>
            ) : <p role="status">No insurers found. Try another name or enter the insurer below.</p>)}
        </form>
    );
}
