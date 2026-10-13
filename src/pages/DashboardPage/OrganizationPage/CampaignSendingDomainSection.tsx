import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import {
    resolveCampaignSendingIdentity,
    type DnsRecord,
} from '../../../config/campaignMailingAddress.ts';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Label } from '../../../components/ui/label.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import SandboxDisabled from '../../../components/SandboxMode/SandboxDisabled';
import { environment } from '../../../environments/environment';

// phase 2 - the practice verifies its OWN sending domain.
//
// WHY A PRACTICE HAS TO DO THIS AT ALL, stated on screen rather than assumed: marketing email
// goes out from THEIR domain, not ours. Spencer's ruling, and the reason is deliverability - SES
// reputation is pooled, so one practice's stale list would otherwise degrade every other practice's
// appointment reminders. Until this is verified, campaigns do not send. That is a hard bar, so the
// screen has to be honest about it rather than presenting an optional-looking form.
//
// The DNS records come FROM THE SERVER and are rendered as given. Deriving them here would be a
// second definition of something a human retypes into a registrar - and a wrong host does not error
// anywhere, it just means the domain never verifies.

const StatusLine = ({
    status, mailFromStatus,
}: {
    status: 'pending' | 'verified' | 'failed';
    mailFromStatus: 'pending' | 'verified' | 'failed' | null;
}) => {
    // DKIM AND THE MAIL FROM VERIFY SEPARATELY, and both are required. Saying only "pending"
    // sends a practice back to re-read three CNAMEs that are already correct while the MX is the
    // thing actually missing - and the MX is the one people skip, because it looks like an extra.
    const mailFromOutstanding = status !== 'verified' && mailFromStatus !== 'verified';

    if (status === 'verified') {
        return (
            <Alert>
                <CheckCircle2 />
                <AlertDescription>
                    {/* Says the CONSEQUENCE, not just the state. "Verified" alone leaves a practice
                        wondering whether anything else is needed before they can run a campaign. */}
                    Verified — your campaigns can send, and patients will see your practice as the
                    sender.
                </AlertDescription>
            </Alert>
        );
    }
    if (status === 'failed') {
        return (
            <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>
                    Verification failed. Check that each record below was added exactly as shown,
                    then check again.
                </AlertDescription>
            </Alert>
        );
    }
    return (
        <Alert>
            <Clock />
            <AlertDescription>
                {/* Pending is NOT an error and must not read like one — DNS propagation is minutes
                    to days, and a practice that reads this as a failure will start over needlessly. */}
                Waiting on DNS. Add the records below at your domain provider, then check again.
                This can take anywhere from a few minutes to a couple of days.
                {mailFromOutstanding && (
                    <>
                        {' '}
                        <strong>
                            The MX and TXT records are still outstanding — those are the ones people
                            most often miss, and mail will not send without them.
                        </strong>
                    </>
                )}
            </AlertDescription>
        </Alert>
    );
};

const DnsTable = ({ records }: { records: DnsRecord[] }) => (
    <div className="overflow-x-auto">
        <table className="w-full text-sm">
            <thead>
                <tr className="text-left text-muted-foreground">
                    <th className="py-1 pr-4 font-medium">Type</th>
                    <th className="py-1 pr-4 font-medium">Name / Host</th>
                    <th className="py-1 font-medium">Value</th>
                </tr>
            </thead>
            <tbody>
                {records.map((record) => (
                    <tr key={`${record.type}-${record.host}-${record.value}`} className="align-top">
                        <td className="py-1 pr-4 font-mono text-xs">{record.type}</td>
                        <td className="py-1 pr-4 font-mono text-xs break-all">{record.host}</td>
                        <td className="py-1 font-mono text-xs break-all">{record.value}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    </div>
);

const CampaignSendingDomainSection = () => {
    const { currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateCampaignSendingIdentity, checkCampaignSendingIdentity } =
        useOrganizationServiceContext();

    const stored = resolveCampaignSendingIdentity(currentOrganization);
    const [domain, setDomain] = useState('');
    const [records, setRecords] = useState<DnsRecord[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();

    // Keyed on the org ID, not the object - every sibling section carries this guard: saving calls
    // setWpOrganization with a NEW reference, so object-keying re-seeds and wipes in-flight edits.
    useEffect(() => {
        setDomain(resolveCampaignSendingIdentity(currentOrganization)?.domain ?? '');
        setRecords([]);
        setError(undefined);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id]);

    const run = async (action: () => Promise<{ organization: unknown; settings: { dnsRecords: DnsRecord[] } }>) => {
        if (environment.inSandboxMode) return;
        setBusy(true);
        setError(undefined);
        try {
            const { organization, settings } = await action();
            setWpOrganization(organization as never);
            // Rendered as the server gave them - never re-derived here.
            setRecords(settings.dnsRecords ?? []);
        } catch (err) {
            console.error('Campaign sending-domain request failed:', err);
            // Surfaced verbatim: the server's 400 explains what to type ("not a full web address"),
            // and a generic "try again" strips the only actionable sentence.
            setError(relayServerFailure(err, 'Could not save the sending domain. Try again.'));
        } finally {
            setBusy(false);
        }
    };

    const shown = records.length > 0 ? records : [];

    return (
        <SandboxDisabled>
        <div className="ahr-campaign-sending-domain space-y-4">
            <div>
                <h2 className="ak-section-title">Marketing Email Sending Domain</h2>
                <p className="ak-card__description">
                    Marketing emails are sent from your practice&apos;s own domain, so patients see
                    you as the sender. <strong>Campaigns cannot send until this is verified.</strong>
                </p>
            </div>

            {error && (
                <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {/* THE UNSET CASE SAYS SO, and until now it was the only case that did not.

                Every state a practice can reach by ACTING - pending, verified, failed - got a line
                of its own. The state a practice is in before it acts got nothing: a heading, a
                sentence, an empty field and a disabled button, which is indistinguishable from an
                optional preference they have chosen not to set.

                Measured at Great River on 2026-09-13: the domain is unset, campaigns cannot send,
                and the practice's own setup checklist reads 13 of 13. So every surface that could
                have told them was either silent or saying the opposite.

                The sibling section one card above does this correctly and is the control - it names
                the requirement AND shows the resolved state, 'Marketing emails currently show your
                primary address: ...'. A reader can tell at a glance where that one stands. This one
                they could not.

                It is not an error and must not wear the destructive variant. Nothing has gone wrong;
                a step has not been taken yet, and the difference matters to somebody deciding
                whether they have broken something. */}
            {stored
                ? <StatusLine status={stored.status} mailFromStatus={stored.mailFromStatus} />
                : (
                    <Alert>
                        <AlertCircle />
                        <AlertDescription>
                            No sending domain yet, so campaigns cannot send. Enter the domain your
                            practice sends email from below and we will give you the records to add
                            at your domain provider.
                        </AlertDescription>
                    </Alert>
                )}

            <div className="flex items-end gap-2">
                <div className="flex-1">
                    <Label htmlFor="campaign-sending-domain">Your email domain</Label>
                    <Input
                        id="campaign-sending-domain"
                        value={domain}
                        disabled={busy || environment.inSandboxMode}
                        placeholder="greatriverfamily.com"
                        onChange={(event) => setDomain(event.target.value)}
                    />
                </div>
                <Button
                    className="btn btn-blue"
                    disabled={busy || environment.inSandboxMode || domain.trim().length === 0}
                    onClick={() => run(() => updateCampaignSendingIdentity({ domain: domain.trim() }))}
                >
                    {busy && <Loader2 className="animate-spin" />}
                    {stored ? 'Change domain' : 'Start verification'}
                </Button>
            </div>

            {stored && (
                <Button className="btn btn-blue" disabled={busy || environment.inSandboxMode} onClick={() => run(checkCampaignSendingIdentity)}>
                    {busy && <Loader2 className="animate-spin" />}
                    Check verification status
                </Button>
            )}

            {shown.length > 0 && (
                <div className="space-y-2">
                    <p className="text-sm">
                        Add these records at your domain provider. All of them are required —
                        {' '}
                        {/* The MX and TXT are not optional extras: without them SPF aligns to Amazon
                            rather than the practice, and a practice publishing a DMARC policy fails
                            its own mail. A practice that adds only the CNAMEs can reach "verified"
                            and still land in spam, so the screen must not imply they are secondary. */}
                        the MX and TXT records are what stop your mail being marked as spam.
                    </p>
                    <DnsTable records={shown} />
                </div>
            )}
        </div>
        </SandboxDisabled>
    );
};

export default CampaignSendingDomainSection;
