import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { environment } from '../../environments/environment';
import { useInsuranceBillingEntitlement } from '../../hooks/useInsuranceBillingEntitlement';
import { useCapabilityServiceContext } from '../../services/CapabilityService';
import { HttpError, useHttpService } from '../../services/HttpService';
import { useTenant } from '../../services/TenantService';
import { hideUnconfirmedInsuranceRead, insuranceUnavailableStatuses, isInsuranceRouteUnavailable } from '../../utils/insuranceRouteAvailability';
import { formatMoney, parseDollarsToCents } from '../../utils/money';
import { useSaveScope, type SaveOperation } from '../../utils/saveOperation';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
    AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '../../components/ui/alert-dialog';

const path = '/Stripe/insurance-funding';
const fundingMinimum = 25_000;
const refillPointMinimum = 10_000;
const maximumCharge = 99_999_999;
const states = {
    disabled: 'Off',
    checkout: 'Payment pending',
    active: 'On',
    'refill-pending': 'Refill pending',
    'refill-failed': 'Refill failed. New checks and claims are paused.',
    'refund-pending': 'Refund pending',
    'refund-failed': 'Refund failed. You can try again.',
} as const;
type Settings = { initialCents: number; refillCents: number; refillPointCents: number };
type Wallet = {
    state: keyof typeof states;
    balanceCents: number;
    heldCents: number;
    debtCents: number;
    recoveryCheckout?: boolean;
    settings?: Settings;
    canEnable: boolean;
};
type Command = { action: 'enable'; consent: true; settings: Settings }
    | { action: 'recover-refill'; consent: true; amountCents: number }
    | { action: 'continue' | 'disable' | 'reconcile' | 'retry-refund' };

function validSettings(value?: Settings): value is Settings {
    return Boolean(value && Number.isSafeInteger(value.initialCents) && Number.isSafeInteger(value.refillCents)
        && Number.isSafeInteger(value.refillPointCents) && value.initialCents >= fundingMinimum
        && value.refillCents >= fundingMinimum && value.refillPointCents >= refillPointMinimum
        && value.initialCents <= maximumCharge && value.refillCents <= maximumCharge
        && value.refillPointCents < Math.min(value.initialCents, value.refillCents));
}

function readWallet(value: unknown): Wallet {
    const wallet = value as Partial<Wallet> | null;
    const debtCents = wallet?.debtCents ?? 0;
    if (!wallet?.state || !Object.prototype.hasOwnProperty.call(states, wallet.state)
        || typeof wallet.balanceCents !== 'number' || !Number.isSafeInteger(wallet.balanceCents) || wallet.balanceCents < 0
        || typeof wallet.heldCents !== 'number' || !Number.isSafeInteger(wallet.heldCents)
        || wallet.heldCents < 0 || wallet.heldCents > wallet.balanceCents
        || !Number.isSafeInteger(debtCents) || debtCents < 0
        || (wallet.recoveryCheckout !== undefined && typeof wallet.recoveryCheckout !== 'boolean')
        || typeof wallet.canEnable !== 'boolean'
        || (wallet.settings !== undefined && !validSettings(wallet.settings))) {
        throw new Error('Funding balance unavailable');
    }
    return { state: wallet.state, balanceCents: wallet.balanceCents, heldCents: wallet.heldCents,
        debtCents, recoveryCheckout: wallet.recoveryCheckout, settings: wallet.settings, canEnable: wallet.canEnable };
}

function readCheckoutUrl(value: unknown): string | undefined {
    const checkout = value as { state?: unknown; checkoutUrl?: unknown } | null;
    if (checkout?.state !== 'checkout' || typeof checkout.checkoutUrl !== 'string') return;
    try {
        const url = new URL(checkout.checkoutUrl);
        if (url.protocol === 'https:' && url.hostname === 'checkout.stripe.com' && !url.port
            && !url.username && !url.password) return url.href;
    } catch { /* An unreadable link cannot be used for checkout. */ }
}

const parseAmount = (value: string) => /^\d+(?:\.\d{1,2})?$/.test(value.trim()) ? parseDollarsToCents(value) : undefined;

function PracticeFunding({ organizationId, refreshSubscription }: {
    organizationId: string;
    refreshSubscription: () => Promise<unknown>;
}) {
    const { get, post } = useHttpService();
    const entitled = useInsuranceBillingEntitlement(organizationId);
    const hasReadWallet = useRef(false);
    const [initial, setInitial] = useState('250');
    const [refill, setRefill] = useState('250');
    const [point, setPoint] = useState('100');
    const [consent, setConsent] = useState(false);
    const [recoveryConsent, setRecoveryConsent] = useState(false);
    const [wallet, setWallet] = useState<Wallet>();
    const [checkoutLink, setCheckoutLink] = useState<string>();
    const [busy, setBusy] = useState(true);
    const [needsRead, setNeedsRead] = useState(true);
    const [feedback, setFeedback] = useState<string>();
    const [hidden, setHidden] = useState(false);
    const live = useRef<SaveOperation>();
    const scope = useSaveScope(organizationId);
    const endpoint = environment.fhirBaseApi + path;

    const read = useCallback(async (operation: SaveOperation, afterDisable = false) => {
        const next = readWallet(await operation.step(() => get<unknown>(endpoint, {
            organizationId, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
        })));
        hasReadWallet.current = true;
        setWallet(next);
        setHidden(false);
        setNeedsRead(false);
        if (next.state !== 'checkout') setCheckoutLink(undefined);
        if (afterDisable || (next.state === 'active' && !entitled)) {
            // Billing owns this read so it can finish if the administrator opens Billing settings.
            void refreshSubscription().catch(() => undefined);
        }
        return next;
    }, [endpoint, entitled, get, organizationId, refreshSubscription]);

    const checkBalance = useCallback(async () => {
        if (live.current?.belongs()) return;
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        setFeedback(undefined);
        try {
            await read(operation);
        } catch (error) {
            if (operation.belongs()) {
                setNeedsRead(true);
                if (hideUnconfirmedInsuranceRead(error, entitled || hasReadWallet.current)) {
                    setHidden(true);
                } else {
                    setFeedback('We could not load the insurance claims balance. Try again.');
                }
            }
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    }, [entitled, read, scope]);

    useEffect(() => { void checkBalance(); }, [checkBalance]);

    const settlingOff = wallet?.state === 'disabled' && Boolean(wallet.settings || wallet.balanceCents);
    const canStart = wallet?.state === 'disabled' && wallet.canEnable && !settlingOff;
    const canRecover = wallet?.state === 'refill-failed' && wallet.canEnable;
    const canDisable = Boolean(wallet && ['active', 'refill-pending', 'refill-failed', 'checkout'].includes(wallet.state));
    const run = async (command: Command) => {
        if (busy || needsRead || live.current?.belongs()) return;
        const operation = scope.start();
        live.current = operation;
        setBusy(true);
        setFeedback(undefined);
        setCheckoutLink(undefined);
        try {
            const answer = await operation.step(() => post<unknown>(endpoint, command, {
                organizationId, quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
            }), true);
            const next = await read(operation, command.action === 'disable');
            if (next.state === 'checkout' && command.action !== 'disable') {
                const url = readCheckoutUrl(answer);
                setCheckoutLink(url);
                if (!url) setFeedback('We have not received the payment yet. Press Check payment after you pay.');
            }
            if (next.state !== 'refill-failed') setRecoveryConsent(false);
        } catch (error) {
            if (!operation.belongs()) return;
            if (isInsuranceRouteUnavailable(error)) {
                setNeedsRead(true);
                setHidden(true);
            } else if (error instanceof HttpError && error.status === 409 && command.action === 'enable') {
                setFeedback('We could not open payment. Check that this practice has an Akashic billing account and its own portal web address.');
            } else {
                setNeedsRead(true);
                setFeedback('We are not sure your change was saved. Check the balance before you try again.');
            }
        } finally {
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    const enable = (event: FormEvent) => {
        event.preventDefault();
        if (!canStart || !consent || busy || needsRead) return;
        const initialCents = parseAmount(initial);
        const refillCents = parseAmount(refill);
        const refillPointCents = parseAmount(point);
        if (initialCents === undefined || refillCents === undefined || refillPointCents === undefined
            || initialCents < fundingMinimum || refillCents < fundingMinimum || refillPointCents < refillPointMinimum) {
            setFeedback('Enter at least $250 for initial funding and refills, and at least $100 for the refill point.');
            return;
        }
        if (initialCents <= refillPointCents || refillCents <= refillPointCents) {
            setFeedback('The refill point must be below both the initial funding and refill amounts.');
            return;
        }
        const settings = { initialCents, refillCents, refillPointCents };
        if (!validSettings(settings)) {
            setFeedback('Enter funding and refill amounts of $999,999.99 or less.');
            return;
        }
        void run({ action: 'enable', consent: true, settings });
    };

    if (hidden || (busy && !entitled && !wallet)) return null;
    const amounts = wallet?.settings;
    return (
        <section aria-labelledby="insurance-claims-funding" className="mt-6 space-y-4 rounded-lg border border-border bg-card p-4">
            <div>
                <h3 id="insurance-claims-funding" className="font-semibold text-ink-strong">Insurance claims</h3>
                <p className="text-sm text-muted-foreground">Pay for claims, eligibility checks, and payment reports from a prepaid balance. No monthly fee.</p>
            </div>
            {wallet && <dl className="ak-facts">
                <div className="ak-facts__item">
                    <dt>Available balance</dt><dd>{formatMoney(wallet.balanceCents - wallet.heldCents - wallet.debtCents)}{needsRead ? ' (may be out of date)' : ''}</dd>
                </div>
                <div className="ak-facts__item"><dt>Status</dt><dd>{settlingOff ? 'Off. Unused funds are being refunded.' : states[wallet.state]}</dd></div>
                {wallet.debtCents > 0 && <div className="ak-facts__item"><dt>Payment report fees owed</dt><dd>{formatMoney(wallet.debtCents)}</dd></div>}
                {wallet.heldCents > 0 && <div className="ak-facts__item"><dt>Reserved for claims</dt><dd>{formatMoney(wallet.heldCents)}</dd></div>}
                {amounts && <>
                    {wallet.state === 'checkout' && !wallet.recoveryCheckout && <div className="ak-facts__item"><dt>Initial funding</dt><dd>{formatMoney(amounts.initialCents)}</dd></div>}
                    <div className="ak-facts__item"><dt>Refill amount</dt><dd>{formatMoney(amounts.refillCents)}</dd></div>
                    <div className="ak-facts__item"><dt>Refill point</dt><dd>{formatMoney(amounts.refillPointCents)}</dd></div>
                </>}
            </dl>}
            {busy && <p role="status">Checking insurance funding…</p>}
            {feedback && <p role="alert" className="text-sm">{feedback}</p>}
            {canStart && (
                <form className="space-y-3" onSubmit={enable}>
                    <fieldset disabled={busy || needsRead} className="grid gap-3 sm:grid-cols-3">
                        {([
                            ['Initial funding (USD)', initial, setInitial],
                            ['Refill amount (USD)', refill, setRefill],
                            ['Refill point (USD)', point, setPoint],
                        ] as const).map(([label, value, setValue]) => (
                            <label className="block space-y-1" key={label}>
                                <span className="ak-label">{label}</span>
                                <input className="ak-input w-full" inputMode="decimal" value={value}
                                    onChange={event => { setValue(event.target.value); setConsent(false); setFeedback(undefined); }} />
                            </label>
                        ))}
                    </fieldset>
                    <label className="flex items-start gap-2">
                        <input type="checkbox" checked={consent} disabled={busy || needsRead}
                            onChange={event => setConsent(event.target.checked)} />
                        I authorize the initial charge and automatic refills to this card when the available balance falls below the refill point.
                    </label>
                    <button type="submit" className="btn btn-blue" disabled={busy || needsRead || !consent}>Prepare payment</button>
                </form>
            )}
            {canRecover && amounts && (
                <form className="space-y-3" onSubmit={event => {
                    event.preventDefault();
                    if (recoveryConsent) void run({ action: 'recover-refill', consent: true, amountCents: amounts.refillCents });
                }}>
                    <label className="flex items-start gap-2">
                        <input type="checkbox" checked={recoveryConsent} disabled={busy || needsRead}
                            onChange={event => setRecoveryConsent(event.target.checked)} />
                        I authorize a refill of {formatMoney(amounts.refillCents)} and automatic refills on the card I enter.
                    </label>
                    <button type="submit" className="btn btn-blue" disabled={busy || needsRead || !recoveryConsent}>Update card and refill</button>
                </form>
            )}
            {wallet?.state === 'disabled' && !wallet.canEnable && !settlingOff && (
                <p>New insurance funding is unavailable for this practice.</p>
            )}
            {checkoutLink && !needsRead && <p className="text-sm">After paying in Stripe, return here and check payment.</p>}
            <div className="flex flex-wrap gap-2">
                {checkoutLink && !busy && !needsRead && <a className="btn btn-blue" href={checkoutLink}
                    target="_blank" rel="noopener noreferrer">Pay and save card (opens Stripe in a new tab)</a>}
                {wallet?.state === 'checkout' && !needsRead && <button type="button" className="btn btn-blue-ghost"
                    disabled={busy} onClick={() => void run({ action: 'continue' })}>
                    {checkoutLink ? 'Check payment' : 'Continue or check payment'}
                </button>}
                <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void checkBalance()}>Check balance</button>
                {(settlingOff || wallet?.state === 'refund-pending' || wallet?.state === 'refund-failed') && !needsRead && (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy}
                        onClick={() => void run({ action: wallet?.state === 'refund-failed' ? 'retry-refund' : 'reconcile' })}>
                        {wallet?.state === 'refund-failed' ? 'Retry refund' : 'Check refund'}
                    </button>
                )}
                {canDisable && !needsRead && (
                    <AlertDialog>
                        <AlertDialogTrigger asChild>
                            <button type="button" className="btn btn-blue-ghost" disabled={busy}>
                                {wallet?.state === 'checkout' ? 'Cancel funding setup' : 'Turn off insurance claims'}
                            </button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Turn off insurance claims?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    New checks and claims will stop. Unused funds will be refunded. Funds reserved for claims already sent stay available for their payment reports.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel>Go back</AlertDialogCancel>
                                <AlertDialogAction onClick={() => void run({ action: 'disable' })}>Turn off</AlertDialogAction>
                            </AlertDialogFooter>
                        </AlertDialogContent>
                    </AlertDialog>
                )}
            </div>
        </section>
    );
}

export default function InsuranceClaimsFundingPanel({ organizationId, generation, isAdmin, refreshSubscription }: {
    organizationId: string | null;
    generation: number;
    isAdmin: boolean;
    refreshSubscription: () => Promise<unknown>;
}) {
    const tenant = useTenant();
    const capability = useCapabilityServiceContext();
    if (!isAdmin || !organizationId || tenant.kind !== 'production' || capability.organizationId !== organizationId
        || capability.mayCall('GET', path) !== true || capability.mayCall('POST', path) !== true) return null;
    return <PracticeFunding key={organizationId + '|' + generation} organizationId={organizationId} refreshSubscription={refreshSubscription} />;
}
