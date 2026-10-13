import { useCallback, createContext, useContext, ReactNode } from 'react';
import type { Invoice } from 'fhir/r4';
import { environment } from '../environments/environment.ts';
import { useHttpService, HttpError } from './HttpService.tsx';
import { buildCheckoutRequestBody, classifyCheckoutError, type CheckoutFailureReason } from '../utils/paymentFlow';

// Invoicing Phase 3, Slice B (direct patient payments, BYO processor) - the CLIENT half of the
// money-moving flow. The org authors an invoice in Akashic; the patient pays the practice via the
// practice's OWN processor. These two routes live behind `fhirBaseApi` (the SAME base InvoiceService
// uses - /R4/payment/...), NOT apiUrl; a wrong base is a silently-swallowed 404.
const API_URL = environment.fhirBaseApi;

// createCheckout returns a discriminated result rather than throwing, so the UI can branch cleanly:
// `ok` redirect the browser to Stripe's hosted page; otherwise show pay-at-desk / a soft error keyed
// off `reason` (never a generic error wall for the expected no_payment_gateway case).
export type CheckoutResult =
    | { ok: true; url: string; sessionId: string }
    | { ok: false; reason: CheckoutFailureReason; message: string };

// GET /payment/session/{id} response - `paid` is the boolean the return poll keys on; `invoiceStatus`
// reflects the FHIR Invoice status after any webhook-driven flip (poll also treats `balanced` as done).
export type PaymentSessionStatus = {
    sessionStatus: 'paid' | 'unpaid' | 'expired' | 'unknown';
    invoiceStatus: Invoice['status'];
    paid: boolean;
};

export const usePaymentService = () => {
    const { get, post } = useHttpService();

    // POST {fhirBaseApi}/payment/checkout {invoiceId, successUrl, cancelUrl, amountCents?} {url, sessionId}.
    // The server appends session_id={CHECKOUT_SESSION_ID} to successUrl and validates BOTH urls' host
    // against the org's configured portal host, so callers pass same-origin portal URLs with NO session_id
    // query. `amountCents` is optional (Task 9, partial pay) - omitted charges the full remaining balance;
    // when provided the server independently re-validates it (<= remaining, and a partial amount requires
    // the invoice's allowPartialPay) - this client never assumes its own UX validation was the real gate.
    const createCheckout = useCallback(
        async (
            invoiceId: string,
            successUrl: string,
            cancelUrl: string,
            amountCents?: number,
        ): Promise<CheckoutResult> => {
            try {
                const res = await post<{ url: string; sessionId: string }>(
                    `${API_URL}/payment/checkout`,
                    buildCheckoutRequestBody(invoiceId, successUrl, cancelUrl, amountCents),
                );
                return { ok: true, url: res.url, sessionId: res.sessionId };
            } catch (err) {
                const status = err instanceof HttpError ? err.status : 0;
                const message = err instanceof Error ? err.message : String(err);
                return { ok: false, reason: classifyCheckoutError(status, message), message };
            }
        },
        [post],
    );

    // GET {fhirBaseApi}/payment/session/{sessionId} {sessionStatus, invoiceStatus, paid}. Throws on a
    // non-ok response (e.g. 404 session_not_found) so the return poll can decide to keep retrying; the
    // hook treats any throw as "not yet confirmed".
    const getPaymentSessionStatus = useCallback(
        async (sessionId: string): Promise<PaymentSessionStatus> => {
            return get<PaymentSessionStatus>(`${API_URL}/payment/session/${encodeURIComponent(sessionId)}`);
        },
        [get],
    );

    return { createCheckout, getPaymentSessionStatus };
};

const PaymentServiceContext = createContext<ReturnType<typeof usePaymentService> | undefined>(undefined);

export const PaymentServiceProvider = ({ children }: { children: ReactNode }) => {
    const paymentService = usePaymentService();
    return (
        <PaymentServiceContext.Provider value={paymentService}>
            {children}
        </PaymentServiceContext.Provider>
    );
};

export const usePaymentServiceContext = () => {
    const context = useContext(PaymentServiceContext);
    if (context === undefined) {
        throw new Error('usePaymentServiceContext must be used within a PaymentServiceProvider');
    }
    return context;
};
