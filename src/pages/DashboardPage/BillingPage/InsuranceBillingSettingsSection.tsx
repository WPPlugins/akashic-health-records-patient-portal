import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { v4 as uuidv4 } from 'uuid';
import { Alert, AlertDescription } from '../../../components/ui/alert';
import { InputControl } from '../../../components/ui/input-control';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { useOrganizationServiceContext } from '../../../services/OrganizationService';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { readInsuranceBillingSettings, type InsuranceBillingSettingsChange } from '../../../utils/organizationInsuranceBilling';
import { readOrganizationNpi } from '../../../utils/organizationNpi';
import PracticeNpiSection from '../OrganizationPage/PracticeNpiSection';
import { READ_BACK_FAILED, useBillingDefaultSave } from './useBillingDefaultSave';

const draftChanged = new Error('The saved tax ID changed after you started this draft.');

const InsuranceBillingSettingsSection = () => {
    const { updateInsuranceBillingSettings } = useOrganizationServiceContext();
    const { mayCall } = useCapabilityServiceContext();
    const [taxIdDraft, setTaxIdDraft] = useState<{ value: string; previousChangeId: string | null }>();
    const [taxIdNeedsReview, setTaxIdNeedsReview] = useState(false);
    const [pendingTaxIdChangeId, setPendingTaxIdChangeId] = useState<string>();
    const [taxonomyDraft, setTaxonomyDraft] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState(false);

    const reset = useRef(() => {});
    const { organization, practiceId, save, readBack, unsettled, checksHere } =
        useBillingDefaultSave('organization-insurance-billing', 'insurance identity', () => reset.current());
    const clearTaxIdDraft = () => {
        setTaxIdDraft(undefined);
        setTaxIdNeedsReview(false);
        setPendingTaxIdChangeId(undefined);
    };
    reset.current = () => {
        clearTaxIdDraft();
        setTaxonomyDraft(undefined);
        setBusy(false);
        setError(undefined);
        setSaved(false);
    };
    useEffect(() => { reset.current(); }, [practiceId]);

    const stored = readInsuranceBillingSettings(organization);
    const storedReceipt = stored.taxIdChangeId ?? null;
    const taxId = taxIdDraft?.value.trim();
    const staleDraft = taxIdDraft && (taxIdNeedsReview || taxIdDraft.previousChangeId !== storedReceipt);
    const taxonomy = taxonomyDraft ?? stored.taxonomy;
    const change: InsuranceBillingSettingsChange = {
        ...(taxId && { taxId }),
        ...(taxonomy.trim().toUpperCase() !== stored.taxonomy && { taxonomy }),
    };
    const canEditNpi = mayCall('PUT', '/organization-npi') === true;

    const clearFeedback = () => {
        setError(undefined);
        setSaved(false);
    };

    const saveSettings = async () => {
        setBusy(true);
        clearFeedback();
        const replacement = taxId && taxIdDraft ? {
            taxIdChangeId: uuidv4(),
            previousTaxIdChangeId: taxIdDraft.previousChangeId,
        } : undefined;
        const result = await save(async (transport, current) => {
            const currentReceipt = readInsuranceBillingSettings(current).taxIdChangeId ?? null;
            if (replacement && replacement.previousTaxIdChangeId !== currentReceipt) throw draftChanged;
            return updateInsuranceBillingSettings({ ...change, ...replacement }, transport);
        });
        if (result.outcome === 'retired') return;
        setBusy(false);
        if (result.outcome === 'saved') {
            clearTaxIdDraft();
            setTaxonomyDraft(undefined);
            setSaved(true);
        } else if (result.outcome === 'unconfirmed' && replacement) {
            setPendingTaxIdChangeId(replacement.taxIdChangeId);
        } else if (result.outcome === 'refused') {
            const code = (result.error as { body?: { code?: unknown } } | null)?.body?.code;
            if (replacement && (result.error === draftChanged || code === 'SETTING_CHANGED')) {
                setTaxIdNeedsReview(true);
                if (code === 'SETTING_CHANGED') setPendingTaxIdChangeId(replacement.taxIdChangeId);
            } else {
                setError(relayServerFailure(result.error, 'We could not save the insurance billing settings. Try again.'));
            }
        }
    };

    const checkSaved = async () => {
        setBusy(true);
        const fresh = await readBack();
        if (fresh === 'retired') return;
        setBusy(false);
        if (!fresh) {
            setError(READ_BACK_FAILED);
            return;
        }
        if (pendingTaxIdChangeId) {
            const freshReceipt = readInsuranceBillingSettings(fresh).taxIdChangeId ?? null;
            if (freshReceipt !== pendingTaxIdChangeId) {
                if (freshReceipt !== taxIdDraft?.previousChangeId) {
                    setTaxIdNeedsReview(true);
                    setError(undefined);
                } else {
                    setError('We could not confirm this tax ID replacement. Check again or retry the replacement.');
                }
                return;
            }
            clearTaxIdDraft();
            setTaxonomyDraft(undefined);
            setError(undefined);
            setSaved(true);
            return;
        }

        setTaxonomyDraft(undefined);
        clearFeedback();
        if (checksHere) {
            setError('We could not confirm the earlier change. Review the saved settings. To replace the tax ID, enter it again.');
        }
    };

    const discardTaxIdDraft = async () => {
        setBusy(true);
        const fresh = await readBack();
        if (fresh === 'retired') return;
        setBusy(false);
        if (!fresh) {
            setError(READ_BACK_FAILED);
            return;
        }
        clearTaxIdDraft();
        clearFeedback();
    };

    const fieldsDisabled = busy || Boolean(unsettled);
    return (
        <section aria-labelledby="insurance-billing-settings" className="space-y-4">
            <h3 id="insurance-billing-settings" className="ak-section-title">Insurance billing identity</h3>
            {canEditNpi ? <PracticeNpiSection /> : (
                <dl className="ak-facts">
                    <div className="ak-facts__item">
                        <dt>Billing NPI</dt>
                        <dd>{readOrganizationNpi(organization) ?? 'Not on file'}</dd>
                    </div>
                </dl>
            )}
            <InputControl
                label={stored.taxIdOnFile ? 'Replace tax ID' : 'Tax ID'}
                help={stored.taxIdOnFile ? 'A tax ID is on file. Leave blank to keep it.' : 'Enter the 9-digit tax ID the practice uses for billing.'}
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={taxIdDraft?.value ?? ''}
                disabled={fieldsDisabled || Boolean(staleDraft)}
                onChange={(value) => {
                    setTaxIdDraft(previous => {
                        if (!value) return undefined;
                        return { value, previousChangeId: previous ? previous.previousChangeId : storedReceipt };
                    });
                    setPendingTaxIdChangeId(undefined);
                    clearFeedback();
                }}
            />
            <InputControl
                label="Taxonomy code"
                help="Enter the 10-character taxonomy code the practice uses for billing."
                autoCapitalize="characters"
                spellCheck={false}
                value={taxonomy}
                disabled={fieldsDisabled}
                onChange={(value) => { setTaxonomyDraft(value ?? ''); clearFeedback(); }}
            />
            {(error || staleDraft || unsettled) && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{error ?? (staleDraft
                        ? 'The saved tax ID changed. Discard this draft and review the saved settings before starting a new replacement.'
                        : unsettled)}</AlertDescription>
                </Alert>
            )}
            {saved && (
                <Alert>
                    <CheckCircle2 />
                    <AlertDescription>Insurance billing settings saved.</AlertDescription>
                </Alert>
            )}
            <div className="flex justify-end gap-2">
                {staleDraft && (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void discardTaxIdDraft()}>
                        Discard tax ID draft
                    </button>
                )}
                {(checksHere || pendingTaxIdChangeId) && (
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void checkSaved()}>
                        Check what was saved
                    </button>
                )}
                <button type="button" className="btn btn-green" onClick={() => void saveSettings()}
                    disabled={!practiceId || fieldsDisabled || Boolean(staleDraft) || Object.keys(change).length === 0}>
                    {busy ? 'Saving…' : pendingTaxIdChangeId ? 'Retry tax ID replacement' : 'Save insurance billing settings'}
                </button>
            </div>
        </section>
    );
};

export default InsuranceBillingSettingsSection;
