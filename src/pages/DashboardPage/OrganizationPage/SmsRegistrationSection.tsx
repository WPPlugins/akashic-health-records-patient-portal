import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Textarea } from '../../../components/ui/textarea.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import SandboxDisabled from '../../../components/SandboxMode/SandboxDisabled';
import { environment } from '../../../environments/environment';
import type { SmsRegistrationForm, SmsRegistrationPublic } from '../../../config/smsRegistration.ts';

const emptyForm = (): SmsRegistrationForm => ({
    legalName: '',
    ein: '',
    website: '',
    contactEmail: '',
    contactPhone: '',
    street: '',
    city: '',
    state: '',
    postalCode: '',
    entityType: 'private',
    transactionalSample: '',
    promotionalSample: '',
    optInDescription: '',
});

const StatusLine = ({
    status, pack, liveSubmit,
}: {
    status: SmsRegistrationPublic['status'];
    pack?: SmsRegistrationPublic['package'];
    liveSubmit?: boolean;
}) => {
    if (status === 'approved') {
        return (
            <Alert>
                <CheckCircle2 />
                <AlertDescription>
                    Carrier registration is complete. Reminders and marketing texts can send from this
                    practice's own numbers
                    {pack?.transactionalNumber ? ` (${pack.transactionalNumber} / ${pack.promotionalNumber})` : ''}.
                </AlertDescription>
            </Alert>
        );
    }
    if (status === 'rejected') {
        return (
            <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>
                    The carriers asked for updates. Edit the form and submit again.
                </AlertDescription>
            </Alert>
        );
    }
    if (status === 'pending' && liveSubmit === false) {
        return (
            <Alert>
                <Clock />
                <AlertDescription>
                    Carrier submission is not enabled here. The form is saved; it has not been sent, and
                    nothing has been charged.
                </AlertDescription>
            </Alert>
        );
    }
    if (status === 'pending') {
        const step = !pack?.brand || pack.brand !== 'COMPLETE'
            ? 'Brand review is in progress (usually one to two business days).'
            : pack.vetting && pack.vetting !== 'COMPLETE' && pack.vetting !== 'DENIED'
                ? 'Brand vetting is in progress.'
                : !pack.transactionalCampaign || pack.transactionalCampaign !== 'COMPLETE'
                    || !pack.promotionalCampaign || pack.promotionalCampaign !== 'COMPLETE'
                    ? 'Use-case campaigns are in progress (this is the long wait, up to about four weeks).'
                    : 'Waiting on 10DLC phone numbers.';
        return (
            <Alert>
                <Clock />
                <AlertDescription>
                    {step} Check again to refresh the status AWS reports.
                </AlertDescription>
            </Alert>
        );
    }
    return (
        <Alert>
            <AlertCircle />
            <AlertDescription>
                Carriers require a brand registration before marketing texts can send. Appointment
                reminders use the practice SMS add-on and do not wait on this form.
            </AlertDescription>
        </Alert>
    );
};

const Field = ({
    id, label, value, onChange, disabled, placeholder,
}: {
    id: string; label: string; value: string; disabled: boolean; placeholder?: string;
    onChange: (value: string) => void;
}) => (
    <div className="space-y-1">
        <Label htmlFor={id}>{label}</Label>
        <Input id={id} value={value} disabled={disabled} placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)} />
    </div>
);

const SmsRegistrationSection = () => {
    const { getSmsRegistration, saveSmsRegistration, submitSmsRegistration, checkSmsRegistration } =
        useOrganizationServiceContext();
    const [form, setForm] = useState<SmsRegistrationForm>(emptyForm);
    const [status, setStatus] = useState<SmsRegistrationPublic['status']>('none');
    const [rejectionReason, setRejectionReason] = useState<string>();
    const [pack, setPack] = useState<SmsRegistrationPublic['package']>();
    const [liveSubmit, setLiveSubmit] = useState<boolean>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const locked = status === 'pending' || status === 'approved';
    const sandbox = environment.inSandboxMode;
    const readOnly = locked || sandbox;

    const apply = (payload: SmsRegistrationPublic) => {
        setStatus(payload.status);
        setRejectionReason(payload.rejectionReason);
        setPack(payload.package);
        setLiveSubmit(payload.liveSubmit);
        if (payload.form) setForm(payload.form);
    };

    useEffect(() => {
        let cancelled = false;
        setBusy(true);
        getSmsRegistration()
            .then((payload) => { if (!cancelled) apply(payload); })
            .catch((err) => { if (!cancelled) setError(relayServerFailure(err, 'Could not load text message registration.')); })
            .finally(() => { if (!cancelled) setBusy(false); });
        return () => { cancelled = true; };
    }, [getSmsRegistration]);

    const set = (key: keyof SmsRegistrationForm) => (value: string) =>
        setForm((current) => ({ ...current, [key]: value }));

    const run = async (work: () => Promise<SmsRegistrationPublic>) => {
        if (sandbox) return;
        setBusy(true);
        setError(undefined);
        try {
            apply(await work());
        } catch (err) {
            setError(relayServerFailure(err, 'Could not update text message registration.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-4">
            <h2 className="ak-section-title">
                Text message registration
            </h2>
            <SandboxDisabled>
                <StatusLine status={status} pack={pack} liveSubmit={liveSubmit} />
                {rejectionReason && status === 'rejected' && (
                    <p className="ak-field-error">{rejectionReason}</p>
                )}
                {error && <p className="ak-field-error">{error}</p>}

                <div className="grid gap-3 sm:grid-cols-2">
                    <Field id="sms-legal-name" label="Legal company name" value={form.legalName}
                        disabled={readOnly || busy} onChange={set('legalName')} />
                    <Field id="sms-ein" label="EIN" value={form.ein} disabled={readOnly || busy}
                        placeholder="12-3456789" onChange={set('ein')} />
                    <Field id="sms-website" label="Website" value={form.website} disabled={readOnly || busy}
                        placeholder="https://" onChange={set('website')} />
                    <div className="space-y-1">
                        <Label htmlFor="sms-entity">Legal form</Label>
                        <Select value={form.entityType} disabled={readOnly || busy}
                            onValueChange={(value) => set('entityType')(value)}>
                            <SelectTrigger id="sms-entity"><SelectValue /></SelectTrigger>
                            <SelectContent>
                                <SelectItem value="private">Private for-profit</SelectItem>
                                <SelectItem value="nonprofit">Nonprofit</SelectItem>
                                <SelectItem value="government">Government</SelectItem>
                                <SelectItem value="sole-proprietor">Sole proprietor</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    <Field id="sms-email" label="Support email" value={form.contactEmail}
                        disabled={readOnly || busy} onChange={set('contactEmail')} />
                    <Field id="sms-phone" label="Support phone" value={form.contactPhone}
                        disabled={readOnly || busy} placeholder="7155550100" onChange={set('contactPhone')} />
                    <Field id="sms-street" label="Street" value={form.street}
                        disabled={readOnly || busy} onChange={set('street')} />
                    <Field id="sms-city" label="City" value={form.city}
                        disabled={readOnly || busy} onChange={set('city')} />
                    <Field id="sms-state" label="State" value={form.state}
                        disabled={readOnly || busy} placeholder="WI" onChange={set('state')} />
                    <Field id="sms-zip" label="ZIP" value={form.postalCode}
                        disabled={readOnly || busy} onChange={set('postalCode')} />
                </div>

                <div className="space-y-1">
                    <Label htmlFor="sms-opt-in">How patients opt in to texts</Label>
                    <Textarea id="sms-opt-in" value={form.optInDescription} disabled={readOnly || busy}
                        onChange={(event) => set('optInDescription')(event.target.value)} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="sms-tx-sample">Sample appointment reminder</Label>
                    <Textarea id="sms-tx-sample" value={form.transactionalSample} disabled={readOnly || busy}
                        onChange={(event) => set('transactionalSample')(event.target.value)} />
                </div>
                <div className="space-y-1">
                    <Label htmlFor="sms-promo-sample">Sample marketing text</Label>
                    <Textarea id="sms-promo-sample" value={form.promotionalSample} disabled={readOnly || busy}
                        onChange={(event) => set('promotionalSample')(event.target.value)} />
                </div>

                <div className="flex flex-wrap gap-2">
                    {!locked && (
                        <Button className="btn btn-blue" disabled={busy || sandbox}
                            onClick={() => run(() => saveSmsRegistration(form))}>
                            {busy && <Loader2 className="animate-spin" />}
                            Save draft
                        </Button>
                    )}
                    {!locked && (
                        <Button className="btn btn-blue" disabled={busy || sandbox}
                            onClick={() => run(() => submitSmsRegistration(form))}>
                            {busy && <Loader2 className="animate-spin" />}
                            Submit to carriers
                        </Button>
                    )}
                    {status === 'pending' && (
                        <Button className="btn btn-blue" disabled={busy || sandbox}
                            onClick={() => run(() => checkSmsRegistration())}>
                            {busy && <Loader2 className="animate-spin" />}
                            Check registration status
                        </Button>
                    )}
                </div>
            </SandboxDisabled>
        </div>
    );
};

export default SmsRegistrationSection;
