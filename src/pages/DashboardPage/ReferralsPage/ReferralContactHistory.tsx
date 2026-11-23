import type { ReferralContactAttempt } from '../../../services/ReferralWorkbenchService';
import { formatDateTime } from '../../../utils/dateUtils';
import { EmptyState } from '../../../components/ui/empty-state';
import { useAuthServiceContext } from '../../../services';
import { formatFhirHumanName } from '../../../utils/fhirHumanName';

const METHODS = { phone: 'Phone call', fax: 'Fax', 'in-system': 'Through Akashic' };

const contactOutcome = (attempt: ReferralContactAttempt) => {
    if (attempt.method === 'fax' && /^Packet faxed \(vendor job [^)]+\)$/.test(attempt.outcome ?? '')) return 'Packet faxed';
    if (attempt.method === 'fax' && /^Fax not accepted by the vendor \([^)]+\)$/.test(attempt.outcome ?? '')) return 'The fax service did not accept the packet.';
    return attempt.outcome || 'Outcome not recorded.';
};

export const ReferralContactHistory = ({ contacts }: { contacts?: ReferralContactAttempt[] }) => {
    const { currentUser } = useAuthServiceContext();
    const staffName = (recordedBy?: string) => {
        const by = recordedBy?.trim();
        if (!by) return undefined;
        const self = currentUser?.fhir;
        if (self?.resourceType === 'Practitioner' && [currentUser?.cognito?.username, currentUser?.cognito?.sub, `Practitioner/${self.id}`].includes(by)) {
            return formatFhirHumanName(self.name, { emptyText: '' }) || undefined;
        }
        if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(by) || /^[A-Za-z]+\//.test(by)
            || /^(?:https?:\/\/|urn:|\d+$)/i.test(by) || /^(?=.*\d)[A-Za-z0-9_-]{20,}$/.test(by)) return undefined;
        return by;
    };
    return (
    <section aria-label="Contact history" className="space-y-2 break-words">
        <h3 className="ak-label" tabIndex={-1} data-contact-history-heading>Contact history</h3>
        {contacts === undefined ? (
            <p className="ak-field-help">We cannot show the saved contact history right now. Some contact may still be recorded.</p>
        ) : contacts.length === 0 ? (
            <EmptyState size="compact" title="No contact attempts recorded yet." />
        ) : (
            <ol className="space-y-3">
                {contacts.map((attempt, at) => {
                    const name = attempt.recordedByDisplay?.trim() || staffName(attempt.recordedBy);
                    return (
                    <li key={`${attempt.id ?? 'contact'}-${at}`} className="space-y-1">
                        <p>{METHODS[attempt.method]} · {formatDateTime(attempt.occurredAt)}</p>
                        {attempt.recipient ? <p>Contacted: {attempt.recipient}</p> : null}
                        {attempt.spokeWith ? <p>Spoke with: {attempt.spokeWith}</p> : null}
                        <p className="whitespace-pre-wrap">{contactOutcome(attempt)}</p>
                        <p className="ak-field-help">{name ? `Recorded by: ${name}` : 'Staff name not recorded.'}</p>
                    </li>
                    );
                })}
            </ol>
        )}
    </section>
    );
};
