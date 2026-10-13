import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import {
    useOrgAuthorizationServiceContext,
    OrgAuthorizationAgreement,
} from '../../../services/OrgAuthorizationService.tsx';
import {
    CONSENT_INSTRUMENTS,
    CONSENT_INSTRUMENT_DEFINITIONS,
    ConsentInstrumentId,
    consentPrompt,
    getOrgRequireSignedFormFor,
} from '../../../config/consentInstruments.ts';
import { Button } from '../../../components/ui/button.tsx';
import { CheckboxControl } from '../../../components/ui/checkbox-control.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Textarea } from '../../../components/ui/textarea.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { FillFromPdf } from './FillFromPdf.tsx';

// The org admin's consent settings. Mounted on OrganizationPage behind canManageOrganization
// (Admin-only, same as the other admin-only org settings cards there), in the org-settings-section
// shape - Radix ui/* + Tailwind + lucide + the `btn btn-green` save convention.
//
// THREE AGREEMENTS, NOT ONE. This was a single editor called "Authorization to Treat" -
// consent-to-treat and records-access welded into one name - and a practice now authors all three of the
// documents it requires from a new patient, each with its own text, its own version and its own paper
// requirement. Editing one must not move the other two, which is enforced server-side; what this screen
// owes is never sending an edit that does not say which document it is for.
//
// PARTIAL UPDATE by server design (aws/sam/services/api/src/handlers/Organization/ConsentSettings/put.ts):
// the toggle and the text editor each PUT ONLY their own field - never combined into one request.

// One save at a time across all three editors. The server's write is read-modify-write on a single
// Organization, so two overlapping saves would silently lose one - and with three editors on the screen
// that is now a click apart rather than a race nobody could stage. Serializing at the UI is the honest
// fix here: the alternative is a per-field patch endpoint, which is a larger change than the risk.
const ConsentSettingsSection = () => {
    const { currentOrganization } = useAuthServiceContext();
    const { getAgreements } = useOrgAuthorizationServiceContext();

    const [agreements, setAgreements] = useState<OrgAuthorizationAgreement[]>();
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string>();
    const [savingAnywhere, setSavingAnywhere] = useState(false);

    const organizationId = currentOrganization?.id;

    // Keyed on the org ID, not the object - a save calls setWpOrganization with a NEW object reference,
    // so keying on the whole object would re-seed every editor right after one of them saved and clobber
    // the in-progress edits in the other two.
    useEffect(() => {
        let active = true;
        setLoadError(undefined);
        setLoading(true);

        getAgreements()
            .then((resolved) => {
                if (active) setAgreements(resolved);
            })
            .catch((err) => {
                if (!active) return;
                console.error('Error loading the organization consent agreements:', err);
                setLoadError('Could not load the current agreements. Try again.');
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [organizationId]);

    return (
        <div className="ahr-consent-settings space-y-6">
            <div>
                <h2 className="ak-section-title">Patient agreements</h2>
                <p className="text-sm text-muted-foreground">
                    Every new patient answers these three separately. Customize the wording of each, and
                    choose which ones staff must have a signed form on file for before recording them
                    in the office.
                </p>
            </div>

            {loadError && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{loadError}</AlertDescription>
                </Alert>
            )}

            {CONSENT_INSTRUMENTS.map((instrument) => (
                <AgreementEditor
                    // Remounts on an org switch so a half-typed edit never carries across practices.
                    key={`${organizationId}:${instrument}`}
                    instrument={instrument}
                    agreement={agreements?.find((a) => a.instrument === instrument)}
                    loading={loading}
                    loadFailed={!!loadError}
                    savingAnywhere={savingAnywhere}
                    onSavingChange={setSavingAnywhere}
                />
            ))}
        </div>
    );
};

const AgreementEditor = ({
    instrument,
    agreement,
    loading,
    loadFailed,
    savingAnywhere,
    onSavingChange,
}: {
    instrument: ConsentInstrumentId;
    agreement?: OrgAuthorizationAgreement;
    loading: boolean;
    loadFailed: boolean;
    savingAnywhere: boolean;
    onSavingChange: (saving: boolean) => void;
}) => {
    const definition = CONSENT_INSTRUMENT_DEFINITIONS[instrument];
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateConsentSettings } = useOrganizationServiceContext();
    const { getAgreement } = useOrgAuthorizationServiceContext();

    const [requireSignedForm, setRequireSignedForm] = useState(() =>
        getOrgRequireSignedFormFor(currentOrganization, instrument));
    const [toggleSaving, setToggleSaving] = useState(false);
    const [toggleError, setToggleError] = useState<string>();

    // version 0 = this practice has never saved its own text for this document, so the platform text is
    // being served. LEAVE THE BOX EMPTY rather than prefilling that text - prefilling would let an
    // unmodified Save turn the platform's own wording into a "custom" v1 agreement, identical in content
    // but no longer flagged as the default, silently defeating the hint below. That trap existed once and
    // now exists three times.
    const [text, setText] = useState('');
    const [version, setVersion] = useState<number>();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState(false);
    // What a patient is served for this document now, as the server resolves it; never the box above.
    const [effective, setEffective] = useState<OrgAuthorizationAgreement>();
    const [effectiveFailed, setEffectiveFailed] = useState(false);

    useEffect(() => {
        if (!agreement) return;
        setText(agreement.version === 0 ? '' : agreement.text);
        setVersion(agreement.version);
        setEffective(agreement);
    }, [agreement]);

    const usingPlatformDefault = version === 0;
    // Blocked while ANY editor is mid-save, since all three write the same Organization.
    const blocked = loading || saving || toggleSaving || savingAnywhere;

    const handleToggleChange = async (checked: boolean) => {
        setToggleSaving(true);
        onSavingChange(true);
        setToggleError(undefined);
        try {
            const { organization } = await updateConsentSettings({
                instrument,
                requireSignedAuthForm: checked,
            });
            setRequireSignedForm(checked);
            setWpOrganization(organization);
        } catch (err) {
            console.error('Error saving the signed-form requirement:', err);
            setToggleError(relayServerFailure(err, 'Failed to save this setting. Please try again.'));
        } finally {
            setToggleSaving(false);
            onSavingChange(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        onSavingChange(true);
        setError(undefined);
        setSaved(false);
        try {
            const { organization } = await updateConsentSettings({ instrument, agreementText: text });
            setWpOrganization(organization);
            // Mirrors the server: non-empty bumps to the next version, empty reverts to 0 (the platform
            // default).
            setVersion(text.trim().length > 0 ? (version ?? 0) + 1 : 0);
            setSaved(true);
        } catch (err) {
            console.error('Error saving the agreement:', err);
            setError(relayServerFailure(err, 'Failed to save the agreement. Please try again.'));
            return;
        } finally {
            setSaving(false);
            onSavingChange(false);
        }
        // Re-read only this document, so the preview shows what is now served without reseeding the
        // other two editors.
        setEffective(undefined);
        setEffectiveFailed(false);
        try {
            const current = await getAgreement(undefined, instrument);
            setEffective(current);
            setVersion(current.version);
        } catch (err) {
            console.error('Error reloading the agreement:', err);
            setEffectiveFailed(true);
        }
    };

    const previewFailed = effectiveFailed || (!effective && !loading && loadFailed);

    return (
        <div className="space-y-2 rounded-md border p-4">
            <div>
                <h3 className="ak-section-title">{definition.name}</h3>
                <p className="text-sm text-muted-foreground">{definition.purpose}</p>
                {/* The exact sentence the patient sees, so an admin editing the text knows what it sits
                    under - and can see that the notice is read rather than agreed to. */}
                <p className="ak-field-help italic">
                    The patient is asked: “{consentPrompt(instrument)}”
                </p>
            </div>

            {toggleError && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{toggleError}</AlertDescription>
                </Alert>
            )}

            <div className="flex items-center gap-2">
                <CheckboxControl
                    id={`consent-require-signed-form-${instrument}`}
                    checked={requireSignedForm}
                    disabled={blocked}
                    onChange={(checked) => handleToggleChange(checked)}
                    label="Require a signed form on file before staff record this in the office"
                />
                {toggleSaving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>

            <div className="space-y-2">
                <Label htmlFor={`consent-agreement-text-${instrument}`}>
                    {definition.name} wording
                </Label>

                {usingPlatformDefault && (
                    <p className="ak-field-help">
                        Using the platform default wording. Enter your own below to override it, or leave
                        this blank to keep using the default.
                    </p>
                )}

                {error && (
                    <Alert variant="destructive">
                        <AlertCircle />
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                )}

                {saved && (
                    <Alert>
                        <CheckCircle2 />
                        <AlertDescription>{definition.name} saved.</AlertDescription>
                    </Alert>
                )}

                <div className="space-y-1">
                    <h4 className="text-sm font-medium text-ink">What patients read now</h4>
                    {effective && !previewFailed && (
                        <p className="ak-field-help" data-testid={`agreement-preview-source-${instrument}`}>
                            {effective.version === 0 ? 'Platform default wording' : "Your practice's wording"}
                            {` · version ${effective.version}`}
                        </p>
                    )}
                    <div
                        className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md border px-3 py-2 text-sm leading-relaxed text-ink"
                        data-testid={`agreement-preview-${instrument}`}
                    >
                        {previewFailed
                            ? <p role="alert" className="text-destructive">This wording could not be loaded. Reload the page to try again.</p>
                            : effective?.text ?? <p className="text-ink-muted">Loading&hellip;</p>}
                    </div>
                </div>

                {/* Fills the box below and nothing else. It has no access to the save, which is control
                    ① of this card expressed as a prop rather than as a rule somebody has to follow. */}
                <FillFromPdf
                    instrumentName={definition.name}
                    disabled={blocked}
                    onExtracted={(extracted) => {
                        setText(extracted);
                        // The extracted text is UNSAVED, and the success banner from a previous save
                        // must not sit above it saying otherwise.
                        setSaved(false);
                        setError(undefined);
                    }}
                />

                <Textarea
                    id={`consent-agreement-text-${instrument}`}
                    rows={8}
                    value={text}
                    disabled={blocked}
                    placeholder="Leave blank to use the platform default wording."
                    onChange={(event) => {
                        setText(event.target.value);
                        setSaved(false);
                    }}
                />

                <div className="flex justify-end">
                    <Button className="btn btn-green" onClick={handleSave} disabled={blocked}>
                        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                        {saving ? 'Saving...' : 'Save'}
                    </Button>
                </div>
            </div>
        </div>
    );
};

export default ConsentSettingsSection;
