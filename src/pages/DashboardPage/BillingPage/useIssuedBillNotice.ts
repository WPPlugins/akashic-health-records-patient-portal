import { useEffect, useRef } from 'react';
import type { Invoice } from 'fhir/r4';
import { useInvoiceServiceContext } from '../../../services';
import { useOptionalWebSocketServiceContext } from '../../../services/WebSocketService';
import { forThisViewer, ownedRead } from '../../../utils/ownedRead';
import { isBillOf } from '../../../utils/billOwner';

export const PATIENT_BILL_ISSUED = 'com.akashichealthrecords.fhir.patientbill.created';

const isId = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9.-]{1,64}$/.test(value) && value !== '.' && value !== '..';

export const useIssuedBillNotice = (
    patientId: string | undefined, practiceId: string | undefined, enabled: boolean,
    accept: (invoice: Invoice, practiceId: string) => void,
    catchUp: () => void,
): void => {
    const { subscribe, unsubscribe, recoveryCount = 0 } = useOptionalWebSocketServiceContext() ?? {};
    const { fetchInvoiceAtPractice } = useInvoiceServiceContext();
    const latest = useRef({ fetchInvoiceAtPractice, accept, catchUp });
    latest.current = { fetchInvoiceAtPractice, accept, catchUp };
    const seenRecovery = useRef(recoveryCount);

    useEffect(() => {
        if (seenRecovery.current === recoveryCount) return;
        seenRecovery.current = recoveryCount;
        if (enabled && patientId) latest.current.catchUp();
    }, [enabled, patientId, recoveryCount]);

    useEffect(() => {
        if (!enabled || !patientId || !subscribe || !unsubscribe) return;
        let active = true;
        const owns = forThisViewer(() => active);
        const track = new Set<AbortController>();
        const pending = new Set<string>();
        const read = async (event?: { data?: { patientId?: unknown; invoiceId?: unknown; organizationId?: unknown } }) => {
            const notice = event?.data;
            if (!owns() || notice?.patientId !== patientId || !isId(notice.invoiceId) || !isId(notice.organizationId)
                || (practiceId && notice.organizationId !== practiceId)) return;
            const { invoiceId, organizationId } = notice;
            const key = `${organizationId}/${invoiceId}`;
            if (pending.has(key)) return;
            pending.add(key);
            try {
                // A fresh by-id read can see the issue before the search index catches up.
                const invoice = await ownedRead((request) => latest.current.fetchInvoiceAtPractice(invoiceId, organizationId, request),
                    { deadlineMs: 20_000, owns, track });
                if (owns() && invoice?.resourceType === 'Invoice' && invoice.id === invoiceId
                    && invoice.status !== 'draft' && isBillOf(invoice, organizationId, patientId)) {
                    latest.current.accept(invoice, organizationId);
                }
            } catch (error) {
                if (owns()) console.error('Could not refresh the issued bill:', error);
            } finally {
                pending.delete(key);
            }
        };
        subscribe(PATIENT_BILL_ISSUED, read);
        return () => {
            active = false;
            unsubscribe(PATIENT_BILL_ISSUED, read);
            track.forEach(controller => controller.abort());
        };
    }, [enabled, patientId, practiceId, subscribe, unsubscribe]);
};
