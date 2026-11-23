import { useEffect, useRef, useState } from 'react';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useOrganizationServiceContext } from '../../../services/OrganizationService';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { environment } from '../../../environments/environment';
import type { StaffInvitationSenderAction, StaffInvitationSenderStatus } from '../../../config/staffInvitationSender';

export default function StaffInvitationSenderSection({ patientReminders = false }: { patientReminders?: boolean }) {
    const { currentOrganization } = useAuthServiceContext();
    const { readStaffInvitationSender, changeStaffInvitationSender, readPatientReminderSender, changePatientReminderSender } =
        useOrganizationServiceContext();
    const readSender = patientReminders ? readPatientReminderSender : readStaffInvitationSender;
    const changeSender = patientReminders ? changePatientReminderSender : changeStaffInvitationSender;
    const heading = patientReminders ? 'Patient appointment reminders' : 'Staff invitations';
    const headingId = patientReminders ? 'patient-reminder-sender-heading' : 'staff-sender-heading';
    const messageType = patientReminders ? 'appointment reminders' : 'staff invitations';
    const [status, setStatus] = useState<StaffInvitationSenderStatus>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState(false);
    const sequence = useRef(0);
    const writing = useRef(false);
    const scope = useSaveScope(currentOrganization?.id, () => {
        writing.current = false;
        setBusy(false);
    });

    const load = async (action?: StaffInvitationSenderAction) => {
        if (environment.inSandboxMode || writing.current) return;
        const request = ++sequence.current;
        const operation = scope.start();
        if (action) writing.current = true;
        setBusy(true);
        setError(false);
        try {
            const result = await operation.step(() => action
                ? changeSender(action, operation.transport)
                : readSender(operation.transport), Boolean(action));
            operation.admit();
            if (request === sequence.current) setStatus(result);
        } catch (failure) {
            if (operation.belongs() && request === sequence.current && !isSaveRetired(failure)) {
                setStatus(undefined);
                setError(true);
            }
        } finally {
            if (operation.belongs() && request === sequence.current) {
                writing.current = false;
                setBusy(false);
            }
            operation.retire();
        }
    };

    useEffect(() => {
        void load();
        // The selected domain can change after a successful check in the neighboring section.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentOrganization?.id, currentOrganization?.meta?.versionId]);

    if (environment.inSandboxMode) return null;
    return (
        <section className="space-y-3" aria-labelledby={headingId}>
            <h2 id={headingId} className="ak-section-title">{heading}</h2>
            {!status && !error && <p role="status">{patientReminders ? 'Checking appointment reminder email settings.' : 'Checking staff invitation email settings.'}</p>}
            {error && (
                <div role="status" className="space-y-2">
                    <p>We couldn’t confirm the {patientReminders ? 'appointment reminder' : 'staff invitation'} settings. Read the current status before trying again.</p>
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void load()}>Read status</button>
                </div>
            )}
            {status?.state === 'unavailable' && <p>Verify your email domain before setting up {messageType} from your practice.</p>}
            {status?.state === 'off' && (
                <>
                    <p>{heading} come from Akashic until you turn on your practice email.</p>
                    <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void load('start')}>
                        Set up practice email for {patientReminders ? 'reminders' : 'invitations'}
                    </button>
                </>
            )}
            {status?.state === 'pending' && status.record && (
                <>
                    <p>Add this as a separate TXT value at your domain provider to authorize {messageType} from {status.domain}.</p>
                    <dl className="space-y-2 text-sm">
                        <div><dt>Name / host</dt><dd className="break-all font-mono">{status.record.name}</dd></div>
                        <div><dt>TXT value</dt><dd className="break-all font-mono">{status.record.value}</dd></div>
                    </dl>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void load('verify')}>Verify and turn on</button>
                        <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void load('disable')}>Cancel setup</button>
                    </div>
                </>
            )}
            {status?.state === 'enabled' && (
                <>
                    <p>{patientReminders ? 'Eligible appointment reminders' : heading} can use {status.domain} while its verification records are in place.</p>
                    <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void load('disable')}>
                        Send {patientReminders ? 'reminders' : 'invitations'} from Akashic
                    </button>
                </>
            )}
        </section>
    );
}
