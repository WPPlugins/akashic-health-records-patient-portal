import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Invoice, Organization } from 'fhir/r4';
import { useInvoiceServiceContext, useOrganizationServiceContext } from '../../../services';
import { compareVersions, onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
import { ownedRead } from '../../../utils/ownedRead';
import { owningPracticeOf } from '../../../utils/billOwner';

/** How many practices are read at once, and how long one practice's read (token, proof and every page) may take. */
export const PRACTICE_READS_IN_FLIGHT = 3;
export const PRACTICE_READ_DEADLINE_MS = 20_000;

/** A bill on the patients host whose practice is unknown says where it can be paid instead. */
export const PAY_FROM_PRACTICE_MESSAGE = 'Online payment is not available from this page yet. Pay this bill from your practice’s own patient portal, or at the practice.';

export type PatientBill = { invoice: Invoice; practiceId: string; practiceName?: string };
type Practice = { id: string; name?: string };

export type PatientBills = {
    /** Still asking: nothing below is a statement about the patient yet. */
    loading: boolean;
    bills: PatientBill[];
    /** Practices whose bills could not be read; their bills are not in `bills`, so the list is not complete. */
    failed: Practice[];
    /** Practices whose list stopped short of its last page. */
    truncated: Practice[];
    /** Bills a practice answered with that did not say they were its and this patient's; never shown. */
    unresolved: number;
    /** The practices themselves could not be found: there is no list to show at all. */
    discoveryFailed: boolean;
    /** Read again only what is unfinished: every practice when none were found, else the failed ones. */
    retry: () => void;
    /** Keep a verified practice-bound detail edition ahead of lagging searches. */
    acceptRead: (invoice: Invoice, practiceId: string, newlyIssued?: boolean) => void;
};

const practicesOf = (organizations: Organization[]): Practice[] => organizations
    .filter((organization) => Boolean(organization.id))
    .map((organization) => ({ id: organization.id as string, name: organization.name?.trim() || undefined }));

const EMPTY: Omit<PatientBills, 'retry' | 'acceptRead'> = { loading: true, bills: [], failed: [], truncated: [], unresolved: 0, discoveryFailed: false };

/**
 * A patient's bills on the patients host, where no practice is named: the practices that could hold one are found
 * first, then each is read through the existing practice-bound Invoice read with that practice named explicitly.
 * A practice that fails is named and its siblings still show; nothing partial is ever presented as complete. The
 * newest read owns the result: another viewer, another subject or a newer read retires the older one.
 */
export const usePatientBills = (patientId: string | undefined, enabled: boolean, reloadKey: number, recoveryKey = 0): PatientBills => {
    const { fetchBillingPractices } = useOrganizationServiceContext();
    const { fetchPatientInvoicesAtPractice } = useInvoiceServiceContext();
    const [state, setState] = useState<Omit<PatientBills, 'retry' | 'acceptRead'>>(EMPTY);
    const generation = useRef(0);
    const readRecovery = useRef(recoveryKey);
    // Every request this hook has out, so a replacement or unmount cancels them all at once.
    const inFlight = useRef(new Set<AbortController>());
    const [retryKey, setRetryKey] = useState(0);
    // A new viewer, even one reading the same patient id, starts a new read rather than leaving the old one retired.
    const [viewer, setViewer] = useState(0);
    const readScope = useMemo(() => ({ patientId, enabled, epoch: viewerEpoch(), editions: new Map<string, Invoice>(),
        issued: new Map<string, PatientBill>() }), [patientId, enabled, viewer]);
    const [publishedScope, setPublishedScope] = useState<typeof readScope>();
    const onlyFailed = useRef<{ scope: typeof readScope; practices: Practice[] }>();
    const currentScope = useRef(readScope);
    currentScope.current = readScope;
    const ownsRead = () => currentScope.current === readScope && readScope.epoch === viewerEpoch() && enabled && Boolean(patientId);
    const keyOf = (practiceId: string, invoiceId: string) => JSON.stringify([practiceId, invoiceId]);
    const reconcile = (bills: PatientBill[]) => bills.map((bill) => {
        const key = keyOf(bill.practiceId, bill.invoice.id as string);
        const held = readScope.editions.get(key);
        if (!held) return bill;
        if (compareVersions(held, bill.invoice) === 1) return { ...bill, invoice: held };
        if (compareVersions(bill.invoice, held) === 1) readScope.editions.set(key, bill.invoice);
        return bill;
    });
    const acceptRead = (invoice: Invoice, practiceId: string, newlyIssued = false) => {
        if (!ownsRead() || !invoice.id || invoice.subject?.reference !== `Patient/${patientId}`) return;
        const owner = owningPracticeOf(invoice);
        if ((newlyIssued && !owner) || (owner && owner !== practiceId)) return;
        const key = keyOf(practiceId, invoice.id);
        const held = readScope.editions.get(key);
        if (held && compareVersions(invoice, held) === -1) return;
        readScope.editions.set(key, invoice);
        if (newlyIssued) readScope.issued.set(key, { invoice, practiceId });
        setState((current) => {
            if (!ownsRead()) return current;
            const present = current.bills.some((bill) => keyOf(bill.practiceId, bill.invoice.id as string) === key);
            const bills = newlyIssued && !present ? [...current.bills, { invoice, practiceId }] : current.bills;
            return { ...current, bills: reconcile(bills) };
        });
    };

    // Another person signed in, or another subject switched to: nothing read for the last one survives.
    useEffect(() => onViewerChange(() => {
        generation.current += 1;
        inFlight.current.forEach((controller) => controller.abort());
        onlyFailed.current = undefined;
        setState(EMPTY);
        setViewer((epoch) => epoch + 1);
    }), []);

    useEffect(() => {
        generation.current += 1;
        const mine = generation.current;
        const owns = () => generation.current === mine && ownsRead();
        const requests = inFlight.current;
        const owned = { deadlineMs: PRACTICE_READ_DEADLINE_MS, owns, track: requests };
        if (!enabled || !patientId) {
            setState(EMPTY);
            return;
        }
        const retrying = onlyFailed.current?.scope === readScope ? onlyFailed.current.practices : undefined;
        onlyFailed.current = undefined;
        const recovering = readRecovery.current !== recoveryKey;
        readRecovery.current = recoveryKey;
        setPublishedScope(readScope);

        const run = async () => {
            let practices = retrying;
            if (!retrying) {
                if (!recovering) setState(EMPTY);
                try {
                    practices = practicesOf(await ownedRead((request) => fetchBillingPractices(request), owned));
                } catch (discoveryError) {
                    console.error('Bills: the practices could not be found:', discoveryError);
                    if (owns()) setState({ ...EMPTY, loading: false, discoveryFailed: true });
                    return;
                }
                if (!owns()) return;
            } else {
                setState((current) => ({ ...current, loading: true }));
            }

            const queue = [...(practices ?? [])];
            const read: Array<{ practice: Practice; bills: Invoice[]; unresolved: number; truncated: boolean } | { practice: Practice; failed: true }> = [];
            const next = async (): Promise<void> => {
                while (owns() && queue.length) {
                    const practice = queue.shift() as Practice;
                    try {
                        const answer = await ownedRead(
                            (request) => fetchPatientInvoicesAtPractice(patientId, practice.id, request),
                            owned,
                        );
                        read.push({ practice, bills: answer.invoices, unresolved: answer.unresolved, truncated: answer.truncated });
                    } catch (readError) {
                        console.error(`Bills: Organization/${practice.id} could not be read:`, readError);
                        read.push({ practice, failed: true });
                    }
                }
            };
            await Promise.all(Array.from({ length: Math.min(PRACTICE_READS_IN_FLIGHT, queue.length) }, () => next()));
            if (!owns()) return;

            const answered = read.filter((entry): entry is Extract<typeof entry, { bills: Invoice[] }> => 'bills' in entry);
            const fresh = answered.flatMap(({ practice, bills }) => bills.map((invoice) => ({ invoice, practiceId: practice.id, practiceName: practice.name })));
            const readIds = new Set(read.map((entry) => entry.practice.id));
            for (const bill of fresh) readScope.issued.delete(keyOf(bill.practiceId, bill.invoice.id as string));
            const arrivals = [...readScope.issued.values()].map(bill => ({ ...bill,
                practiceName: practices?.find(practice => practice.id === bill.practiceId)?.name,
            }));
            setState((current) => owns() ? ({
                loading: false,
                discoveryFailed: false,
                // A retry keeps what the other practices already answered and replaces only what it read again.
                bills: reconcile([
                    ...(retrying ? current.bills.filter((bill) => !readIds.has(bill.practiceId)
                        && !readScope.issued.has(keyOf(bill.practiceId, bill.invoice.id as string))) : []),
                    ...fresh, ...arrivals,
                ]),
                failed: [
                    ...(retrying ? current.failed.filter((practice) => !readIds.has(practice.id)) : []),
                    ...read.filter((entry) => 'failed' in entry).map((entry) => entry.practice),
                ],
                truncated: [
                    ...(retrying ? current.truncated.filter((practice) => !readIds.has(practice.id)) : []),
                    ...answered.filter((entry) => entry.truncated).map((entry) => entry.practice),
                ],
                unresolved: (retrying ? current.unresolved : 0) + answered.reduce((sum, entry) => sum + entry.unresolved, 0),
            }) : current);
        };
        void run();
        return () => {
            generation.current += 1;
            requests.forEach((controller) => controller.abort());
        };
        // fetch* identities churn with their providers' caches; the read is keyed on who and what is asked.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [patientId, enabled, reloadKey, retryKey, viewer, recoveryKey]);

    const visible = publishedScope === readScope && ownsRead() ? state : EMPTY;
    const shown = useRef(visible);
    shown.current = visible;
    const retry = useCallback(() => {
        const current = shown.current;
        onlyFailed.current = current.discoveryFailed || current.failed.length === 0
            ? undefined : { scope: currentScope.current, practices: current.failed };
        setRetryKey((key) => key + 1);
    }, []);

    return { ...visible, retry, acceptRead };
};
