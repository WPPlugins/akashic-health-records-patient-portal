// src/pages/DashboardPage/BillingPage/AllowPartialPaymentsSettingsSection.tsx
// Billing v2-2 follow-on (Task 5b): the org "Allow partial payments" house default, living in
// BillingSettingsTab next to the tax rate + default payment terms. Mirrors InvoiceTermsSettingsSection's
// save pattern - seed from the org, edit locally, PUT the SAME billing:manage
// `organization-invoice-terms` endpoint (Task 5a extended it to also carry `allowPartialPayments`), then
// push the returned Organization back into auth via setWpOrganization. The endpoint requires `netDays` on
// every request, so this section resends the org's current (unchanged) net days alongside the toggle -
// it never touches the terms value itself. Radix ui/* + Tailwind, zero new WordPress.
import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Checkbox } from '../../../components/ui/checkbox.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { getDefaultNetDays, getOrgAllowPartialPayments } from '../../../utils/organizationInvoiceTerms';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';

const AllowPartialPaymentsSettingsSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateInvoiceTermsSettings } = useOrganizationServiceContext();

    const [allowPartialPayments, setAllowPartialPayments] = useState(false);

    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string>();
    const [saveSuccess, setSaveSuccess] = useState(false);

    // Seed from the org. Keyed on the org ID (not the object) on purpose - see
    // InvoiceTermsSettingsSection.tsx's identical guard for why (setWpOrganization gives back a new
    // object reference on save, and keying on the whole object would re-fire this and clobber the
    // success alert).
    useEffect(() => {
        setAllowPartialPayments(getOrgAllowPartialPayments(currentOrganization ?? undefined));
        setSaveError(undefined);
        setSaveSuccess(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const handleSave = async () => {
        setSaving(true);
        setSaveError(undefined);
        setSaveSuccess(false);
        try {
            const { organization } = await updateInvoiceTermsSettings({
                netDays: getDefaultNetDays(currentOrganization ?? undefined),
                allowPartialPayments,
            });
            setWpOrganization(organization);
            setSaveSuccess(true);
        } catch (err) {
            console.error('Error saving partial payments setting:', err);
            setSaveError(
                relayServerFailure(err, 'Failed to save partial payments setting. Please try again.'),
            );
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-4">
            <div className="space-y-1">
                <h3 className="ak-section-title">Allow partial payments</h3>
                <p className="ak-field-help">
                    When on, staff can allow partial payment per invoice, and patients can pay less than
                    the full balance on those invoices.
                </p>
            </div>

            {saveError && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{saveError}</AlertDescription>
                </Alert>
            )}

            {saveSuccess && (
                <Alert>
                    <CheckCircle2 />
                    <AlertDescription>Partial payments setting saved.</AlertDescription>
                </Alert>
            )}

            <div className="flex items-center gap-2">
                <Checkbox
                    id="allow-partial-payments"
                    checked={allowPartialPayments}
                    onCheckedChange={(checked) => {
                        setAllowPartialPayments(checked === true);
                        setSaveSuccess(false);
                        setSaveError(undefined);
                    }}
                />
                <Label htmlFor="allow-partial-payments">Allow partial payments</Label>
            </div>

            <div className="flex justify-end">
                <button type="button" className="btn btn-green" onClick={handleSave} disabled={saving}>
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {saving ? 'Saving...' : 'Save'}
                </button>
            </div>
        </div>
    );
};

export default AllowPartialPaymentsSettingsSection;
