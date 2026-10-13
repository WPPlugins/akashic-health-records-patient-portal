import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import type { Address } from 'fhir/r4';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import {
    formatCampaignPostalAddress,
    resolveCampaignMailingAddress,
} from '../../../config/campaignMailingAddress.ts';
import { Button } from '../../../components/ui/button.tsx';
import { Checkbox } from '../../../components/ui/checkbox.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import SandboxDisabled from '../../../components/SandboxMode/SandboxDisabled';
import { environment } from '../../../environments/environment';

// - the OPTIONAL campaign mailing-address override.
//
// THE POINT OF THIS SECTION IS THAT MOST PRACTICES DO NOTHING WITH IT. Marketing email legally
// requires a physical postal address, and campaigns default to the practice's PRIMARY ORGANIZATION
// ADDRESS - which they already set by promoting a Location. So the default state of this section is
// "here is the address we will use, you are fine". The override exists for the practice whose mail
// genuinely goes elsewhere: a PO box, a billing office, a management company.
//
// Mirrors ReminderSettingsSection's shape (Radix ui/* + Tailwind + lucide, seed-on-org-change via an
// ID-keyed effect, the server's 400 surfaced verbatim). ADMINS-only at the route, unlike its
// PM-writable neighbours - a practice's legal sender identity is organization:manage territory.

const EMPTY: Address = { line: [''], city: '', state: '', postalCode: '', country: 'US' };

const CampaignMailingAddressSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateCampaignMailingAddress } = useOrganizationServiceContext();

    const [useOverride, setUseOverride] = useState(false);
    const [draft, setDraft] = useState<Address>(EMPTY);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState(false);

    const resolved = resolveCampaignMailingAddress(currentOrganization);

    // Keyed on the org ID, not the object - the same guard every sibling section carries: save calls
    // setWpOrganization with a NEW object reference, so keying on the object would re-seed straight
    // after saving and wipe the confirmation plus any in-flight edits.
    useEffect(() => {
        const current = resolveCampaignMailingAddress(currentOrganization);
        setUseOverride(current.source === 'override');
        setDraft(current.source === 'override' && current.address ? current.address : EMPTY);
        setError(undefined);
        setSaved(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const patch = (field: keyof Address, value: string) => {
        setDraft((prev) => (field === 'line'
            ? { ...prev, line: [value] }
            : { ...prev, [field]: value }));
        setSaved(false);
    };

    const handleSave = async () => {
        if (environment.inSandboxMode) return;
        setSaving(true);
        setError(undefined);
        setSaved(false);
        try {
            // `null` CLEARS the override and restores the primary-address default. Sending an empty
            // object instead would be a different request the server rejects as incomplete - and it
            // would leave the practice unable to send, which un-ticking an optional box must never do.
            const { organization } = await updateCampaignMailingAddress({
                address: useOverride ? draft : null,
            });
            setWpOrganization(organization);
            setSaved(true);
        } catch (err) {
            console.error('Error saving the campaign mailing address:', err);
            // Surfaced VERBATIM: the server's 400 names which field is missing ("needs a city, a ZIP
            // code"), and a generic "try again" would strip the only actionable sentence.
            setError(
                relayServerFailure(err, 'Failed to save this setting. Please try again.'),
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <SandboxDisabled>
        <div className="ahr-campaign-mailing-address space-y-4">
            <div>
                <h2 className="ak-section-title">Marketing Email Mailing Address</h2>
                <p className="ak-card__description">
                    The law requires a physical mailing address in every marketing email. By default
                    we use your practice&apos;s primary address.
                </p>
            </div>

            {error && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {saved && (
                <Alert>
                    <CheckCircle2 />
                    <AlertDescription>Mailing address saved.</AlertDescription>
                </Alert>
            )}

            {/* 🔴 THE STATE THAT ACTUALLY BLOCKS SENDING gets said plainly, and says where to fix it.
                A practice whose campaigns silently never send is the failure this card exists to
                remove; leaving this implicit would just move the confusion. */}
            {resolved.source === 'none' && !useOverride && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>
                        Your practice has no primary address on file, so marketing emails cannot be
                        sent yet. Add one under Locations, or set a mailing address below.
                    </AlertDescription>
                </Alert>
            )}

            {resolved.source !== 'none' && (
                <p className="text-sm">
                    <span className="text-muted-foreground">
                        {resolved.source === 'override'
                            ? 'Marketing emails currently show: '
                            : 'Marketing emails currently show your primary address: '}
                    </span>
                    <span className="font-medium">
                        {formatCampaignPostalAddress(resolved.address as Address)}
                    </span>
                </p>
            )}

            <div className="flex items-start gap-2">
                <Checkbox
                    id="campaign-mailing-override"
                    checked={useOverride}
                    disabled={saving || environment.inSandboxMode}
                    onCheckedChange={(checked) => {
                        setUseOverride(checked === true);
                        setSaved(false);
                    }}
                />
                <div>
                    <Label htmlFor="campaign-mailing-override">
                        Use a different mailing address for marketing emails
                    </Label>
                    <p className="ak-field-help">
                        Only if your mail goes somewhere other than your practice address — a PO box,
                        a billing office, or a management company.
                    </p>
                </div>
            </div>

            {useOverride && (
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                        <Label htmlFor="campaign-mailing-line">Street address</Label>
                        <Input
                            id="campaign-mailing-line"
                            value={draft.line?.[0] ?? ''}
                            disabled={saving || environment.inSandboxMode}
                            onChange={(event) => patch('line', event.target.value)}
                        />
                    </div>
                    <div>
                        <Label htmlFor="campaign-mailing-city">City</Label>
                        <Input
                            id="campaign-mailing-city"
                            value={draft.city ?? ''}
                            disabled={saving || environment.inSandboxMode}
                            onChange={(event) => patch('city', event.target.value)}
                        />
                    </div>
                    <div>
                        <Label htmlFor="campaign-mailing-state">State</Label>
                        <Input
                            id="campaign-mailing-state"
                            value={draft.state ?? ''}
                            disabled={saving || environment.inSandboxMode}
                            onChange={(event) => patch('state', event.target.value)}
                        />
                    </div>
                    <div>
                        <Label htmlFor="campaign-mailing-postal">ZIP code</Label>
                        <Input
                            id="campaign-mailing-postal"
                            value={draft.postalCode ?? ''}
                            disabled={saving || environment.inSandboxMode}
                            onChange={(event) => patch('postalCode', event.target.value)}
                        />
                    </div>
                </div>
            )}

            <Button className="btn btn-green" onClick={handleSave} disabled={saving || environment.inSandboxMode}>
                {saving && <Loader2 className="animate-spin" />}
                Save
            </Button>
        </div>
        </SandboxDisabled>
    );
};

export default CampaignMailingAddressSection;
