import { useEffect, useRef, useState } from 'react';
import type { Invoice } from 'fhir/r4';
import { useInvoiceServiceContext } from '../../../services';
import { invoiceTotalCents } from '../../../utils/invoiceTransform';
import { paidCents, stripeCheckoutSessions } from '../../../utils/paymentModel';
import { useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { viewerEpoch } from '../../../utils/writeThroughHold';
import { invoiceRefundSummary } from './invoicePrintModel';
import { readInvoiceRefundAmounts } from './useInvoiceRefunds';

export const PAYMENT_RECORDED = 'Payment recorded';
const REFUND_ROW_READ_DEADLINE_MS = 20_000;

type PaidRow = [id: string, practiceId: string, currency: string, total: number, edition?: string];

/** Only a full, practice-scoped ledger can establish whether a paid row has refunds. */
export const useInvoiceRefundLabels = (
    rows: Invoice[],
    practiceFor: (invoice: Invoice) => string | undefined,
    scope: string | undefined,
    refresh: number,
    readRefunds?: Parameters<typeof readInvoiceRefundAmounts>[2],
) => {
    const { fetchInvoicePaymentsAtPractice } = useInvoiceServiceContext();
    const paidRows = JSON.stringify(rows.flatMap((invoice): PaidRow[] => {
        if (!invoice.id || invoice.status !== 'balanced') return [];
        const practiceId = practiceFor(invoice);
        return practiceId ? [[invoice.id, practiceId, (invoice.totalGross?.currency ?? 'USD').toLowerCase(),
            invoiceTotalCents(invoice), invoice.meta?.versionId ?? invoice.meta?.lastUpdated]] : [];
    }));
    const viewer = viewerEpoch();
    const owner = JSON.stringify([scope, viewer, paidRows, refresh]);
    const renderedOwner = useRef(owner);
    renderedOwner.current = owner;
    // Null is a confirmed Paid result. A missing entry leaves the refund status unconfirmed.
    const [answer, setAnswer] = useState<{ owner: string; labels: Map<string, string | null> }>();
    const reads = useSaveScope(owner, () => setAnswer(undefined));

    useEffect(() => {
        if (paidRows === '[]' || !fetchInvoicePaymentsAtPractice || !readRefunds) return;
        let active = true;
        let currentRead: SaveOperation | undefined;
        const load = async () => {
            for (const [id, practiceId, currency, invoiceTotal] of JSON.parse(paidRows) as PaidRow[]) {
                if (!active || renderedOwner.current !== owner || viewerEpoch() !== viewer) break;
                // Each invoice gets the full deadline, even when the previous one did not answer.
                const operation = reads.start(REFUND_ROW_READ_DEADLINE_MS);
                currentRead = operation;
                try {
                    const ledger = await operation.step(() => fetchInvoicePaymentsAtPractice(id, practiceId, operation.transport));
                    const paid = paidCents(ledger.payments);
                    if (ledger.truncated || !Number.isSafeInteger(paid) || paid <= 0
                        || !Number.isSafeInteger(invoiceTotal) || paid < invoiceTotal) continue;
                    const sessions = stripeCheckoutSessions(ledger.payments);
                    const confirmed = await readInvoiceRefundAmounts(sessions, currency, readRefunds, operation, practiceId);
                    operation.admit();
                    const cents = [...confirmed.values()].reduce((sum, value) => sum + value, 0);
                    if (!Number.isSafeInteger(cents) || cents > paid) continue;
                    const state = confirmed.size === sessions.length ? 'ready' : 'unknown';
                    const label = invoiceRefundSummary(paid, { state, cents }).label ?? null;
                    if (!label && state === 'unknown') continue;
                    setAnswer(previous => {
                        const current = previous?.owner === owner ? previous.labels : undefined;
                        if (current?.get(id) === label) return previous;
                        return { owner, labels: new Map(current).set(id, label) };
                    });
                } catch {
                    // This invoice has no confirmed label for this read. Continue to the next one.
                } finally {
                    operation.retire();
                    currentRead = undefined;
                }
            }
        };
        void load();
        return () => {
            active = false;
            currentRead?.retire();
        };
    }, [fetchInvoicePaymentsAtPractice, readRefunds, owner, paidRows, reads, viewer]);

    return answer?.owner === owner ? answer.labels : undefined;
};
