import { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Copy, Loader2 } from 'lucide-react';
import './PatientPaymentSettingsPage.css';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { useBillingContext } from '../../../services/BillingContext.tsx';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Textarea } from '../../../components/ui/textarea.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '../../../components/ui/select.tsx';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
} from '../../../components/ui/alert-dialog.tsx';
import { getPaymentGatewayConfig } from '../../../utils/paymentGateway';
import { environment } from '../../../environments/environment';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { describeReadiness, type ReadinessView } from './paymentReadinessCopy';
import { stripeKeyPlaceholders } from '../../../utils/stripePublishableKey';

const keyHints = stripeKeyPlaceholders(environment.production);

// Invoicing Phase 3 (direct patient payments, BYO processor): "Payments setup", where an org drops its
// OWN Stripe keys so patients pay the practice directly (Akashic is never merchant of record).
//
// - IT LIVES IN BILLING NOW (`/dashboard/billing/payments`), not Platform Manager. This
// setting decides whether a patient can pay a bill, so it belongs beside the bills: a biller who cannot
// find why payments are off is a biller who cannot do their job.
// And its old home is why exists - the setup checklist reached into Platform Manager, a
// workspace the founding admin did not have, so they could not connect payments and could not finish
// onboarding, with nothing on screen saying why.
//
// Was originally a section on the Public Form Settings page; moved to its own page 2026-07-19. Tailwind
// utilities inline (the newer invoicing code is all Tailwind - no per-page.css file).
//
// SECURITY: the secret key + webhook signing secret are WRITE-ONLY. The server never returns them,
// and this component never renders/logs a stored value - a configured secret shows only as a
// placeholder. canSave requires ALL of gatewayId + publishableKey + secretKey + webhookSecret to
// be non-blank: the endpoint OVERWRITES the stored secret on every configure save and the secret
// field is write-only, so a save with a blank secret would silently wipe the stored credential.
// Requiring full re-entry on every save is the guard against that.

// v1 supports a single gateway; the Select exists so adding processors later is a data change.
// Nothing is chosen until the practice picks it: a not-connected page fills in nothing.
const GATEWAY_OPTIONS: Array<{ value: string; label: string }> = [{ value: 'stripe', label: 'Stripe' }];

// At rest a long key reads as its mode prefix, four characters and its last four, as the connected frame draws it.
const abbreviateKey = (key: string): string => {
    const prefix = key.match(/^[a-z]+_(?:live|test)_/)?.[0] ?? '';
    return key.length > prefix.length + 12
        ? key.slice(0, prefix.length + 4) + String.fromCharCode(8230) + key.slice(-4)
        : key;
};

// One sentence for the missing add-on, whether the page finds it before the form or the server refuses a
// save for it. The server's refusal carries only a code (payments_addon_required, 403) and no message, so
// the generic denial path would call it a permission problem when it is a subscription one.
const ADDON_REQUIRED_MESSAGE =
    "Direct patient payments are not enabled in your organization's subscription. Contact an administrator to add this feature.";

const isAddonRequired = (error: unknown): boolean =>
    (error as { body?: { error?: unknown } } | null | undefined)?.body?.error === 'payments_addon_required';

const PatientPaymentSettingsPage = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updatePaymentSettings, readPaymentReadiness } = useOrganizationServiceContext();
    // Gate the whole key-config form on the Direct Patient Payments subscription add-on.
    const { entitlements, entitlementsUnavailable, refreshBilling, isLoading: billingLoading } = useBillingContext();

    const [gatewayId, setGatewayId] = useState('');
    const [publishableKey, setPublishableKey] = useState('');
    const [editingKey, setEditingKey] = useState(false);
    const [secretKey, setSecretKey] = useState('');
    const [webhookSecret, setWebhookSecret] = useState('');

    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string>();
    const [successMessage, setSuccessMessage] = useState<string>();

    const [disconnectOpen, setDisconnectOpen] = useState(false);
    const [disconnecting, setDisconnecting] = useState(false);
    const [disconnectError, setDisconnectError] = useState<string>();

    const [copied, setCopied] = useState(false);

    // `configured` is derived LIVE from currentOrganization (not seeded into state) on purpose:
    // handleSave/handleDisconnect call setWpOrganization(organization) with a NEW object that keeps
    // the SAME id, so an id-keyed seed effect would NOT re-fire - a seeded `configured` flag would go
    // stale (never flip to Connected after the first save, never clear after Disconnect). Deriving it
    // each render off currentOrganization keeps the indicator + Disconnect button correct.
    // (The same live secretConfigured/configured read every credential-backed org setting uses.)
    const config = getPaymentGatewayConfig(currentOrganization ?? undefined);
    const { configured } = config;

    // Whether Stripe will actually take payments on the saved keys, asked again after a save or on request.
    const [readiness, setReadiness] = useState<ReadinessView>({ state: 'checking' });
    const [readinessAttempt, setReadinessAttempt] = useState(0);
    useEffect(() => {
        if (!configured) {
            setReadiness({ state: 'not-configured' });
            return;
        }
        let active = true;
        setReadiness({ state: 'checking' });
        readPaymentReadiness()
            .then((answer) => { if (active) setReadiness(answer); })
            .catch(() => { if (active) setReadiness({ state: 'unknown' }); });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [configured, currentOrganization?.id, readinessAttempt]);
    const readinessCopy = describeReadiness(readiness);

    // Seed only the EDITABLE public inputs (gateway choice + publishable key). Secret + webhook always
    // start blank (write-only). Keyed on the org ID (not the object) for the same reason as above.
    useEffect(() => {
        const seeded = getPaymentGatewayConfig(currentOrganization ?? undefined);
        setGatewayId(seeded.gatewayId || '');
        setPublishableKey(seeded.publishableKey);
        setSecretKey('');
        setWebhookSecret('');
        setSaveError(undefined);
        setSuccessMessage(undefined);
        setDisconnectOpen(false);
        setDisconnectError(undefined);
        setCopied(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    // The organization can load before its payment settings under the same id; fill an untouched field then.
    useEffect(() => {
        if (config.publishableKey) setPublishableKey((current) => current || config.publishableKey);
    }, [config.publishableKey]);

    const webhookUrl = `${environment.fhirBaseApi}/payment/webhook/${currentOrganization?.id ?? ''}`;

    // Full re-entry required on every configure save (see the security note above).
    const canSave =
        !!gatewayId.trim() && !!publishableKey.trim() && !!secretKey.trim() && !!webhookSecret.trim();

    const handleSave = async () => {
        if (!canSave) {
            return;
        }
        setSaving(true);
        setSaveError(undefined);
        setSuccessMessage(undefined);
        try {
            const { organization } = await updatePaymentSettings({
                gatewayId,
                publishableKey: publishableKey.trim(),
                secretKey: secretKey.trim(),
                webhookSecret: webhookSecret.trim(),
            });
            setWpOrganization(organization);
            // Clear the write-only inputs so a stored secret is never left sitting in the DOM.
            setSecretKey('');
            setWebhookSecret('');
            setSuccessMessage('Payment settings saved.');
            setReadinessAttempt((n) => n + 1);
        } catch (err) {
            console.error('Error saving payment settings:', err);
            setSaveError(
                isAddonRequired(err)
                    ? ADDON_REQUIRED_MESSAGE
                    : relayServerFailure(err, 'Failed to save payment settings. Please try again.'),
            );
        } finally {
            setSaving(false);
        }
    };

    const handleDisconnect = async () => {
        setDisconnecting(true);
        setDisconnectError(undefined);
        try {
            // All-blank body = the endpoint's remove flow (clears the Org extension + deletes the secret).
            const { organization } = await updatePaymentSettings({
                gatewayId: '',
                publishableKey: '',
                secretKey: '',
                webhookSecret: '',
            });
            setWpOrganization(organization);
            setGatewayId('');
            setPublishableKey('');
            setSecretKey('');
            setWebhookSecret('');
            setSaveError(undefined);
            setDisconnectOpen(false);
            setSuccessMessage('Disconnected.');
        } catch (err) {
            console.error('Error disconnecting payment gateway:', err);
            setDisconnectError(
                relayServerFailure(err, 'Failed to disconnect. Please try again.'),
            );
        } finally {
            setDisconnecting(false);
        }
    };

    const handleCopyWebhookUrl = async () => {
        try {
            await navigator.clipboard.writeText(webhookUrl);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            // Clipboard can be unavailable (permissions / insecure context); the field is selectable
            // as a fallback, so silently ignore.
        }
    };

    // While billing is still loading, show a spinner rather than briefly flashing the gate before
    // the entitlement is known. (entitlements is null until the first fetch resolves.)
    if (billingLoading) {
        return (
            <div className="ak-page-body">
                <h1 className="ak-page-title">Patient Payment Settings</h1>
                <div className="ak-status-line mt-6">
                    <Loader2 className="size-4 animate-spin" />
                    Loading…
                </div>
            </div>
        );
    }

    /**
     * WE ASKED AND WERE REFUSED, WHICH IS NOT THE SAME AS THE PRACTICE NOT HAVING BOUGHT IT.
     *
     * MEASURED: the entitlements read answers 403 for a Platform Manager, and the branch below then
     * told them direct patient payments are not on the practice's subscription - a confident claim
     * about a plan this page never managed to read. It is the same rule as an empty chart, in prose:
     * a refusal must render as a refusal.
     *
     * NO RETRY UNDER A DENIAL, and the sentence says the retry is not there. Trying again cannot
     * change a permission, and a button that quietly does nothing reads as a broken page.
     */
    if (entitlementsUnavailable === 'denied') {
        return (
            <div className="ak-page-body">
                <h1 className="ak-page-title">Patient Payment Settings</h1>
                <div className="ak-notice mt-4">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>
                        Your role does not include reading this organization&apos;s subscription, so this
                        page cannot show whether direct patient payments are part of it. Nothing is wrong
                        with the setting and there is nothing to retry &mdash; an administrator can tell you
                        where it stands.
                    </span>
                </div>
            </div>
        );
    }

    /**
     * THE READ FAILED, WHICH IS ALSO NOT AN ANSWER ABOUT THE SUBSCRIPTION. A fault is retryable where
     * a refusal is not, so this one keeps the button the branch above deliberately drops.
     */
    if (entitlementsUnavailable === 'failed') {
        return (
            <div className="ak-page-body">
                <h1 className="ak-page-title">Patient Payment Settings</h1>
                <div className="ak-notice mt-4">
                    <AlertCircle className="size-4 shrink-0" />
                    <div>
                        <span className="block">
                            We could not read your organization&apos;s subscription just now, so this page
                            cannot say whether direct patient payments are part of it. Nothing has changed.
                        </span>
                        <button type="button" className="btn btn-blue-ghost-sm mt-3" onClick={() => { void refreshBilling(); }}>
                            Try again
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // Add-on not present on the org's subscription: gate the key form. The PM is not an admin, so this
    // is the "contact an administrator" variant (no Upgrade button) - mirrors BillingLimitModal's tone.
    // Reached only once the read SUCCEEDED, so it is now a statement the page has earned.
    if (!entitlements?.directPatientPaymentsEnabled) {
        return (
            <div className="ak-page-body">
                <h1 className="ak-page-title">Patient Payment Settings</h1>
                <div className="ak-notice mt-4">
                    <AlertCircle className="size-4 shrink-0" />
                    <span>{ADDON_REQUIRED_MESSAGE}</span>
                </div>
            </div>
        );
    }

    return (
        <div className="ak-page-body billing-payments-setup">
            <div className="mb-4">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h1 className="ak-page-title">Patient Payment Settings</h1>
                    <span
                        className={`ak-status-line whitespace-nowrap${readinessCopy.tone === 'neutral' ? '' : ` ak-status-line--${readinessCopy.tone}`}`}
                        data-testid="payment-readiness"
                    >
                        {readinessCopy.tone === 'success' && <CheckCircle2 className="size-4" />}
                        {readinessCopy.tone === 'error' && <AlertCircle className="size-4" />}
                        {readinessCopy.label}
                    </span>
                </div>
                <p className="ak-page-title__sub mt-1 max-w-[540px]">
                    Connect your practice&apos;s own Stripe account so patients pay you directly. Akashic
                    charges as your practice and never holds the funds — payments go straight to your
                    account.
                </p>
                {readinessCopy.detail && (
                    <div className="ak-notice mt-3 max-w-[540px]" role="status">
                        <div>
                            {readinessCopy.detail}
                            {readinessCopy.canRecheck && (
                                <button
                                    type="button"
                                    className="btn btn-blue-ghost-sm mt-2 block"
                                    onClick={() => setReadinessAttempt((n) => n + 1)}
                                >
                                    Check again
                                </button>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {saveError && (
                <Alert variant="destructive" className="mb-4">
                    <AlertCircle />
                    <AlertDescription>{saveError}</AlertDescription>
                </Alert>
            )}

            {successMessage && (
                <Alert className="mb-4">
                    <CheckCircle2 />
                    <AlertDescription>{successMessage}</AlertDescription>
                </Alert>
            )}

            <div className="ak-card ak-card--panel space-y-4">
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="payment-gateway">Payment processor</Label>
                    <Select value={gatewayId} onValueChange={setGatewayId}>
                        <SelectTrigger id="payment-gateway" className="w-full">
                            <SelectValue placeholder="Select a payment processor" />
                        </SelectTrigger>
                        <SelectContent>
                            {GATEWAY_OPTIONS.map((option) => (
                                <SelectItem key={option.value} value={option.value}>
                                    {option.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="payment-publishable-key">Publishable key</Label>
                    <Input
                        id="payment-publishable-key"
                        type="text"
                        value={editingKey ? publishableKey : abbreviateKey(publishableKey)}
                        readOnly={!editingKey}
                        title={editingKey ? undefined : publishableKey}
                        placeholder={keyHints.publishable}
                        onFocus={() => setEditingKey(true)}
                        onBlur={() => setEditingKey(false)}
                        onChange={(event) => {
                            setPublishableKey(event.target.value);
                            setSuccessMessage(undefined);
                        }}
                    />
                </div>

                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="payment-secret-key">Secret key</Label>
                    <Input
                        id="payment-secret-key"
                        type="password"
                        autoComplete="off"
                        value={secretKey}
                        placeholder={configured ? '•••••••• (enter to replace)' : keyHints.secret}
                        onChange={(event) => {
                            setSecretKey(event.target.value);
                            setSuccessMessage(undefined);
                        }}
                    />
                </div>

                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="payment-webhook-secret">Webhook signing secret</Label>
                    <Input
                        id="payment-webhook-secret"
                        type="password"
                        autoComplete="off"
                        value={webhookSecret}
                        placeholder={configured ? '•••••••• (enter to replace)' : 'whsec_…'}
                        onChange={(event) => {
                            setWebhookSecret(event.target.value);
                            setSuccessMessage(undefined);
                        }}
                    />
                </div>

                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="payment-webhook-url">Your webhook URL</Label>
                    <div className="flex items-stretch gap-2">
                        {/* A textarea so the long URL wraps in full, as the frame shows it. */}
                        <Textarea
                            id="payment-webhook-url"
                            readOnly
                            rows={1}
                            value={webhookUrl}
                            className="ak-webhook-url font-mono text-[11.5px] md:text-[11.5px] [overflow-wrap:anywhere]"
                            onFocus={(event) => event.target.select()}
                        />
                        <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            className="h-auto min-h-9 w-[38px] self-stretch"
                            onClick={handleCopyWebhookUrl}
                            aria-label="Copy webhook URL"
                        >
                            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                        </Button>
                    </div>
                    <p className="ak-field-help">
                        Add this as a webhook endpoint in your Stripe dashboard, then paste the signing
                        secret above.
                    </p>
                </div>

                <div className="flex items-center gap-3">
                    {configured && (
                        <button
                            type="button"
                            className="btn btn-red-ghost"
                            onClick={() => {
                                setDisconnectError(undefined);
                                setDisconnectOpen(true);
                            }}
                        >
                            Disconnect
                        </button>
                    )}

                    <button type="button" className="btn btn-green ml-auto" onClick={handleSave} disabled={saving || !canSave}>
                        {saving && <Loader2 className="size-4 animate-spin" />}
                        {saving ? 'Saving...' : 'Save'}
                    </button>
                </div>
            </div>

            <AlertDialog
                open={disconnectOpen}
                onOpenChange={(open) => {
                    if (!open && !disconnecting) {
                        setDisconnectOpen(false);
                        setDisconnectError(undefined);
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Disconnect payment processor?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This removes your stored keys and stops patients from paying online through
                            your account. You can reconnect anytime by re-entering your keys. Invoices are
                            unaffected.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {disconnectError && <div className="ak-notice ak-notice--error">{disconnectError}</div>}
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber" disabled={disconnecting}>Stay connected</AlertDialogCancel>
                        <button
                            type="button"
                            className="btn btn-red"
                            disabled={disconnecting}
                            onClick={() => void handleDisconnect()}
                        >
                            {disconnecting ? 'Disconnecting…' : 'Disconnect'}
                        </button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
};

export default PatientPaymentSettingsPage;
