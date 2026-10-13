import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { getOrganizationTaxRate } from '../../../utils/organizationTaxRate';
import './TaxSettingsSection.css';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';

const parseRate = (raw: string): number | undefined => {
    if (raw.trim() === '') {
        return undefined;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
        return undefined;
    }
    return parsed;
};

const TaxSettingsSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateTaxSettings } = useOrganizationServiceContext();

    const [rate, setRate] = useState('0');

    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string>();
    const [saveSuccess, setSaveSuccess] = useState(false);

    // Seed from the org. Keyed on the org ID (not the object) on purpose: handleSave calls
    // setWpOrganization(organization) with a NEW object reference, so keying on the whole object
    // would re-fire this seed right after save and clobber the success alert. ID-keying still
    // reseeds on load + on org switch. (The same guard every org-settings section needs.)
    useEffect(() => {
        const currentRate = getOrganizationTaxRate(currentOrganization ?? undefined);
        setRate(String(currentRate));
        setSaveError(undefined);
        setSaveSuccess(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const parsedRate = parseRate(rate);
    const canSave = parsedRate !== undefined;

    const handleSave = async () => {
        if (parsedRate === undefined) {
            setSaveError('Enter a tax rate between 0 and 100.');
            return;
        }
        setSaving(true);
        setSaveError(undefined);
        setSaveSuccess(false);
        try {
            const { organization } = await updateTaxSettings({ ratePercent: parsedRate });
            setWpOrganization(organization);
            setSaveSuccess(true);
        } catch (err) {
            console.error('Error saving tax settings:', err);
            setSaveError(
                relayServerFailure(err, 'Failed to save tax settings. Please try again.'),
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="ahr-tax-settings">
            <div className="ahr-tax-settings__header">
                <h2 className="ahr-tax-settings__title">Sales Tax</h2>
                <p className="ahr-tax-settings__description">
                    Set the sales tax rate applied to taxable invoice line items. The rate is
                    frozen onto each invoice when it&apos;s created — changing it here does not
                    affect invoices already issued.
                </p>
            </div>

            {saveError && (
                <Alert variant="destructive" className="ahr-tax-settings__alert">
                    <AlertCircle />
                    <AlertDescription>{saveError}</AlertDescription>
                </Alert>
            )}

            {saveSuccess && (
                <Alert className="ahr-tax-settings__alert">
                    <CheckCircle2 />
                    <AlertDescription>Tax settings saved.</AlertDescription>
                </Alert>
            )}

            <div className="ahr-tax-settings__card">
                <div className="ahr-tax-settings__field">
                    <Label htmlFor="tax-rate">Tax Rate</Label>
                    <div className="ahr-tax-settings__rate-input-wrap">
                        <Input
                            id="tax-rate"
                            type="number"
                            min={0}
                            max={100}
                            step="0.01"
                            value={rate}
                            placeholder="0.00"
                            onChange={(event) => {
                                setRate(event.target.value);
                                setSaveSuccess(false);
                                setSaveError(undefined);
                            }}
                        />
                        <span className="ahr-tax-settings__rate-suffix">%</span>
                    </div>
                </div>
            </div>

            <div className="ahr-tax-settings__save-row">
                <Button className="btn btn-green" onClick={handleSave} disabled={saving || !canSave}>
                    {saving && <Loader2 className="ahr-tax-settings__spinner animate-spin" />}
                    {saving ? 'Saving...' : 'Save'}
                </Button>
            </div>
        </div>
    );
};

export default TaxSettingsSection;
