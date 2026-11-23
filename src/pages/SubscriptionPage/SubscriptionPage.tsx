import { paymentReturnSubject, retainPaymentReturn } from '../../utils/paymentReturnSession';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Receipt } from 'lucide-react';
import { useHttpService, useAuthServiceContext } from '../../services';
import { useBillingContext } from '../../services/BillingContext.tsx';
import { AppHeader, AppSpinner, ScrollableTab } from '../../components';
import { environment } from '../../environments/environment.ts';
import { formatMoney } from '../../utils/money';
import { describeServerRefusal } from '../../utils/serverRefusalMessage';
import { buildSubscriptionRows, computeDraftDelta, type SubscriptionRowKey } from './subscriptionRows';
import { StripeCheckoutModal } from './StripeCheckoutModal';
import { proratedChangeMessage, UpcomingBill } from './UpcomingBill';
import { parseBillCredits, type BillCredits } from './billCredits';
import { CheckAgainButton, CheckoutOutcome, receiptsNoteMessage, slowSettlementMessage, type CheckoutOutcomeState } from './CheckoutOutcome';
import { useFoundingCheck, useOwnerSession, usePurchaseRecovery, type ReadReceipts } from './usePurchaseRecovery';
import { useClinicianPriceCheck } from './useClinicianPriceCheck';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import DiscardChangesDialog from '../../components/DiscardChangesDialog/DiscardChangesDialog';
import { checkFounding, foundingSentence, isFoundingState, practiceBillingAddress } from '../../lib/billingCheckout.ts';
import { PracticeBillingAddress } from '../../components/PracticeBillingAddress';
import { isPermanentDenial } from '../../utils/fetchFailureMessage.ts';
import { chargeDateLabel } from './chargeDate';
import { practiceTimeZoneOf } from '../../utils/practiceTimezone';
import { describeReceipt, type Receipt as ReceiptRow } from './receiptRows';
import SubscriptionRowItem from './SubscriptionRowItem';
import InsuranceClaimsFundingPanel from './InsuranceClaimsFundingPanel';
import { purchaseNeedsConfirmation } from './purchaseConfirmation';
import { resolveSubscriptionWarning } from '../../components/SubscriptionWarningBanner/subscriptionWarningCopy';
import { useSponsoredBilling } from '../../components/SubscriptionWarningBanner/useSponsoredBilling';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '../../components/ui/alert-dialog';

// THE SETTLED SUBSCRIPTION PAGE - §4, approved by Spencer 2026-08-14.
//
// A SUBSCRIPTION PAGE IS A BILL YOU CAN READ AND ACT ON. What this replaces was a plan pill, a status
// pill, one storage meter, two buttons and - on paid plans - the raw Stripe subscription and customer
// ids. It never stated a price, a total or a renewal date, and the core revenue line (clinician seats)
// was not on it at all.
//
// THE PAGE IS THE UPGRADE VIEW (decision 1). No "Upgrade Plan" button that navigates away, no
// separate add-ons page, no second screen to keep in step. That is not only fewer clicks: it makes the
// defect that raised this card structurally hard to repeat. If every purchasable thing is a row on a
// page an admin always sees, a MISSING one is obvious.
//
// NO "Custom Plan" (decision 12). That was not a plan name, it was a shrug, and it told a practice we
// did not know what they had bought.

const encodeForStripe = (value: string): string =>
    btoa(value).replace(/\+/g, '_').replace(/\//g, '-').replace(/=/g, '');

/**
 * THREE STATES, NOT TWO. `undefined` means "we have not looked yet", `null` means "we looked and
 * could not find out", and an array - including an empty one - is an answer. Collapsing the middle one
 * into `[]` is what makes a failed read say "you have no receipts", which is a false statement about a
 * practice's money and the exact class the server's 502 exists to keep distinguishable.
 */
type ReceiptRead = {
    owner: number;
    rows: ReceiptRow[] | null;
    status: 'loaded' | 'unreadable' | 'refused';
    more?: boolean;
    refundsIncomplete?: boolean;
};

/** How long the checkout request may take before the page says what it knows about it. */
const CHECKOUT_ALLOWANCE_MS = 30_000;
/** How long the page's own receipts read may take before the list says it could not load. */
const RECEIPTS_ALLOWANCE_MS = 30_000;

const SENT_UNANSWERED = 'We did not hear back about this change, so we cannot say whether it went through. Check your subscription and receipts before trying again.';
const UPDATED_UNREAD = 'Your change was made. We could not refresh your billing details just now, so the figures above may be out of date.';
const SENT_FAILED_UNSURE = 'Billing reported a problem with this change, so we cannot say whether it went through. Check your subscription and receipts before trying again.';
const statusOf = (error: unknown): number | undefined => {
    const status = (error as { status?: unknown } | null | undefined)?.status;
    return typeof status === 'number' ? status : undefined;
};
// Only these answers prove the change was refused before anything was applied: a 409 is the checkout's refusal
// contract, and a named `reason` is a refusal the handler wrote itself. Any other status can follow an applied change.
const refusedBeforeEffect = (error: unknown): boolean => {
    const status = statusOf(error);
    if (status === undefined || status >= 500) return false;
    if (status === 409) return true;
    const reason = ((error as { body?: unknown } | null | undefined)?.body as { reason?: unknown } | null | undefined)?.reason;
    return typeof reason === 'string' && reason.length > 0;
};
// The checkout's answer when it could not confirm where a founding stands; it states that nothing more was charged.
const foundingUnconfirmed = (error: unknown): string | undefined => {
    const body = (error as { body?: unknown } | null | undefined)?.body as { code?: unknown; error?: unknown } | null | undefined;
    return body?.code === 'FOUNDING_UNCONFIRMED' && typeof body.error === 'string' ? body.error : undefined;
};

const SubscriptionPage: React.FC = () => {
    const { get, post } = useHttpService();
    const { userRole, USER_ROLES, currentOrganization, currentUser, actingAsSessionRef, credentialEpoch, actingAs } = useAuthServiceContext();
    const address = practiceBillingAddress(currentOrganization);
    const [usePracticeAddress, setUsePracticeAddress] = useState(false);
    useEffect(() => { setUsePracticeAddress(false); }, [currentOrganization?.id, currentUser?.fhir?.id]);
    // Billing is the practice's, so its dates are the practice's calendar days.
    const practiceZone = practiceTimeZoneOf(currentOrganization) ?? undefined;
    const {
        baseLimits, addOnPricing, usage, billingStatus, billingMode,
        subscription, otherActiveSubscriptions, clinicianCount, clinicianCountSettling, clinicianBillingPending, addOns, isLoading, billingChecked, refreshBilling,
        smsTransactionalConfigured, smsPurchaseAvailable, dunning, billingOwner,
    } = useBillingContext();
    const isAdminViewer = userRole === USER_ROLES.ADMIN;
    const sponsorship = useSponsoredBilling(billingMode, isAdminViewer && Boolean(dunning) && dunning?.stage !== 'none');

    // The sentence a failing subscription gets is the one written for it, never the status token.
    // This printed "Your subscription is grace." to an administrator a week from losing access: no
    // failure named, no deadline, nothing to press. `resolveSubscriptionWarning` already holds the
    // wording, the days remaining and the admin/non-admin split.
    const subscriptionNotice = useMemo(() => {
        if (!billingStatus || billingStatus === 'active' || billingStatus === 'free_basic') return null;
        const warning = resolveSubscriptionWarning(dunning, isAdminViewer, sponsorship);
        if (warning) return warning.message;
        // A live dunning stage it withheld (admin-only, read in another hat) is a practice still working,
        // not an inactive one; only a state the resolver has nothing to say about gets the fallback.
        if (dunning && dunning.stage !== 'none') return null;
        return 'Your subscription is not active. Update your payment method to restore access.';
    }, [billingStatus, dunning, isAdminViewer, sponsorship?.owner]);
    const [requestedDraft, setDraft] = useState<Partial<Record<SubscriptionRowKey, number>>>({});
    const [leaving, setLeaving] = useState<{ owner: number; proceed: () => void } | null>(null);
    const [committingOpening, setCommittingOpening] = useState<number | null>(null);
    const committing = committingOpening !== null;
    const checkoutAbort = useRef<AbortController | null>(null);
    useEffect(() => () => { checkoutAbort.current?.abort(); }, []);
    const [commitError, setCommitError] = useState<string | null>(null);
    // What a change the server acknowledged still needs said once the draft and its bar are gone.
    const [changeNote, setChangeNote] = useState<string | null>(null);
    const [portalLoading, setPortalLoading] = useState(false);
    // A DEAD BUTTON IS WORSE THAN A REFUSED ONE. The failure below used to reach a console.error and
    // nothing else, so an administrator who could not open their card saw the spinner stop and no
    // reason at all - and this product's own rule is that a refusal renders as a refusal.
    const [portalError, setPortalError] = useState<string | null>(null);
    const [receiptRead, setReceiptRead] = useState<ReceiptRead>();
    const [creditRead, setCreditRead] = useState<{ owner: number; value: BillCredits | null } | null>(null);
    // - the embedded payment modal, and the honest wait after it.
    const [checkoutSecret, setCheckoutSecret] = useState<string | null>(null);
    // After the payment the dialog stays: pending until our state agrees, then what was added.
    const [checkoutOutcome, setCheckoutOutcome] = useState<CheckoutOutcomeState | null>(null);
    // Every receipts read - the page's own, after a confirmation, and inside Check again - goes through here. Only the
    // latest read may publish, only for the owner it named, only while its caller still wants it and only by its
    // deadline; starting a read ends the one before it.
    const ownerIsLive = useOwnerSession(billingOwner.generation, actingAsSessionRef);
    const receiptsSeq = useRef(0);
    const receiptsAbort = useRef<AbortController | null>(null);
    useEffect(() => () => { receiptsSeq.current += 1; receiptsAbort.current?.abort(); }, []);
    const readReceipts: ReadReceipts = async (owner, deadline, stillWanted, signal) => {
        if (!ownerIsLive(owner.generation) || !stillWanted() || signal?.aborted) return 'retired';
        const seq = ++receiptsSeq.current;
        receiptsAbort.current?.abort();
        setCreditRead({ owner: owner.generation, value: null });
        const controller = new AbortController();
        receiptsAbort.current = controller;
        if (signal?.aborted) controller.abort();
        signal?.addEventListener('abort', () => controller.abort(), { once: true });
        const live = () => receiptsSeq.current === seq && ownerIsLive(owner.generation) && stillWanted();
        const timer = window.setTimeout(() => controller.abort(), Math.max(0, deadline - Date.now()));
        const transport = {
            organizationId: owner.practiceId ?? undefined,
            signal: controller.signal,
            // Also refused once the allowance has elapsed, even before its timer has run: nothing is sent late.
            admit: () => {
                if (controller.signal.aborted || !live() || Date.now() >= deadline) throw new DOMException('Receipts read ended.', 'AbortError');
            },
        };
        type InvoiceAnswer = { receipts?: ReceiptRow[]; hasMore?: boolean; billCredits?: unknown; refundsIncomplete?: boolean };
        let answer: { response: InvoiceAnswer } | { error: unknown };
        try {
            // The deadline settles the read at once, whatever the request is still waiting on.
            answer = { response: await new Promise<InvoiceAnswer>((resolve, reject) => {
                controller.signal.addEventListener('abort', () => reject(new DOMException('Receipts read ended.', 'AbortError')), { once: true });
                get<InvoiceAnswer>(environment.apiUrl + '/Stripe/invoices', transport).then(resolve, reject);
            }) };
        } catch (error) {
            answer = { error };
        } finally {
            window.clearTimeout(timer);
            if (receiptsAbort.current === controller) receiptsAbort.current = null;
        }
        if (!live()) return 'retired';
        // A list never loaded shows as unreadable rather than loading for ever; a loaded one is kept.
        const failed = (read: 'unreadable' | 'refused') => {
            setCreditRead({ owner: owner.generation, value: { state: 'unavailable' } });
            setReceiptRead((current) => current?.owner === owner.generation
                ? { ...current, status: read }
                : { owner: owner.generation, rows: null, status: read });
            return read;
        };
        if (Date.now() >= deadline) return failed('unreadable');
        if ('error' in answer) {
            const status = (answer.error as { status?: unknown } | null | undefined)?.status;
            return failed(typeof status === 'number' && isPermanentDenial(status) ? 'refused' : 'unreadable');
        }
        // NO `?? []`. An absent list is a read that did not answer, and coalescing it here reintroduces the false empty.
        if (!Array.isArray(answer.response?.receipts)) return failed('unreadable');
        setReceiptRead({ owner: owner.generation, rows: answer.response.receipts, status: 'loaded',
            more: answer.response.hasMore === true, refundsIncomplete: answer.response.refundsIncomplete === true });
        setCreditRead({ owner: owner.generation, value: parseBillCredits(answer.response.billCredits) });
        return 'loaded';
    };
    const recovery = usePurchaseRecovery({
        billingOwner,
        ownerIsLive,
        refreshBilling,
        readReceipts,
        onConfirmed: (confirmed) => {
            setCheckoutOutcome((current) => (current ? { phase: 'confirmed', ...confirmed } : current));
            setDraft({});
        },
        // Another viewer, practice, acting-as or session: nothing of the last purchase stays actionable.
        onRetired: () => {
            checkoutAbort.current?.abort();
            setCommittingOpening(null);
            setDraft({});
            setPendingConfirm(false);
            setLeaving(null);
            setCommitError(null);
            setChangeNote(null);
            setCheckoutOutcome(null);
            setCheckoutSecret(null);
            setReceiptRead(undefined);
            setCreditRead(null);
        },
    });

    const foundingCheck = useFoundingCheck({
        wanted: isAdminViewer && billingChecked && billingMode === 'free_basic',
        owner: billingOwner.generation,
        ownerIsLive,
        check: (signal) => checkFounding((url, data) => post(url, data, { organizationId: billingOwner.practiceId ?? undefined, signal })),
    });
    const foundingStanding = foundingCheck.state;
    const confirmingPurchase = purchaseNeedsConfirmation(foundingCheck, recovery.phase);
    const unpaidCheckout = foundingCheck.status === 'ready' && foundingStanding === 'pending';
    const showPurchaseStatus = confirmingPurchase || unpaidCheckout;
    useEffect(() => {
        if (foundingStanding === 'provider-complete') void refreshBilling().catch(() => undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [foundingStanding, foundingCheck.revision]);

    // The page's own read, once per owner.
    useEffect(() => {
        void readReceipts(billingOwner, Date.now() + RECEIPTS_ALLOWANCE_MS, () => true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [billingOwner]);

    const rows = useMemo(() => {
        if (!addOnPricing || !baseLimits) return [];
        return buildSubscriptionRows({
            pricing: {
                unitPriceCents: addOnPricing.unitPriceCents ?? {},
                smsRegistrationOneTimeCents: addOnPricing.smsRegistrationOneTimeCents,
            },
            addOns: addOns ?? {},
            baseLimits,
            usage: {
                storageBytesUsed: usage?.storageBytesUsed ?? 0,
                // THE DAY A COUNTER EXISTS HAS ARRIVED, and this stayed unpassed after it did. The
                // server keeps a monthly per-organization count, refuses the video session past the
                // allowance with a 402, and sends the derived allowance in `usage.telehealth`. The
                // comment that used to sit here said nothing counted them and promised the meter would
                // appear the day something did. It does, so it does.
                //
                // STILL UNDEFINED RATHER THAN 0 WHEN THE SERVER SAYS NOTHING. An older api omits the
                // field, and "0 / 20 used" would assert a practice has hosted none - the
                // measurement-we-never-took mistake this surface has shipped four times.
                telehealthVisitsThisMonth: usage?.telehealth?.used,
            },
            clinicianCount,
            clinicianCountSettling,
            smsTransactionalConfigured,
            smsPurchaseAvailable,
        });
    }, [addOnPricing, addOns, baseLimits, usage, clinicianCount, clinicianCountSettling, smsTransactionalConfigured, smsPurchaseAvailable]);

    const smsSelectionUnavailable = smsPurchaseAvailable !== true
        && (requestedDraft.smsReminders ?? 0) > (addOns?.smsReminders ?? 0);
    const draft = useMemo(() => smsSelectionUnavailable
        ? { ...requestedDraft, smsReminders: undefined }
        : requestedDraft, [requestedDraft, smsSelectionUnavailable]);
    const delta = useMemo(() => computeDraftDelta(rows, draft), [rows, draft]);
    const nextChangedCharge = delta.deltaCents !== 0 && delta.newTotalCents > 0
        && subscription?.nextChargeAt && !subscription.cancelAtPeriodEnd
        ? chargeDateLabel(subscription.nextChargeAt, subscription.nextChargeInstant, practiceZone)
        : undefined;
    const reviewButtonLabel = delta.deltaCents > 0 || delta.oneTimeCents > 0 ? 'Review & pay' : 'Review changes';
    const onlyChangedRow = delta.changedKeys.length === 1
        ? rows.find(row => row.key === delta.changedKeys[0])
        : undefined;
    const turningOffRow = onlyChangedRow && onlyChangedRow.quantity > 0 && draft[onlyChangedRow.key] === 0
        ? onlyChangedRow
        : undefined;

    // ONLY THE ROWS THAT MULTIPLY ARE AFFECTED. SMS, campaigns and the scribe are priced per
    // organization, so a settling clinician count says nothing about them and withholding their price
    // would be a refusal with no cause - the opposite defect, and the one that reads as a broken screen.
    const priceIsSettling = delta.changedKeys.some((key) => rows.find((row) => row.key === key)?.unit === 'clinician')
        && (clinicianCountSettling || typeof clinicianCount !== 'number' || !Number.isSafeInteger(clinicianCount) || clinicianCount < 0);
    const priceCheck = useClinicianPriceCheck({ wanted: priceIsSettling, owner: billingOwner.generation, ownerIsLive, read: refreshBilling });
    const hasChanges = delta.changedKeys.length > 0;
    useLeaveGuard(hasChanges, proceed => setLeaving({ owner: billingOwner.generation, proceed }));
    useEffect(() => { if (!hasChanges) setLeaving(null); }, [hasChanges]);

    // - AFTER THE PAYMENT, WAIT FOR *OUR* STATE.
    //
    // Stripe's `onComplete` means Stripe accepted the card. It does NOT mean the practice has what they
    // bought, and the gap is measurable: on the payment that motivated this card Stripe accepted at
    // 02:23:18Z and our BillingProfile did not reflect it until 02:24:23Z - 65 seconds. Announcing the new
    // plan from the callback would have been wrong for over a minute, and on that same payment the
    // entitlement never turned on at all, so it would have been wrong about the capability too.
    //
    // THE SETTLE CONDITION IS THE ADMIN'S OWN REQUEST, not a status string: the draft they submitted no
    // longer differs from what the server says they have. That is the only statement worth making, and it
    // is true whether the change was an upgrade, a downgrade or a swap that left the total unchanged.

    const handleRowChange = (key: SubscriptionRowKey, quantity: number) => {
        setCommitError(null);
        setDraft((current) => ({ ...current, [key]: quantity }));
    };

    // THE REVIEW HALF OF "REVIEW & PAY", WHICH THE BUTTON PROMISED AND DID NOT DO.
    //
    // The screen says at the top: "Adjust anything here - nothing is charged until you review and pay."
    // Pressing the button went straight to `/Stripe/checkout`, and when the server answers by UPDATING an
    // existing subscription - no clientSecret, no checkoutUrl - the change was simply applied and the
    // page refreshed. A practice's bill went from $80.00 to $179.00 a month with no dialog, no summary
    // and no confirmation, and the same press in reverse took it back. Only the path that opens Stripe's
    // own embedded form ever asked anything, so whether money moved silently depended on which branch
    // the server happened to take.
    //
    // `Discard changes` sitting beside it is the tell that a review step was always intended.
    //
    // THE PATTERN IS THE ONE THIS PRODUCT ALREADY USES for a costly action, one screen away: the
    // clinician-seat confirm states the amount and what it takes the total to, and names the money in
    // its action. Everything this needs to say is already computed for the footer - what changed, the
    // delta, any one-time fee, and the new monthly total - so the dialog states the same facts the
    // footer does rather than deriving a second set that could disagree with it.
    const [pendingConfirm, setPendingConfirm] = useState(false);

    useEffect(() => {
        if (!smsSelectionUnavailable) return;
        // Discard the SMS selection so it cannot come back when availability returns.
        setDraft((current) => ({ ...current, smsReminders: undefined }));
        setPendingConfirm(false);
    }, [smsSelectionUnavailable]);

    const handleReviewAndPay = async () => {
        if (confirmingPurchase || smsSelectionUnavailable || !hasChanges) return;
        setPendingConfirm(false);
        // Sent only for the owner and practice it was prepared under, within its allowance. Whether it was sent
        // decides what a timeout may say, and its answer, error and busy state belong to this opening alone.
        // A press kept from an earlier owner, session or mount opens nothing.
        const opening = recovery.beginOpening();
        if (!opening) return;
        setCommitError(null);
        setChangeNote(null);
        setCommittingOpening(opening.seq);
        receiptsSeq.current += 1;
        receiptsAbort.current?.abort();
        setCreditRead({ owner: opening.owner, value: null });
        checkoutAbort.current?.abort();
        const controller = new AbortController();
        checkoutAbort.current = controller;
        const deadline = Date.now() + CHECKOUT_ALLOWANCE_MS;
        let admissions = 0;
        let paymentOpened = false;
        let timedOut = false;
        // The server applied the change; nothing after this may say it was refused or not charged.
        let acknowledged = false;
        const expired = () => Date.now() >= deadline;
        const timer = window.setTimeout(() => { timedOut = true; controller.abort(); }, CHECKOUT_ALLOWANCE_MS);
        const transport = {
            organizationId: opening.practiceId ?? undefined,
            signal: controller.signal,
            // HttpService admits before preparing and again immediately before sending, so a second admission is a send.
            // An elapsed allowance refuses even before its timer has run, so a held preparation is never sent late.
            admit: () => {
                if (controller.signal.aborted || !recovery.openingIsCurrent(opening)) throw new DOMException('Checkout ended.', 'AbortError');
                if (expired()) {
                    timedOut = true;
                    throw new DOMException('Checkout ran out of time.', 'AbortError');
                }
                admissions += 1;
            },
        };
        const bounded = <T,>(pending: Promise<T>) => new Promise<T>((resolve, reject) => {
            controller.signal.addEventListener('abort', () => reject(new DOMException('Checkout ended.', 'AbortError')), { once: true });
            pending.then(resolve, reject);
        });
        try {
            // Only the DELTA is sent - the server applies it against what the subscription already
            // carries, so a row the admin did not touch is never re-purchased.
            const changes = Object.fromEntries(
                delta.changedKeys.map((key) => [key, (draft[key] ?? 0) - (rows.find((r) => r.key === key)?.quantity ?? 0)]),
            );
            const response = await bounded(post<{ checkoutUrl?: string; clientSecret?: string; updated?: boolean; error?: string; state?: unknown }>(
                `${environment.apiUrl}/Stripe/checkout`,
                {
                    addOns: changes,
                    billingEmail: currentUser?.cognito?.email,
                    ...(usePracticeAddress && address ? { billingAddress: address } : {}),
                    successUrl: `${window.location.origin}${window.location.pathname}#/dashboard/subscription`,
                    cancelUrl: window.location.href,
                    // - pay in a modal rather than being thrown to checkout.stripe.com.
                    embedded: true,
                    /* THE NUMBER THIS SCREEN PRICED AGAINST, so the server can refuse if it has moved.
                       The clinician count is derived from a search index that lags a seat change by a
                       minute or two, so a quote and a charge built either side of that window disagree
                       - the admin sees one figure, presses a button naming it, and is asked for another.
                       IT DECIDES NOTHING. The server reads the count itself and prices from its own
                       read; this states what was displayed so the two can be compared. Sending the
                       price instead would be the client deciding what a practice is billed, which is
                       the thing every comment in this area refuses. */
                    quotedClinicianCount: clinicianCount,
                },
                transport,
            ));

            if (!recovery.openingIsCurrent(opening)) return;
            if (Date.now() >= deadline) {
                timedOut = true;
                throw new DOMException('Checkout answered after its allowance.', 'AbortError');
            }
            if (response.clientSecret) {
                const admitted = recovery.admitOpening(opening, {
                    added: delta.changedKeys
                        .filter((key) => (draft[key] ?? 0) > (rows.find((r) => r.key === key)?.quantity ?? 0))
                        .map((key) => rows.find((r) => r.key === key)?.name ?? '')
                        .filter(Boolean),
                    previousTotalCents: subscription?.monthlyTotalCents ?? 0,
                    requested: Object.fromEntries(delta.changedKeys.map((key) => [key, draft[key] ?? 0])),
                    secret: response.clientSecret,
                });
                if (admitted) {
                    paymentOpened = true;
                    setCheckoutOutcome(null);
                    setCheckoutSecret(response.clientSecret);
                }
                return;
            }
            if (response.checkoutUrl) {
                setCommitError('We could not open the payment form here. Nothing has been charged.');
                return;
            }
            // A purchase the server already holds for this practice: nothing was applied, so the draft stays.
            if (isFoundingState(response.state)) {
                setChangeNote(foundingSentence(response.state));
                if (response.state === 'provider-complete') await bounded(refreshBilling({ signal: controller.signal, deadline })).catch(() => undefined);
                return;
            }
            // An ordinary update the server applied. Its follow-up read keeps this opening's cancellation and allowance.
            if (response.updated !== true) throw new Error('Billing did not confirm the requested change.');
            acknowledged = true;
            const addsRecurringCharge = rows.some(row => delta.changedKeys.includes(row.key)
                && (draft[row.key] ?? 0) > row.quantity && row.unitPriceCents > 0 && row.unitMultiplier > 0);
            setChangeNote(addsRecurringCharge
                ? proratedChangeMessage(subscription?.nextChargeAt, subscription?.nextChargeInstant, practiceZone)
                : 'Your subscription was updated.');
            setDraft({});
            const read = await bounded(refreshBilling({ signal: controller.signal, deadline }));
            if (recovery.openingIsCurrent(opening) && read.kind !== 'answered') setChangeNote(UPDATED_UNREAD);
        } catch (error) {
            if (!recovery.openingIsCurrent(opening)) return;
            if (acknowledged) {
                setChangeNote(UPDATED_UNREAD);
                return;
            }
            const sent = admissions >= 2;
            if (timedOut || expired()) {
                setCommitError(sent
                    ? 'We did not hear back about this change in time, so we cannot say whether it went through. Check your subscription and receipts before trying again.'
                    : 'We could not reach billing in time. Nothing was sent and nothing has been charged.');
                return;
            }
            // Only an answer from the server settles the outcome. A sent request that got none, or whose answer could not
            // be read, does not prove nothing happened, and is never resubmitted for the admin.
            if (statusOf(error) === undefined) {
                setCommitError(sent ? SENT_UNANSWERED : 'We could not reach billing. Nothing was sent and nothing has been charged.');
                return;
            }
            const unconfirmed = foundingUnconfirmed(error);
            if (unconfirmed) {
                setCommitError(unconfirmed);
                return;
            }
            if (!refusedBeforeEffect(error)) {
                console.error('Subscription update failed with an unproven outcome:', error);
                setCommitError(SENT_FAILED_UNSURE);
                return;
            }
            // A FAILED PURCHASE MUST SAY SO AND KEEP THE DRAFT. Clearing it would leave an admin
            // unsure whether they had been charged, which is the one thing this screen cannot do.
            console.error('Subscription update failed:', error);
            // "Please try again" WAS THE ONLY THING THIS SCREEN COULD SAY, and it is wrong for a
            // deliberate refusal - the server answers 409 when an add-on is the last paid line on the
            // subscription, and retrying will never clear that. The way out lives in the server's own
            // sentence, and this threw it away.
            // The reassurance moves into the CONTEXT rather than being replaced, so every branch still
            // carries it: a billing screen that says "we could not" without "nothing was charged" is the
            // one thing an admin cannot be left wondering about.
            // The checkout's own refusals already say nothing was charged; it is added only where they do not.
            const said = describeServerRefusal(error, 'We could not complete that change');
            setCommitError(/nothing was charged/i.test(said)
                ? said
                : describeServerRefusal(error, 'We could not complete that change, and nothing was charged'));
        } finally {
            window.clearTimeout(timer);
            if (checkoutAbort.current === controller) checkoutAbort.current = null;
            setCommittingOpening((current) => (current === opening.seq ? null : current));
            if (!paymentOpened && recovery.openingIsCurrent(opening)) {
                void readReceipts(billingOwner, Date.now() + RECEIPTS_ALLOWANCE_MS, () => recovery.openingIsCurrent(opening));
            }
        }
    };

    // THIS BUTTON WAS DEAD. It POSTed to `/Stripe/portal`, a route that exists nowhere - no SAM
    // function, no entry in routes.ts, no handler. API Gateway answers an unmatched route with a 403, so
    // it failed in the quiet way: a spinner, a console line, and no portal. The real route is
    // `GET /R4/Stripe/customer-portal`, which is what the grace-period banner has always called.
    // No `customerId` is sent: the server now resolves the Stripe customer from the caller's own
    // organization, because taking it from the URL let one practice open another practice's portal.
    const handleManagePayment = async () => {
        setPortalLoading(true);
        setPortalError(null);
        try {
            const returnUrl = `${window.location.origin}${window.location.pathname}#/dashboard/subscription`;
            const response = await get<{ url?: string }>(
                `${environment.apiUrl}/Stripe/customer-portal?returnUrl=${encodeForStripe(returnUrl)}`,
            );
            // An answer with no url is a failure too, and it used to end exactly like success: the
            // spinner stopped and the page sat there.
            if (response.url) {
                retainPaymentReturn(returnUrl, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId));
                window.location.href = response.url;
                return;
            }
            setPortalError('We could not open your payment details just now. Nothing has changed.');
        } catch (error) {
            console.error('Could not open the payment portal:', error);
            setPortalError('We could not open your payment details just now. Nothing has changed.');
        } finally {
            setPortalLoading(false);
        }
    };

    const isFreeBasic = billingMode === 'free_basic';
    const shownReceiptRead = receiptRead?.owner === billingOwner.generation && ownerIsLive(billingOwner.generation)
        ? receiptRead : undefined;
    const receipts = shownReceiptRead?.rows;
    const receiptsStatus = shownReceiptRead?.status;

    // The section is hidden ONLY when we know there is nothing to say AND the practice does not pay
    // us. Gating it on `!isFreeBasic` alone hides last year's receipts from a practice that downgraded,
    // and hides the "we could not load them" line from everybody - which is the state most worth seeing.
    const showReceipts = !isFreeBasic || receipts === null || (receipts?.length ?? 0) > 0
        || receiptsStatus === 'unreadable' || receiptsStatus === 'refused' || shownReceiptRead?.refundsIncomplete;
    // A list kept from an earlier read is said to be out of date once a later read fails or is refused.
    const receiptsStale = receipts !== undefined && receipts !== null
        && (receiptsStatus === 'unreadable' || receiptsStatus === 'refused');
    const shownCredits = creditRead?.owner === billingOwner.generation && ownerIsLive(billingOwner.generation)
        ? creditRead.value : null;
    const refreshReceipts = () => { void readReceipts(billingOwner, Date.now() + RECEIPTS_ALLOWANCE_MS, () => true); };

    return (
        <div className="h-full">
            <AppHeader showBackButton={false} />
            <ScrollableTab>
                {isLoading ? (
                    <AppSpinner />
                ) : (
                    // NOT the ProfileLayoutContainer this page used to sit in (a modal-sized box in a wide
                    // viewport). The admin deck runs the cards across the page body from the breadcrumb line.
                    <div className="w-full pb-32">
                        {/* Every page title is the shared sage h1, this one included (common-ui-standard 3.1). */}
                        <h1 className="ak-page-title">Subscription</h1>

                        <div className="ak-page-body">
                        {/* ── ① THE BILL LEADS (decision 2) ─────────────────────────────────────────
                            The single most important fact about a subscription, and it was absent from
                            the subscription page. */}
                        <section className="mt-4 rounded-lg border border-border bg-card p-5">
                            {showPurchaseStatus && (
                                <div className="mb-4" role="status" data-testid="subscription-activation-pending">
                                    <p className="font-semibold">{foundingStanding === 'provider-complete' || recovery.phase === 'confirming' || recovery.phase === 'slow'
                                        ? 'Payment received. Confirming your plan.'
                                        : unpaidCheckout ? 'You have an unfinished checkout.'
                                        : foundingCheck.status === 'failed' ? 'We could not check whether a purchase is still being completed.'
                                        : 'Checking for a purchase still being completed.'}</p>
                                    <p className="text-sm">{unpaidCheckout
                                        ? 'The figures below are your last confirmed plan. If all the add-ons from that checkout are still available, select them again and choose Review & pay.'
                                        : 'The figures below are your last confirmed plan. Check again before making another purchase; checking never charges you.'}</p>
                                    {foundingCheck.status !== 'checking' && <button type="button" className="btn btn-blue-ghost mt-2" onClick={foundingCheck.retry}>Check purchase status</button>}
                                </div>
                            )}
                            {subscription === null && !billingChecked ? (
                                // NOT ASKED YET IS NOT A FAILURE, and until 2026-09-14 this told a
                                // paying practice their billing could not be read while the request
                                // that would read it had not been made. `null` is both "we asked and
                                // could not" and "nobody has asked"; `billingChecked` is what tells
                                // them apart, and only the first deserves the sentence below.
                                <AppSpinner />
                            ) : subscription === null ? (
                                // We could not read it, so we say nothing. "$0/mo" to a paying practice
                                // is a false statement about their own bill.
                                <p className="text-sm text-muted-foreground">
                                    We couldn’t load your billing details just now. Nothing has changed.
                                </p>
                            ) : (
                                <div className="flex flex-wrap items-baseline justify-between gap-4">
                                    <div>
                                        <div className="text-3xl font-semibold text-ink-strong">
                                            {showPurchaseStatus && <span className="block text-sm font-normal text-muted-foreground">Last confirmed total</span>}
                                            {formatMoney(subscription.monthlyTotalCents)}
                                            <span className="ml-1 text-base font-normal text-muted-foreground">/month</span>
                                        </div>
                                        {clinicianBillingPending === true && (
                                            <div className="mt-3 text-sm" role="status" data-testid="clinician-billing-pending">
                                                <p>Your saved changes are included in this monthly total.</p>
                                                <p>We are updating your bill.</p>
                                                <button type="button" className="btn btn-blue-ghost mt-2" onClick={() => { void refreshBilling(); refreshReceipts(); }}>Check billing again</button>
                                            </div>
                                        )}
                                        {/* ⚠️ On Free Basic this states what is INCLUDED. ⛔ Not an upgrade
                                            pitch — a page whose first message to a non-paying customer is
                                            "buy something" is a page they stop opening. */}
                                        {/* No next-charge date while a payment has failed: the notice below says what
                                            happened and by when, and a promised date beside it reads as a contradiction. */}
                                        <p className="mt-1 text-sm text-muted-foreground">
                                            {isFreeBasic
                                                ? 'Free Basic — appointments, messaging, self-booking and questionnaires are included, unlimited.'
                                                : subscriptionNotice
                                                    ? null
                                                : subscription.cancelAtPeriodEnd
                                                    ? subscription.paidThrough
                                                        ? `Paid through ${chargeDateLabel(subscription.paidThrough, subscription.paidThroughInstant, practiceZone)}; it will not renew.`
                                                        : 'Cancelled; it will not renew.'
                                                : subscription.nextChargeAt
                                                    ? `Next charge ${chargeDateLabel(subscription.nextChargeAt, subscription.nextChargeInstant, practiceZone)}`
                                                    : 'Next charge date unavailable.'}
                                        </p>
                                    </div>

                                    <div className="flex flex-col items-start gap-1 sm:items-end">
                                        {billingMode !== 'contractor_sponsored' && subscription.paymentMethod && (
                                            <span className="text-sm text-muted-foreground">
                                                {/* 💳 Card 535 — the server names the method. A Link or bank payment has no
                                                    brand and no last four, and composing "{brand} ending {last4}" from them
                                                    rendered an empty heading to a practice that had just paid. */}
                                                {subscription.paymentMethod.label}
                                            </span>
                                        )}
                                        {!isFreeBasic && billingMode !== 'contractor_sponsored' && (
                                            <button
                                                type="button"
                                                className={`btn btn-blue-ghost${portalLoading ? ' btn-busy' : ''}`}
                                                onClick={handleManagePayment}
                                                disabled={portalLoading}
                                            >
                                                <ExternalLink /> Manage subscription
                                            </button>
                                        )}
                                        {portalError && (
                                            <p className="text-sm font-medium text-destructive">{portalError}</p>
                                        )}
                                    </div>
                                </div>
                            )}
                            {subscriptionNotice && (
                                <p className="mt-3 text-sm font-medium text-destructive">
                                    {subscriptionNotice}
                                </p>
                            )}

                            {/* ── 💸 CARD 554 ITEM 2 — YOU ARE PAYING FOR MORE THAN ONE SUBSCRIPTION ──

                                A practice carried two active subscriptions for a day and the second one
                                billed with nothing pointing at it. It was found because a human opened
                                the Stripe dashboard — the server has detected it since, in an audit row
                                and a log line, and neither is something the practice can see. They are
                                the ones the money leaves.

                                ⛔ NO BUTTON, AND THAT IS THE FEATURE. Which subscription is "the real
                                one" is a judgement about intent, and cancelling the wrong one destroys
                                billing history the practice may need. Report; let a person act.

                                ⛔ AND NOTHING RENDERS WHEN THIS IS NULL. Null means we could not ask
                                Stripe — the same reason the bill above says nothing rather than $0. */}
                            {otherActiveSubscriptions && otherActiveSubscriptions.length > 0 && (
                                <div className="mt-3 rounded-md border border-destructive/40 bg-destructive/5 p-3">
                                    <p className="text-sm font-medium text-destructive">
                                        {otherActiveSubscriptions.length === 1
                                            ? 'You have a second active subscription.'
                                            : `You have ${otherActiveSubscriptions.length + 1} active subscriptions.`}
                                    </p>
                                    <p className="mt-1 text-sm text-muted-foreground">
                                        {/* Says what it COSTS them, not what happened to our data. The
                                            total above is one subscription's — that is the surprising
                                            part and it has to be said out loud. */}
                                        You are being charged for each one, and the amount above covers only
                                        the one this practice is set up with. Please contact us and we’ll sort
                                        out which to keep — we won’t cancel anything without asking you.
                                    </p>
                                </div>
                            )}
                        </section>

                        {/* ── ② THE ONE EDITABLE LIST (decisions 1, 3, 6) ───────────────────────────
                            What you have AND what you could add, in the ruled order. A total with no
                            breakdown is a number you have to trust; a breakdown is one you can check. */}
                        <section className="mt-6 overflow-hidden rounded-lg border border-border bg-card">
                            <div className="border-b border-border px-4 py-3">
                                <h3 className="font-semibold text-ink-strong">What you’re paying for</h3>
                                <p className="text-sm text-muted-foreground">
                                    Choose your changes, then review them before saving.
                                </p>
                            </div>
                            <div className="divide-y">
                                {rows.map((row) => (
                                    <SubscriptionRowItem
                                        key={row.key}
                                        row={row}
                                        draftQuantity={draft[row.key] ?? row.quantity}
                                        changed={delta.changedKeys.includes(row.key)}
                                        onChange={handleRowChange}
                                        confirmingPurchase={confirmingPurchase}
                                    />
                                ))}
                                {rows.length === 0 && (
                                    <p className="px-4 py-6 text-sm text-muted-foreground">
                                        We couldn’t load what’s available to you just now.
                                    </p>
                                )}
                            </div>
                        </section>

                        <InsuranceClaimsFundingPanel organizationId={billingOwner.practiceId}
                            generation={billingOwner.generation} isAdmin={isAdminViewer && !billingOwner.actingAsId}
                            refreshSubscription={refreshBilling} />

                        {/* ── ⑤ RECEIPTS LIVE IN THE PRODUCT (decision 11) ──────────────────────────
                            🔻 THIS SECTION USED TO BE A LINK OUT, which is the one thing the design
                            forbids: Stripe's portal keeps the payment method and cancellation — the right
                            home for a payment instrument — but "go and look in the portal" must not be the
                            only door to a receipt. It is a different brand and a different login, and the
                            button was pointing at a route that did not exist anyway.
                            ⛔ Hidden only when we KNOW there is nothing to show and the practice does not
                            pay us. A downgraded practice still has last year's receipts, and a failed read
                            still has something to say. */}
                        {billingMode !== 'contractor_sponsored' && <UpcomingBill
                            subscription={isFreeBasic ? null : subscription} rows={rows} timeZone={practiceZone}
                            billCredits={isAdminViewer ? shownCredits ?? undefined : undefined}
                            checkingCredits={isAdminViewer && shownCredits === null && !committing && !checkoutSecret}
                            onCheckCredits={isAdminViewer && !committing && !checkoutSecret ? refreshReceipts : undefined} />}
                        {showReceipts && (
                            <section className="mt-6 rounded-lg border border-border bg-card p-5">
                                <h3 className="flex items-center gap-2 font-semibold text-ink-strong">
                                    <Receipt size={16} /> Receipts
                                </h3>

                                {receipts === undefined && (
                                    <p className="mt-2 text-sm text-muted-foreground">Loading your receipts…</p>
                                )}

                                {/* 🚨 "We could not find out" — ⛔ never "you have no receipts". Those are
                                    different statements about money, and only one is true here. */}
                                {receipts === null && (
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        {receiptsStatus === 'refused'
                                            ? 'You do not have access to this practice’s receipts.'
                                            : 'We couldn’t load your receipts just now. Nothing has changed.'}
                                    </p>
                                )}

                                {receiptsStale && (
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        {receiptsStatus === 'refused'
                                            ? 'You do not have access to this practice’s receipts, so this list may be out of date.'
                                            : 'We couldn’t refresh your receipts just now, so this list may be out of date.'}
                                    </p>
                                )}

                                {shownReceiptRead?.status === 'loaded' && shownReceiptRead.refundsIncomplete && (
                                    <div className="mt-2 flex flex-wrap items-center gap-2">
                                        <p className="text-sm text-muted-foreground">We couldn’t check all refunds.</p>
                                        <button type="button" className="btn btn-blue-ghost-sm" onClick={refreshReceipts}>Check receipts again</button>
                                    </div>
                                )}

                                {receipts?.length === 0 && !receiptsStale && (
                                    <p className="mt-2 text-sm text-muted-foreground">
                                        No receipts yet — your first one appears after your first payment.
                                    </p>
                                )}

                                {receipts && receipts.length > 0 && (
                                    <>
                                        <ul className="mt-3 divide-y divide-border">
                                            {receipts.map((receipt) => {
                                                const described = describeReceipt(receipt);
                                                return (
                                                    <li
                                                        key={receipt.id}
                                                        className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
                                                    >
                                                        <div className="min-w-0">
                                                            <span className="text-sm text-ink-strong">{described.label}</span>
                                                            {/* ⭐ Only exceptions earn a word — a "Paid" chip on
                                                                every row trains the reader to skip the one place
                                                                an unpaid receipt would appear. */}
                                                            {described.statusLabel && (
                                                                <span className="ml-2 text-sm font-medium text-amber-700 dark:text-amber-500">
                                                                    {described.statusLabel}
                                                                </span>
                                                            )}
                                                            {described.dateLabel && (
                                                                <p className="text-sm text-muted-foreground">{described.dateLabel}</p>
                                                            )}
                                                            {described.refundLabels?.map((label, index) => (
                                                                <p key={`${label}:${index}`} className="mt-1 text-sm font-medium text-ink-strong">{label}</p>
                                                            ))}
                                                            {described.adjustmentNote && (
                                                                <p className="mt-1 text-sm text-muted-foreground">{described.adjustmentNote}</p>
                                                            )}
                                                        </div>
                                                        <div className="flex items-center gap-3">
                                                            {/* ⚠️ Rendered only when known. An amount we could not
                                                                read must never appear as $0.00. */}
                                                            {described.amountLabel && (
                                                                <span className="text-sm text-ink-strong">{described.amountLabel}</span>
                                                            )}
                                                            {/* The row survives a missing document — that the
                                                                practice was billed is the fact worth keeping. */}
                                                            {described.documentUrl && (
                                                                <a
                                                                    className="btn btn-blue-ghost-sm"
                                                                    href={described.documentUrl}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                >
                                                                    <ExternalLink /> View
                                                                </a>
                                                            )}
                                                        </div>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                        {/* ⛔ A capped list that does not say it is capped reads as the whole
                                            billing history. */}
                                        {shownReceiptRead?.more && (
                                            <p className="mt-3 text-sm text-muted-foreground">
                                                Showing your most recent receipts. Older ones are in your billing portal.
                                            </p>
                                        )}
                                    </>
                                )}
                            </section>
                        )}

                        {/* ⛔ NOT RENDERED, AND DELIBERATELY: the raw Stripe subscription and customer ids
                            that were this page's entire "Billing Details" card. Those are OUR support
                            identifiers; a practice needs a bill. */}
                        </div>
                    </div>
                )}

                {/* A paid purchase keeps its recovery here, with or without the dialog, whatever the draft holds.
                    Never "you are on the paid plan" before our own state agrees. */}
                {changeNote && (
                    <p className="mb-4 text-sm font-medium text-muted-foreground" role="status">{changeNote}</p>
                )}
                {foundingStanding && !changeNote && (
                    <p className="mb-4 text-sm font-medium text-muted-foreground" role="status">{foundingSentence(foundingStanding)}</p>
                )}
                {(recovery.phase === 'confirming' || recovery.phase === 'slow') && (
                    <div className="mb-4 flex flex-wrap items-center gap-2" data-purchase-recovery>
                        {recovery.phase === 'confirming' ? (
                            <p className="text-sm font-medium text-muted-foreground" role="status">
                                {'Payment received \u2014 activating your plan\u2026'}
                            </p>
                        ) : (
                            <>
                                <p className="text-sm font-medium text-muted-foreground" role="status">
                                    {slowSettlementMessage(recovery.check)}
                                </p>
                                {receiptsNoteMessage(recovery.receiptsCheck) && (
                                    <p className="text-sm text-muted-foreground">{receiptsNoteMessage(recovery.receiptsCheck)}</p>
                                )}
                                <CheckAgainButton check={recovery.check} onCheckAgain={() => { void recovery.checkAgain(); }} className="btn btn-blue-ghost" />
                            </>
                        )}
                    </div>
                )}


                {/* ── THE STICKY BAR — THE DELTA IS THE MESSAGE (decision 8) ────────────────────────
                    ⛔ Never a bare new total: that makes an admin do the subtraction to find out what
                    they just agreed to. */}
                {hasChanges && (
                    <div
                        data-commit-bar
                        className="sticky bottom-0 left-0 right-0 border-t border-border bg-card px-4 py-3 shadow-lg"
                    >
                        <div className="flex w-full flex-wrap items-center justify-between gap-3">
                            <div className="min-w-0">
                                {/* THE PRICE IS WITHHELD RATHER THAN GUESSED WHILE THE COUNT IS SETTLING.
                                    A per-clinician line is priced from a clinician count derived server
                                    side, and for a minute or two after a seat change that count is still
                                    the old one. Stating a figure here would be asserting a price we know
                                    may be about to change - and the checkout, which reads the count
                                    fresh, would then refuse rather than charge it. Saying so is the same
                                    rule the rest of this product follows for a number it cannot yet
                                    stand behind. */}
                                {priceIsSettling ? (
                                    <>
                                        <div className="font-semibold text-ink-strong">
                                            {priceCheck.status === 'failed' ? 'We could not check the current price.' : 'Working out the new price…'}
                                        </div>
                                        <p className="text-sm text-muted-foreground">
                                            {priceCheck.status === 'failed' ? 'Check prices again before you review this change.' : 'Checking the current clinician count and prices.'}
                                        </p>
                                        {priceCheck.status === 'failed' && (
                                            <button type="button" className="btn btn-blue-ghost" onClick={priceCheck.retry}>Check prices again</button>
                                        )}
                                    </>
                                ) : (
                                    <>
                                        <div className="font-semibold text-ink-strong">
                                            {delta.deltaCents === 0
                                                ? 'Monthly price stays the same'
                                                : `${delta.deltaCents > 0 ? '+' : '−'}${formatMoney(Math.abs(delta.deltaCents))}/mo`}
                                            {/* NOT added into the delta, and worded so it cannot be
                                                read as part of it: the carriers' fee is billed on its
                                                own invoice. */}
                                            {delta.oneTimeCents > 0 && (
                                                <span className="ml-2 font-normal text-amber-700 dark:text-amber-500">
                                                    {formatMoney(delta.oneTimeCents)} one-time, on its own invoice
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-sm text-muted-foreground">
                                            Monthly total {formatMoney(delta.newTotalCents)}/mo
                                            {nextChangedCharge ? `, next charge ${nextChangedCharge}` : ''}
                                            {' · '}
                                            {delta.changedKeys.map((key) => rows.find((r) => r.key === key)?.name).filter(Boolean).join(', ')}
                                        </p>
                                    </>
                                )}
                                {commitError && <p className="mt-1 text-sm font-medium text-destructive">{commitError}</p>}
                            </div>
                            <div className="flex items-center gap-2">
                                <button type="button" className="btn btn-blue-ghost" onClick={() => setDraft({})} disabled={committing}>
                                    Discard changes
                                </button>
                                <button
                                    type="button"
                                    className={`btn btn-blue${committing ? ' btn-busy' : ''}`}
                                    onClick={() => setPendingConfirm(true)}
                                    /* A price that is still settling cannot be agreed to. The checkout
                                       reads the count fresh and would refuse anyway; an enabled control
                                       that leads to a refusal is the worst of the available options. */
                                    disabled={committing || priceIsSettling || confirmingPurchase || smsSelectionUnavailable}
                                    title={priceIsSettling
                                        ? 'Check the current price before you review this change.'
                                        : undefined}
                                >
                                    {committing ? 'Working…' : reviewButtonLabel}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </ScrollableTab>

            {/* 💳 Card 537 — the payment happens here, on this page. ⛔ The modal reports only that Stripe
                accepted the card; what the practice now HAS is read from our own state by the polling
                effect above, never from this callback. */}
            {/* The review the button's own name promises. It states what the footer states - nothing is
                re-derived here, so the two can never disagree about what is about to be charged. */}
            {leaving && leaving.owner === billingOwner.generation && (
                <DiscardChangesDialog
                    description="Your add-on choices will be lost if you leave this page."
                    onKeepEditing={() => setLeaving(null)}
                    onDiscard={() => {
                        if (!ownerIsLive(leaving.owner)) return;
                        const proceed = leaving.proceed;
                        setLeaving(null);
                        setDraft({});
                        setPendingConfirm(false);
                        proceed();
                    }}
                />
            )}
            <AlertDialog open={pendingConfirm && !smsSelectionUnavailable} onOpenChange={setPendingConfirm}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {turningOffRow
                                ? `Turn off ${turningOffRow.name}?`
                                : delta.changedKeys.length === 1 && delta.deltaCents >= 0
                                    ? 'Add this to your subscription?'
                                    : 'Change your subscription?'}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {!turningOffRow && <>
                                {delta.changedKeys.map((key) => rows.find((r) => r.key === key)?.name).filter(Boolean).join(', ')}
                                {'. '}
                            </>}
                            {delta.deltaCents === 0
                                ? `Your monthly price stays at ${formatMoney(delta.newTotalCents)}`
                                : <>
                                    {delta.deltaCents > 0
                                        ? `This adds ${formatMoney(delta.deltaCents)} per month`
                                        : `This takes ${formatMoney(-delta.deltaCents)} per month off`}
                                    {`, taking your subscription to ${formatMoney(delta.newTotalCents)} per month`}
                                </>}
                            {nextChangedCharge ? `, next charged ${nextChangedCharge}` : ''}
                            {'.'}
                            {delta.changedKeys.includes('directPatientPayments') && draft.directPatientPayments === 0 && (
                                <span className="mt-2 block">
                                    When Direct patient payments are off, patients cannot start new online payments. They can finish a checkout they already opened.
                                </span>
                            )}
                            {delta.oneTimeCents > 0 && (
                                <span className="mt-2 block">
                                    SMS messaging may add a one-time {formatMoney(delta.oneTimeCents)} carrier registration charged on its own invoice when SMS is turned on, unless your current registration is already paid for.
                                </span>
                            )}
                            {turningOffRow && delta.deltaCents < 0 && (
                                <span className="mt-2 block">
                                    If this ends your paid subscription, unused time may be refunded to your original payment method.
                                    Any confirmed refund appears on the original receipt.
                                    If your paid subscription continues, any credit for unused time goes toward a future bill.
                                </span>
                            )}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {isFreeBasic && <PracticeBillingAddress address={address} checked={usePracticeAddress} onChange={setUsePracticeAddress} />}
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber">Don&apos;t change it</AlertDialogCancel>
                        {/* NAMES THE MONEY, because "Confirm" beside a number is not the same as agreeing
                            to pay it. A decrease is not a charge and must not say it is. */}
                        {/* Green is the house colour for an action button; blue opens things. With no
                            class this fell through to the default blue, so the one button on the page
                            that commits money looked like a button that opens a window. */}
                        <AlertDialogAction className="btn btn-green" onClick={handleReviewAndPay}>
                            {/* A possible one-time fee is named too, as "any": the review says when it is not owed. */}
                            {delta.deltaCents > 0
                                ? `Pay ${formatMoney(Math.abs(delta.deltaCents))} a month${delta.oneTimeCents > 0 ? ' and any registration fee' : ''}`
                                : 'Update my subscription'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <StripeCheckoutModal
                clientSecret={checkoutSecret}
                outcome={checkoutOutcome && (
                    <CheckoutOutcome
                        outcome={checkoutOutcome.phase === 'confirmed'
                            ? checkoutOutcome
                            : { phase: recovery.phase === 'slow' ? 'slow' : 'confirming' }}
                        check={recovery.check}
                        receipts={recovery.receiptsCheck}
                        onCheckAgain={() => { void recovery.checkAgain(); }}
                        onClose={() => {
                            setCheckoutOutcome(null);
                            setCheckoutSecret(null);
                        }}
                    />
                )}
                onPaymentComplete={(secret) => {
                    if (secret === checkoutSecret && recovery.paymentComplete(secret)) setCheckoutOutcome({ phase: 'confirming' });
                }}
                onDismiss={(secret) => {
                    // Dismissing is not a failure and must not read as one - nothing was charged, and
                    // the DRAFT IS KEPT so the admin can reopen and pay without rebuilding their change.
                    if (secret !== checkoutSecret) return;
                    recovery.dismiss(secret);
                    setCheckoutOutcome(null);
                    setCheckoutSecret(null);
                    refreshReceipts();
                }}
            />
        </div>
    );
};

export default SubscriptionPage;
