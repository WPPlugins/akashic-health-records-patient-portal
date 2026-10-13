import { useEffect, useState } from 'react';
import { AlertCircle, Loader2, Share2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import {
    DEFAULT_REFERRAL_ROUTING_POLICY,
    REFERRAL_DESTINATIONS,
    resolveOrgReferralRouting,
} from '../../../config/referralRouting.ts';
import type { ReferralDestination, ReferralRoutingPolicy } from '../../../config/referralRouting.ts';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { RadioGroup, RadioGroupItem } from '../../../components/ui/radio-group.tsx';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '../../../components/ui/select.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { readOrganizationNpi } from '../../../utils/organizationNpi.ts';
import { useReferralWorkbenchService } from '../../../services/ReferralWorkbenchService.tsx';
import type { ReferralSharedRouting } from '../../../services/ReferralWorkbenchService.tsx';

//, client half - where this practice's incoming referrals land.
//
// WHAT ACTUALLY READS THIS, stated because the previous version of this comment asserted a second reader
// that does not exist and reads as a description of behaviour. Anybody checking whether the setting
// matters found a confident answer that was wrong, which is why nobody looked.
//
// THE RECEIVING SIDE READS IT, and that half is real: the redeem handler asks for this practice's
// destination and, when it is the front desk, delivers the arriving referral as a message into the
// existing front-desk pooled thread. That is Spencer's 2026-08-23 ruling - the front-desk option needed
// no new surface, because the option's own copy already promised "alongside everything else they handle".
//
// THE SENDING SIDE READS IT TOO. The referral directory carries TWO flags rather than
// one: `onAkashic` says this practice has an account, and `acceptsReferrals` says a referral sent through
// Akashic would land somewhere it has designated - which is this setting, read by the server's own
// `acceptsInSystemReferrals` off the Organization resource it already fetched to confirm the NPI match.
// => Choosing a destination here is what makes this practice addressable in-system to another practice.
//
// AND IT ONLY WORKS IF THIS PRACTICE HAS RECORDED AN NPI, because the directory matches registry
// listings to Akashic accounts on that number and nothing else. A practice with a destination and no NPI
// is still invisible to a sender - the setting is necessary and is not sufficient.
//
// AND THE QUEUE ROW IS NOT GATED ON THIS AT ALL, which is the part that must not drift: the redeem
// handler writes the row before it reads this setting. A destination decides WHERE a referral lands and
// must never decide WHETHER it lands.
//
// Mirrors AppointmentPolicySection's shape exactly, because the server module it talks to deliberately
// mirrors that one: Radix ui/* + Tailwind + lucide, seed-on-org-change via an ID-keyed effect,
// `btn btn-green` save, and the server's 400 surfaced verbatim.
//
// There is no GET for this setting - the saved routing travels only on the Organization resource, so the
// initial state comes from resolveOrgReferralRouting(currentOrganization).
const NOT_CHOSEN = 'not-chosen';

// Radix will not take an empty string as an item value, so "no preference" needs a token of its own.
// It is mapped back to `undefined` on the way out, because the server's own list drops anything it does
// not recognise and an invented method would render as a channel nobody can use.
const NO_PREFERENCE = 'no-preference';

/*
 * HOW ANOTHER PRACTICE SHOULD REACH THIS ONE - the second half of the same question, and the design
 * named it alongside the destination: *"Capture the contact method at onboarding - first row of the
 * shared contact table, self-reported rather than guessed from NPPES."*
 *
 * IT IS SELF-REPORTED, WHICH IS THE WHOLE REASON IT IS A FORM. The registry carries an address and a
 * phone; it does not carry which desk referrals go to, or that the fax by the door is the wrong one.
 * Only the practice knows that, and every practice that ever refers here inherits what is typed.
 *
 * NO PRIVATE NOTE HERE, deliberately. The note on this table is one org's private observation about
 * ANOTHER practice - a relationship somebody earned. A practice writing about itself has no such thing,
 * and offering the field would invite a note nobody but its author can ever read.
 */
const CONTACT_FIELDS: {
    key: keyof ReferralSharedRouting;
    label: string;
    help?: string;
    type?: string;
}[] = [
    {
        key: 'fax',
        label: 'Fax number for referrals',
        help: 'Where a practice that cannot reach you through Akashic should send the packet.',
    },
    { key: 'phone', label: 'Phone number for referrals' },
    { key: 'email', label: 'Email address for referrals', type: 'email' },
    {
        key: 'routeTo',
        label: 'Who referrals should be addressed to',
        // A ROLE OR A DESK, NEVER A PERSON. The whole table is shared, so a named individual here is
        // published to every practice that ever refers - and it goes stale the day they leave.
        help: 'A role or a desk — "the referral department", not a person\'s name.',
    },
    {
        key: 'hours',
        label: 'When somebody can be reached',
        help: 'For example, "Mon–Thu 8–4, closed Fridays".',
    },
];

/** What the practice would rather receive. Mirrors the server's own list, which drops anything else. */
const PREFERRED_METHODS: { value: NonNullable<ReferralSharedRouting['preferredMethod']>; label: string }[] = [
    { value: 'in-system', label: 'Through Akashic' },
    { value: 'fax', label: 'Fax' },
    { value: 'phone', label: 'Phone' },
    { value: 'email', label: 'Email' },
    { value: 'portal', label: 'Our own portal' },
];

const OPTIONS: { value: ReferralDestination; label: string; help: string }[] = [
    {
        value: REFERRAL_DESTINATIONS.FRONT_DESK,
        label: 'The front desk',
        help: 'Referrals arrive with the receptionists, alongside everything else they handle.',
    },
    {
        value: REFERRAL_DESTINATIONS.REFERRAL_WORKSPACE,
        label: 'A referral workspace',
        help: 'Referrals go to staff who hold the Referral Coordinator role. Use this when referrals are somebody’s job rather than part of the front desk’s.',
    },
];

const ReferralRoutingSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateReferralRoutingSettings } = useOrganizationServiceContext();

    const { readReferralContact, saveReferralContact } = useReferralWorkbenchService();

    const [policy, setPolicy] = useState<ReferralRoutingPolicy>(DEFAULT_REFERRAL_ROUTING_POLICY);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();

    const [contact, setContact] = useState<ReferralSharedRouting>({});
    const [contactSaving, setContactSaving] = useState(false);
    const [contactSaved, setContactSaved] = useState(false);
    const [contactError, setContactError] = useState<string>();

    // THE ROW IS KEYED BY THIS PRACTICE'S OWN NPI, which is also what the server checks the write
    // against. No NPI means there is no row to write, and the copy says so rather than offering a form
    // that would be refused.
    const npi = readOrganizationNpi(currentOrganization ?? undefined);

    // Keyed on the org ID, not the object - the same guard its siblings carry: save calls
    // setWpOrganization with a NEW object reference, so keying on the whole object would re-seed right
    // after save and clobber the just-saved state.
    useEffect(() => {
        setPolicy(resolveOrgReferralRouting(currentOrganization ?? undefined));
        setError(undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    /*
     * SEED FROM WHAT IS STORED, and this is not cosmetic. The row is shared: a colleague may have
     * recorded the fax last week, and a form that opened blank over it would look like nothing was set
     * and invite somebody to save an empty value over their work. An absent key leaves the stored value
     * alone, so a blank field only clears something if it is deliberately blanked.
     */
    useEffect(() => {
        if (!npi) return;

        let live = true;
        void readReferralContact(npi)
            .then((stored) => {
                if (!live) return;
                const { updatedAt: _updatedAt, ...shared } = stored.shared ?? {};
                setContact(shared);
            })
            .catch((err) => {
                // Nothing has failed to SAVE, so this must not read as a save failure. An unreadable
                // row leaves an empty form, which is what a practice that has never answered sees.
                if (live) console.error('Could not read this practice\'s referral contact details:', err);
            });

        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id, npi]);

    const handleSaveContact = async () => {
        if (!npi) return;

        setContactSaving(true);
        setContactError(undefined);
        setContactSaved(false);
        try {
            // `shared` ONLY. The private note on this table is one practice's observation about
            // ANOTHER, and a practice has no such note about itself.
            await saveReferralContact(npi, { shared: contact });
            setContactSaved(true);
        } catch (err) {
            console.error('Error saving this practice\'s referral contact details:', err);
            setContactError(relayServerFailure(err, 'Failed to save these details. Please try again.'));
        } finally {
            setContactSaving(false);
        }
    };

    const handleSave = async () => {
        setSaving(true);
        setError(undefined);
        try {
            const { organization } = await updateReferralRoutingSettings(policy);
            setWpOrganization(organization);
            setPolicy(resolveOrgReferralRouting(organization));
        } catch (err) {
            console.error('Error saving the referral routing setting:', err);
            setError(relayServerFailure(err, 'Failed to save this setting. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="ahr-referral-routing space-y-4">
            <div>
                <h2 className="ak-section-title">Incoming referrals</h2>
                <p className="text-sm text-muted-foreground">
                    Where referrals from other practices arrive.
                </p>
            </div>

            <RadioGroup
                value={policy.destination ?? NOT_CHOSEN}
                disabled={saving}
                onValueChange={(value) =>
                    setPolicy(value === NOT_CHOSEN ? {} : { destination: value as ReferralDestination })
                }
                className="space-y-3"
            >
                {OPTIONS.map((option) => (
                    <div key={option.value} className="flex items-start gap-2">
                        <RadioGroupItem value={option.value} id={`referral-routing-${option.value}`} />
                        <div className="space-y-1">
                            <Label
                                htmlFor={`referral-routing-${option.value}`}
                                className="flex items-center gap-1.5 font-normal"
                            >
                                <Share2 className="h-4 w-4" aria-hidden="true" />
                                {option.label}
                            </Label>
                            <p className="ak-field-help">{option.help}</p>
                        </div>
                    </div>
                ))}

                {/*
                    🚨 "NOT CHOSEN" IS A REAL, SELECTABLE STATE, and it is not a placeholder.
                    A practice that has designated nowhere is one other practices cannot deliver to
                    in-system — they fax instead, which is what they do today anyway. Leaving this out
                    would mean a practice could never WITHDRAW: once it had chosen, every sending
                    practice would keep delivering into a queue it may have stopped watching.
                    ⭐ And it is why the copy says what NOT choosing means, rather than treating it as an
                    empty value nobody would pick on purpose.
                */}
                <div className="flex items-start gap-2">
                    <RadioGroupItem value={NOT_CHOSEN} id="referral-routing-none" />
                    <div className="space-y-1">
                        <Label htmlFor="referral-routing-none" className="font-normal">
                            We don’t take referrals through Akashic
                        </Label>
                        <p className="ak-field-help">
                            Other practices will send you referrals by fax or phone, the way they do now.
                        </p>
                    </div>
                </div>
            </RadioGroup>

            {error && (
                <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            <div className="flex justify-end">
                <Button className="btn btn-green" onClick={handleSave} disabled={saving}>
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    {saving ? 'Saving...' : 'Save'}
                </Button>
            </div>

            <div className="border-t border-border pt-4">
                <h3 className="ak-section-title">How another practice should reach you</h3>
                <p className="text-sm text-muted-foreground">
                    Shared with any practice referring a patient to you. It is how they reach you when
                    they cannot send through Akashic.
                </p>
            </div>

            {/*
                NO NPI, NO ROW. The record is keyed by this practice's NPI and the server checks a write
                against it, so a form offered here would be refused on save. Saying why, and naming where
                the NPI is recorded, beats a set of disabled inputs with nothing explaining them.
            */}
            {!npi ? (
                <Alert>
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                        Record your practice&rsquo;s NPI above first. Other practices find you by that
                        number, so there is nowhere to file these details until it is set.
                    </AlertDescription>
                </Alert>
            ) : (
                <>
                    <div className="space-y-2">
                        <Label htmlFor="referral-contact-preferred" className="font-normal">
                            How would you rather receive referrals?
                        </Label>
                        <Select
                            value={contact.preferredMethod ?? NO_PREFERENCE}
                            disabled={contactSaving}
                            onValueChange={(value) => setContact((current) => ({
                                ...current,
                                preferredMethod: value === NO_PREFERENCE
                                    ? undefined
                                    : (value as ReferralSharedRouting['preferredMethod']),
                            }))}
                        >
                            <SelectTrigger id="referral-contact-preferred">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {/* An unanswered preference is a real state - it means "no strong view". */}
                                <SelectItem value={NO_PREFERENCE}>No preference</SelectItem>
                                {PREFERRED_METHODS.map((method) => (
                                    <SelectItem key={method.value} value={method.value}>
                                        {method.label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>

                    {CONTACT_FIELDS.map((field) => (
                        <div key={field.key} className="space-y-1.5">
                            <Label htmlFor={`referral-contact-${field.key}`} className="font-normal">
                                {field.label}
                            </Label>
                            <Input
                                id={`referral-contact-${field.key}`}
                                type={field.type ?? 'text'}
                                value={(contact[field.key] as string | undefined) ?? ''}
                                disabled={contactSaving}
                                onChange={(event) => setContact((current) => ({
                                    ...current,
                                    [field.key]: event.target.value,
                                }))}
                            />
                            {field.help && (
                                <p className="ak-field-help">{field.help}</p>
                            )}
                        </div>
                    ))}

                    {contactError && (
                        <Alert variant="destructive">
                            <AlertCircle className="h-4 w-4" />
                            <AlertDescription>{contactError}</AlertDescription>
                        </Alert>
                    )}

                    <div className="flex items-center justify-end gap-3">
                        {/*
                            SAID ONLY AFTER A SAVE THAT ANSWERED. These details reach every practice that
                            refers here, so somebody who typed a fax number and walked away needs to know
                            it actually landed rather than assuming it from the form closing.
                        */}
                        {contactSaved && !contactSaving && (
                            <span className="text-sm text-muted-foreground">Saved</span>
                        )}
                        <Button
                            className="btn btn-green"
                            onClick={handleSaveContact}
                            disabled={contactSaving}
                        >
                            {contactSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                            {contactSaving ? 'Saving...' : 'Save contact details'}
                        </Button>
                    </div>
                </>
            )}
        </div>
    );
};

export default ReferralRoutingSection;
