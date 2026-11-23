import { useEffect, useState } from 'react';
import type { PaymentRefundStatus } from '../../../services/PaymentService';
import { useSaveScope, type SaveOperation, type SaveTransport } from '../../../utils/saveOperation';

export type InvoiceRefunds = { state: 'checking' | 'unknown' | 'ready'; cents: number };
type ReadRefunds = (sessionId: string, transport: SaveTransport, practiceId?: string) => Promise<PaymentRefundStatus>;

export async function readInvoiceRefundAmounts(
    sessions: string[], currency: string, read: ReadRefunds, operation: SaveOperation, practiceId?: string,
): Promise<Map<string, number>> {
    const confirmed = new Map<string, number>();
    for (let offset = 0; offset < sessions.length && operation.belongs(); offset += 4) {
        await Promise.allSettled(sessions.slice(offset, offset + 4).map(async id => {
            const result = await operation.step(() => read(id, operation.transport, practiceId));
            if (result.status === 'ready' && result.currency?.toLowerCase() === currency
                && Number.isSafeInteger(result.refundedCents) && result.refundedCents >= 0) {
                confirmed.set(id, result.refundedCents);
            }
        }));
    }
    return confirmed;
}

export function useInvoiceRefunds(
    sessions: string[], currency: string, scope: string, refresh: number, read?: ReadRefunds, practiceId?: string,
): InvoiceRefunds | undefined {
    const key = sessions.join('|');
    const owner = JSON.stringify([scope, key, currency, practiceId]);
    const [answer, setAnswer] = useState<{
        owner: string; refresh: number; confirmed: Map<string, number>; complete: boolean;
    }>();
    const reads = useSaveScope(owner, () => setAnswer(undefined));

    useEffect(() => {
        if (!key || !read) return;
        const operation = reads.start();
        const load = async () => {
            const ids = key.split('|');
            const confirmed = await readInvoiceRefundAmounts(ids, currency, read, operation, practiceId);
            if (!operation.belongs()) return;
            setAnswer(previous => ({
                owner,
                refresh,
                complete: confirmed.size === ids.length,
                confirmed: new Map([...(previous?.owner === owner ? previous.confirmed : []), ...confirmed]),
            }));
        };
        void load().finally(() => operation.retire());
        return () => operation.retire();
    }, [key, owner, currency, practiceId, read, reads, refresh]);

    if (!key) return undefined;
    const current = answer?.owner === owner ? answer : undefined;
    const cents = [...(current?.confirmed.values() ?? [])].reduce((sum, value) => sum + value, 0);
    if (!read || !Number.isSafeInteger(cents)) return { state: 'unknown', cents: 0 };
    if (current?.refresh !== refresh) return { state: 'checking', cents };
    return { state: current.complete ? 'ready' : 'unknown', cents };
}
