import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { InputControl } from '../../../components/ui/input-control.tsx';
import { Checkbox } from '../../../components/ui/checkbox.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { Heading } from '../../../components/ui/heading.tsx';
import { getEffectiveFormSubmissionNotifications } from '../../../utils/formSubmissionNotifications';
import './FormSubmissionNotificationsSettings.css';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const FormSubmissionNotificationsSettings = ({ showTitle = true }: { showTitle?: boolean }) => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateFormSubmissionNotifications } = useOrganizationServiceContext();

    const [enabled, setEnabled] = useState(true);
    const [recipients, setRecipients] = useState<string[]>([]);
    const [newRecipient, setNewRecipient] = useState('');
    const [addError, setAddError] = useState<string>();

    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string>();
    const [saveSuccess, setSaveSuccess] = useState(false);

    // Initial UI state from the effective (default-on, seeded-from-org-email) settings. Keyed on the org
    // ID (not the object) on purpose: handleSave calls setWpOrganization(organization) with a NEW object
    // reference, so keying on the whole object would re-fire this seed right after save and clobber the
    // success alert + any in-flight recipient edits. ID-keying still reseeds on load + on org switch.
    // (Mirrors PatientPortalPageSettings.tsx's identical guard.)
    useEffect(() => {
        const effective = getEffectiveFormSubmissionNotifications(currentOrganization);
        setEnabled(effective.enabled);
        setRecipients(effective.recipients);
        setNewRecipient('');
        setAddError(undefined);
        setSaveError(undefined);
        setSaveSuccess(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const handleAddRecipient = () => {
        const email = newRecipient.trim();
        if (!email) {
            return;
        }
        if (!EMAIL_RE.test(email)) {
            setAddError('Enter a valid email address.');
            return;
        }
        if (recipients.some((recipient) => recipient.toLowerCase() === email.toLowerCase())) {
            setAddError('That email is already in the list.');
            return;
        }

        setRecipients((current) => [...current, email]);
        setNewRecipient('');
        setAddError(undefined);
        setSaveSuccess(false);
    };

    const handleRemoveRecipient = (email: string) => {
        setRecipients((current) => current.filter((recipient) => recipient !== email));
        setSaveSuccess(false);
    };

    const handleSave = async () => {
        setSaving(true);
        setSaveError(undefined);
        setSaveSuccess(false);
        try {
            const { organization } = await updateFormSubmissionNotifications({ enabled, recipients });
            setWpOrganization(organization);
            setSaveSuccess(true);
        } catch (err) {
            console.error('Error saving form submission notification settings:', err);
            setSaveError(
                relayServerFailure(err, 'Failed to save notification settings. Please try again.'),
            );
        } finally {
            setSaving(false);
        }
    };

    const fields = (
        <div className="ahr-form-submission-notifications">
            {saveError && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{saveError}</AlertDescription>
                </Alert>
            )}

            {saveSuccess && (
                <Alert>
                    <CheckCircle2 />
                    <AlertDescription>Notification settings saved.</AlertDescription>
                </Alert>
            )}

            <div className="ahr-form-submission-notifications__toggle-row">
                <Checkbox
                    id="form-submission-notifications-enabled"
                    checked={enabled}
                    onCheckedChange={(checked) => {
                        setEnabled(!!checked);
                        setSaveSuccess(false);
                    }}
                />
                <Label htmlFor="form-submission-notifications-enabled">
                    Email staff when a new public form is submitted
                </Label>
            </div>
            <p className="ak-field-help">
                Applies to all public forms for this practice. This does not configure replies to visitors.
            </p>

            {recipients.length > 0 ? (
                <ul className="ahr-form-submission-notifications__recipient-list" aria-label="Recipients">
                    {recipients.map((recipient) => (
                        <li className="ahr-form-submission-notifications__recipient-row" key={recipient}>
                            <span className="ahr-form-submission-notifications__recipient-email">{recipient}</span>
                            <button type="button"
                                    className="btn btn-red-ghost-sm"
                                    onClick={() => handleRemoveRecipient(recipient)}
                                    aria-label={`Remove ${recipient}`}>
                                Remove
                            </button>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="ak-field-help">No recipients yet. Add a staff email address below.</p>
            )}

            <div className="ahr-form-submission-notifications__add">
                <InputControl
                    type="email"
                    label="Add recipient"
                    help="Use a staff notification email address."
                    value={newRecipient}
                    onChange={(value) => {
                        setNewRecipient(value ?? "");
                        setAddError(undefined);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                            event.preventDefault();
                            handleAddRecipient();
                        }
                    }}
                />
                {addError && (
                    <Alert variant="destructive">
                        <AlertCircle />
                        <AlertDescription>{addError}</AlertDescription>
                    </Alert>
                )}
                <button type="button" className="btn btn-blue-ghost self-start" onClick={handleAddRecipient}>
                    Add recipient
                </button>
            </div>

            <p className="ak-field-help">
                Bot protection is managed by Akashic. No CAPTCHA keys or setup are required here.
            </p>
        </div>
    );

    const saveButton = (
        <button type="button" className="btn btn-green" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving...' : 'Save settings'}
        </button>
    );

    // Inside a dialog the dialog title names this already, and Save sits in the dialog footer.
    if (!showTitle) {
        return (
            <>
                <div className="ak-overlay__body">{fields}</div>
                <div className="ak-overlay__footer">{saveButton}</div>
            </>
        );
    }

    // ui/heading applies typography inline: a class rule loses to the portal root's global h2 rule.
    return (
        <div className="ahr-public-form-settings">
            <Heading level={2} style={{ fontSize: 24, marginBottom: 24 }}>Akashic Public Form Settings</Heading>
            <Heading level={2} style={{ fontSize: 20, marginBottom: 12 }}>Notifications</Heading>
            <div className="ahr-form-submission-notifications__card">{fields}</div>
            <div className="ahr-form-submission-notifications__save-row">{saveButton}</div>
        </div>
    );
};

export default FormSubmissionNotificationsSettings;
