import { useEffect, useState } from 'react';
import { AlertCircle, BadgeCheck, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { readOrganizationNpi } from '../../../utils/organizationNpi.ts';

// The practice records or corrects its NPI.
//
// UNTIL THIS EXISTED THE NUMBER COULD ONLY BE SET ONCE, at signup, where it is optional. A practice
// that skipped it had no way to record one afterwards and stayed invisible to the referral directory
// forever, because the sender-side lookup matches on this identifier and nothing else ever wrote one.
//
// Mirrors AppointmentPolicySection's shape - seed from the organization on an id-keyed effect, save,
// push the returned Organization back into auth. There is no GET: the NPI travels on the Organization
// resource like every other org setting.
const PracticeNpiSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateOrganizationNpi } = useOrganizationServiceContext();

    const [npi, setNpi] = useState('');
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const [saved, setSaved] = useState(false);

    const stored = readOrganizationNpi(currentOrganization ?? undefined);

    // Keyed on the id rather than the object, the same guard the sibling sections carry: save calls
    // setWpOrganization with a new object reference, so keying on the object would re-seed immediately
    // after a save.
    useEffect(() => {
        setNpi(readOrganizationNpi(currentOrganization ?? undefined) ?? '');
        setError(undefined);
        setSaved(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const handleSave = async () => {
        setSaving(true);
        setError(undefined);
        setSaved(false);
        try {
            const { organization } = await updateOrganizationNpi(npi.trim());
            // A no-op save returns no organization - the server answers `unchanged` and writes nothing.
            // Pushing `undefined` into auth here would blank the whole org for every screen.
            if (organization) setWpOrganization(organization);
            setSaved(true);
        } catch (err) {
            console.error('Error saving the practice NPI:', err);
            // THE SERVER'S OWN SENTENCE, and it is doing real work here rather than being relayed for
            // tidiness. There are three distinct refusals - malformed, not in the registry, already
            // registered to another practice - and each has a different next step for the person
            // reading it. A generic "could not save" sends them to the wrong one.
            setError(relayServerFailure(err, 'That NPI could not be saved. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="ahr-practice-npi space-y-4">
            <div>
                <h2 className="ak-section-title">Practice NPI</h2>
                <p className="text-sm text-muted-foreground">
                    Your organization&rsquo;s NPI, as it appears in the national registry.
                </p>
            </div>

            <div className="space-y-1">
                <Label htmlFor="practice-npi">NPI</Label>
                <Input
                    id="practice-npi"
                    type="text"
                    value={npi}
                    inputMode="numeric"
                    placeholder="10 digits"
                    disabled={saving}
                    onChange={(event) => {
                        setNpi(event.target.value);
                        setSaved(false);
                    }}
                />
                {/* SAYS WHAT RECORDING IT DOES, because a practice asked for a number with no stated
                    purpose will leave the field empty - which is exactly the state that made this
                    section necessary. */}
                <p className="ak-field-help">
                    Other practices find you by this number when they send a referral. We check it
                    against the national registry before saving it.
                </p>
            </div>

            {error && (
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {saved && !error && (
                <Alert>
                    <BadgeCheck className="h-4 w-4" />
                    <AlertDescription>Saved and verified against the national registry.</AlertDescription>
                </Alert>
            )}

            <div className="flex justify-end">
                <Button
                    className="btn btn-green"
                    onClick={handleSave}
                    // A blank field has nothing to save, and the server refuses one rather than
                    // treating it as "remove my NPI" - so offering the button would promise a refusal.
                    // Unchanged is allowed through: the server answers it idempotently, and a disabled
                    // Save on a field that looks filled in reads as broken.
                    disabled={saving || npi.trim() === ''}
                >
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {saving ? 'Saving...' : stored ? 'Update' : 'Save'}
                </Button>
            </div>
        </div>
    );
};

export default PracticeNpiSection;
