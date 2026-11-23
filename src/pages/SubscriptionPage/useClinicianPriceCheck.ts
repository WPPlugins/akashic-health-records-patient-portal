import { useEffect, useRef, useState } from 'react';
import type { BillingReadOutcome } from '../../services/BillingContext';

export const PRICE_CHECK_ALLOWANCE_MS = 30_000;

export function useClinicianPriceCheck(args: {
    wanted: boolean;
    owner: number;
    ownerIsLive(generation: number): boolean;
    read(options: { signal: AbortSignal; deadline: number }): Promise<BillingReadOutcome>;
}) {
    const { wanted, owner } = args;
    const latest = useRef(args);
    latest.current = args;
    const [attempt, setAttempt] = useState(0);
    const [answer, setAnswer] = useState<{ owner: number; status: 'checking' | 'ready' | 'failed' } | null>(null);
    useEffect(() => {
        if (!wanted) { setAnswer(null); return undefined; }
        const controller = new AbortController();
        const deadline = Date.now() + PRICE_CHECK_ALLOWANCE_MS;
        let retired = false;
        const current = () => !retired && latest.current.wanted && latest.current.owner === owner && latest.current.ownerIsLive(owner);
        const failed = () => { if (current()) setAnswer({ owner, status: 'failed' }); };
        setAnswer({ owner, status: 'checking' });
        const timer = window.setTimeout(() => { controller.abort(); failed(); }, PRICE_CHECK_ALLOWANCE_MS);
        const read = latest.current.read;
        void Promise.resolve().then(() => {
            if (!current() || controller.signal.aborted) throw new DOMException('Price check ended.', 'AbortError');
            return read({ signal: controller.signal, deadline });
        }).then(result => {
            if (!current() || controller.signal.aborted) return;
            if (Date.now() >= deadline) { controller.abort(); failed(); return; }
            const count = result.kind === 'answered' ? result.clinicianCount : undefined;
            if (result.kind !== 'answered' || result.owner.generation !== owner || typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
                failed();
                return;
            }
            setAnswer({ owner, status: 'ready' });
        }, failed).finally(() => window.clearTimeout(timer));
        return () => { retired = true; window.clearTimeout(timer); controller.abort(); };
    }, [wanted, owner, attempt]);
    return {
        status: wanted ? answer?.owner === owner ? answer.status : 'checking' as const : 'idle' as const,
        retry: () => {
            if (latest.current.wanted && latest.current.owner === owner && latest.current.ownerIsLive(owner)) setAttempt(value => value + 1);
        },
    };
}
