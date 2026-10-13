// Pure, React-free helpers for the patient-portal payment redirect flow (Invoicing Phase 3, Slice B -
// direct patient payments, BYO processor). Kept dependency-free so it unit-tests without dragging the
// services barrel, and so the checkout/return logic is verifiable in isolation.
import { formatMoney, parseDollarsToCents } from './money';

// The server surfaces four distinct failure codes from POST /payment/checkout; the UI reacts to each
// differently (pay-at-desk vs. a soft error), so we classify rather than showing one generic wall.
export type CheckoutFailureReason =
    | 'no_payment_gateway' // 409 - org has not connected a processor fall back to pay-at-desk
    | 'invoice_not_payable' // 409 - invoice is not in an `issued` state
    | 'invalid_redirect_url' // 400 - successUrl/cancelUrl host failed the server's allow-list check
    | 'payments_unavailable' // 409 - the practice's processor account cannot take payments now
    | 'payment_in_progress' // 409 - another checkout already holds this balance until it completes or expires
    | 'not_permitted' // 403 forbidden - this person may not pay this invoice online; a retry is refused the same way
    | 'error'; // anything else (5xx / network / unexpected)

// HttpService (services/HttpService.tsx) swallows the JSON error body into the thrown Error's message,
// prefixed "Request failed: ", so we can only match on the server's error-code SUBSTRING, not a parsed
// field. Match order is irrelevant (the codes are mutually exclusive), but keep no_payment_gateway first
// since it is the common, expected branch. A refusal needs both the 403 and the server's `forbidden` code: a
// signed-out 401 or a 403 for a missing practice is not this person being refused payment.
export const classifyCheckoutError = (status: number, message: string): CheckoutFailureReason => {
    const m = message ?? '';
    if (m.includes('no_payment_gateway')) return 'no_payment_gateway';
    if (m.includes('invoice_not_payable')) return 'invoice_not_payable';
    if (m.includes('invalid_redirect_url')) return 'invalid_redirect_url';
    if (m.includes('payments_unavailable')) return 'payments_unavailable';
    if (m.includes('payment_in_progress')) return 'payment_in_progress';
    if (status === 403 && m.includes('forbidden')) return 'not_permitted';
    return 'error';
};

// Build the same-origin portal URLs handed to the checkout endpoint as successUrl/cancelUrl.
//
// We KEEP the current route (window.location.hash) because the app is a HashRouter SPA: dropping the
// hash would return the patient to the default route instead of the invoices page where the return poll
// is mounted. We DROP any existing query string (callers pass window.location.{origin,pathname,hash}) so
// a stale session_id is never re-sent. The server appends `session_id={CHECKOUT_SESSION_ID}` itself and
// validates only the HOST against the org's configured portal host, so path + fragment are free to vary.
export const buildCheckoutUrls = (
    origin: string,
    pathname: string,
    hash: string,
): { successUrl: string; cancelUrl: string } => {
    const base = `${origin}${pathname}${hash}`;
    return { successUrl: base, cancelUrl: base };
};

// Extract Stripe's checkout session id from the returned URL. Because the app is a HashRouter SPA, the
// server-appended `session_id=` may land on the REAL query string (`?session_id=`) OR inside the fragment
// (`#/invoices?session_id=`) depending on whether the successUrl carried a hash - so we scan the whole
// href for a `session_id` query param rather than reading window.location.search alone.
export const parseReturnSessionId = (href: string): string | null => {
    const match = /[?&]session_id=([^&#]+)/.exec(href ?? '');
    return match ? decodeURIComponent(match[1]) : null;
};

// Remove the session_id (and our optional pay=cancelled marker) from a URL so a manual refresh doesn't
// re-trigger the poll, tidying any dangling separators left behind. Operates on the string form so it
// works identically whether the params sit on the query string or inside a HashRouter fragment.
export const stripPaymentReturnParams = (href: string): string => {
    let out = href ?? '';
    out = out.replace(/([?&])session_id=[^&#]*/g, '$1');
    out = out.replace(/([?&])pay=[^&#]*/g, '$1');
    out = out.replace(/([?&])&+/g, '$1'); // collapse "?&""?" and "&&""&"
    out = out.replace(/[?&]$/g, ''); // drop a now-empty trailing "?" or "&"
    return out;
};

// POST /payment/checkout request body (Task 9 - partial pay). `amountCents` is OMITTED (not sent as
// `undefined`) when not provided, matching the server contract: absent -> charge the full remaining
// balance; present -> a specific amount, which the server re-validates (<= remaining, and a partial
// amount < remaining requires the invoice's allowPartialPay) - the client never assumes its own check
// was the real gate.
export type CheckoutRequestBody = {
    invoiceId: string;
    successUrl: string;
    cancelUrl: string;
    amountCents?: number;
};

export const buildCheckoutRequestBody = (
    invoiceId: string,
    successUrl: string,
    cancelUrl: string,
    amountCents?: number,
): CheckoutRequestBody => {
    const body: CheckoutRequestBody = { invoiceId, successUrl, cancelUrl };
    if (amountCents !== undefined) {
        body.amountCents = amountCents;
    }
    return body;
};

// Client-side validation for the patient portal's "Pay a different amount" input (Task 9). This is UX
// only - a disabled button / inline hint before submit - never the real boundary; the server re-validates
// amountCents against the remaining balance and the invoice's allowPartialPay independently. Parses the
// same way the invoice line editor does (parseDollarsToCents: dollars text -> integer cents), then
// range-checks against the remaining balance (also integer cents).
export type PartialPayValidation = { ok: true; cents: number } | { ok: false; error: string };

export const parsePartialPayAmount = (input: string, remainingCents: number): PartialPayValidation => {
    const cents = parseDollarsToCents(input);
    if (cents === undefined) {
        return { ok: false, error: 'Enter an amount.' };
    }
    if (cents <= 0) {
        return { ok: false, error: 'Enter an amount greater than $0.' };
    }
    if (cents > remainingCents) {
        return { ok: false, error: `Cannot exceed ${formatMoney(remainingCents)} remaining.` };
    }
    return { ok: true, cents };
};
