// src/pages/DashboardPage/BillingPage/invoicePrintModel.ts
// Pure assembly of one Invoice + the org Organization into the display strings PrintableInvoice renders.
// Reuses the frozen invoice readers (tax never re-derived from a live rate) and the shared FHIR
// formatters, so the only new logic here is composition - kept React-free and unit-tested. The logo is
// returned as the raw Attachment; PrintableInvoice resolves it to a src via usePhotoUrl (org logos carry
// a base64 thumbnail, so they resolve synchronously and print without a network round-trip).
import type { Attachment, Invoice, Organization, PaymentReconciliation } from 'fhir/r4';
import {
    readInvoiceLines, invoiceSubtotalCents, invoiceTaxCents, invoiceTotalCents, lineAmountCents,
} from '../../../utils/invoiceTransform';
import { formatMoney } from '../../../utils/money';
import { formatSingleAddress } from '../../../utils/fhirAddress';
import { formatFhirContactPoint } from '../../../utils/fhirContactPoint';
import { formatDate } from '../../../utils/dateUtils';
import { invoiceNumberOf, statusLabel, invoicePatientLabel } from './invoiceDisplay';
import { ORG_LOGO_EXTENSION_URL } from '../../../config/organizationExtensions';
import { paidCents, paymentHistory, remainingCents } from '../../../utils/paymentModel';
import type { InvoiceRefunds } from './useInvoiceRefunds';

export const getOrgLogoAttachment = (organization?: Organization | null): Attachment | undefined =>
    organization?.extension?.find((e) => e.url === ORG_LOGO_EXTENSION_URL)?.valueAttachment as Attachment | undefined;

export type InvoicePrintLine = { description: string; quantity: number; unitPrice: string; amount: string };

/** The payment ledger as the detail read it for this invoice: its outcome, and the payments when it answered. */
export type InvoiceLedger = {
    read: 'loading' | 'ready' | 'failed' | 'incomplete'; payments: PaymentReconciliation[]; refunds?: InvoiceRefunds;
};

/**
 * What the bill says was paid. Only a ledger that was read can say it: one that failed or had not answered yet is
 * said to be unknown, and nothing is worked out from the invoice's status, which a payment does not set.
 */
export type InvoicePrintLedger =
    | { kind: 'read'; rows: { date: string; method: string; amount: string }[]; paid: string; balance: string; receipt: boolean;
        refunded?: string; refundNote?: string }
    | { kind: 'unread'; note: string };

const LEDGER_FAILED = 'We could not load payments when this was printed, so what has been paid is not shown.';
const LEDGER_INCOMPLETE = 'We could not load all payments when this was printed, so what has been paid is not shown.';
const LEDGER_PENDING = 'Payments had not been read yet when this was printed, so what has been paid is not shown.';

export const invoiceRefundSummary = (totalPaid: number, refunds?: InvoiceRefunds) => {
    const exceedsPaid = refunds !== undefined && refunds.cents > totalPaid;
    const state = exceedsPaid ? 'unknown' : refunds?.state;
    const cents = exceedsPaid ? 0 : refunds?.cents ?? 0;
    const unconfirmed = state !== undefined && state !== 'ready';
    const label = cents === 0 ? undefined
        : unconfirmed ? 'Refund recorded' : cents === totalPaid ? 'Refunded' : 'Partially refunded';
    return { cents, state, label, unconfirmed };
};

const ledgerFor = (invoice: Invoice, ledger?: InvoiceLedger): InvoicePrintLedger => {
    if (!ledger || ledger.read === 'loading') return { kind: 'unread', note: LEDGER_PENDING };
    if (ledger.read === 'failed') return { kind: 'unread', note: LEDGER_FAILED };
    if (ledger.read === 'incomplete') return { kind: 'unread', note: LEDGER_INCOMPLETE };
    const balance = remainingCents(invoice, ledger.payments);
    if (invoice.status === 'balanced' && balance > 0) return { kind: 'unread', note: LEDGER_INCOMPLETE };
    const totalPaid = paidCents(ledger.payments);
    const { cents: refunded, unconfirmed: refundUnknown } = invoiceRefundSummary(totalPaid, ledger.refunds);
    return {
        kind: 'read',
        rows: paymentHistory(ledger.payments).reverse().map((payment) => ({
            date: formatDate(payment.dateISO),
            method: payment.method,
            amount: formatMoney(payment.amountCents),
        })),
        paid: formatMoney(totalPaid),
        balance: formatMoney(balance),
        receipt: invoice.status === 'balanced' && totalPaid > 0 && balance === 0 && refunded === 0 && !refundUnknown,
        ...(refunded > 0 && { refunded: formatMoney(refunded) }),
        ...(refundUnknown && { refundNote: 'We could not check refunds for all card payments when this was printed.' }),
    };
};

export type InvoicePrintModel = {
    orgName: string;
    orgAddress: string;
    orgPhone: string;
    logo?: Attachment;
    invoiceNumber: string;
    dateText: string;
    statusLabel: string;
    patientName: string;
    lines: InvoicePrintLine[];
    subtotal: string;
    tax?: string;
    total: string;
    ledger: InvoicePrintLedger;
};

export const buildInvoicePrintModel = (
    invoice: Invoice,
    organization?: Organization | null,
    ledger?: InvoiceLedger,
): InvoicePrintModel => {
    const taxCents = invoiceTaxCents(invoice);
    const refund = invoiceRefundSummary(paidCents(ledger?.payments ?? []), ledger?.refunds);
    const refundLabel = refund.label
        ?? (refund.unconfirmed && invoice.status === 'balanced' ? 'Payment recorded' : undefined);
    return {
        orgName: organization?.name ?? '',
        orgAddress: organization?.address?.[0] ? formatSingleAddress(organization.address[0]) : '',
        orgPhone: formatFhirContactPoint(organization?.telecom, 'phone', ', ', ''),
        logo: getOrgLogoAttachment(organization),
        invoiceNumber: invoiceNumberOf(invoice) ?? invoice.id ?? '',
        dateText: formatDate(invoice.date ?? invoice.meta?.lastUpdated),
        statusLabel: refundLabel ?? statusLabel(invoice.status),
        // - never a raw `Patient/<uuid>` on a document a patient can be handed.
        patientName: invoicePatientLabel(invoice),
        lines: readInvoiceLines(invoice).map((line) => ({
            description: line.description || 'Untitled line',
            quantity: line.quantity,
            unitPrice: formatMoney(line.unitPriceCents),
            amount: formatMoney(lineAmountCents(line)),
        })),
        subtotal: formatMoney(invoiceSubtotalCents(invoice)),
        ...(taxCents > 0 ? { tax: formatMoney(taxCents) } : {}),
        total: formatMoney(invoiceTotalCents(invoice)),
        ledger: ledgerFor(invoice, ledger),
    };
};
