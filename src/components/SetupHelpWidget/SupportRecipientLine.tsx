import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useState, type ReactNode } from 'react';
import { useRereadOnReturn } from '../../hooks/useRereadOnReturn';
import { useAuthServiceContext } from '../../services';
import { useSupportTicketService, type SupportTicketRecipient } from '../../services/SupportTicketService';
import { useSupportTicketRaised } from '../../utils/supportTicketRaised';

const SupportRecipientContext = createContext<{ message?: string; watch: () => () => void } | undefined>(undefined);

export const supportRecipientName = (recipient: SupportTicketRecipient) =>
    recipient.kind === 'akashic' ? 'Akashic support' : recipient.name || 'your practice’s support contact';

export const SupportRecipientProvider = ({ children }: { children: ReactNode }) => {
    const { currentOrganization, currentUser, credentialEpoch } = useAuthServiceContext();
    const organizationId = currentOrganization?.id;
    const practitioner = currentUser?.fhir?.resourceType === 'Practitioner' ? currentUser.fhir.id : undefined;
    const scope = organizationId && practitioner ? JSON.stringify([organizationId, practitioner, credentialEpoch]) : undefined;
    const { readSupportRecipient } = useSupportTicketService();
    const [readers, setReaders] = useState(0);
    const [revision, refresh] = useReducer((value: number) => value + 1, 0);
    const enabled = Boolean(scope) && readers > 0;
    const lookup = useMemo(() => enabled ? { scope, revision } : undefined, [enabled, scope, revision]);
    const [answer, setAnswer] = useState<{ lookup: NonNullable<typeof lookup>; message: string }>();

    const watch = useCallback(() => {
        setReaders(count => count + 1);
        refresh();
        return () => setReaders(count => count - 1);
    }, [refresh]);
    useRereadOnReturn(refresh, enabled);
    useSupportTicketRaised(() => { if (enabled) refresh(); });

    useEffect(() => {
        if (!lookup || !organizationId) return;
        const request = new AbortController();
        const publish = (message: string) => {
            if (!request.signal.aborted) setAnswer({ lookup, message });
        };
        const unavailable = 'We could not check who gets your ticket.';
        void readSupportRecipient(organizationId, request.signal).then(
            recipient => publish(recipient ? `Tickets currently go to ${supportRecipientName(recipient)}.` : unavailable),
            () => publish(unavailable),
        );
        return () => request.abort();
    }, [lookup, organizationId, readSupportRecipient]);

    const message = scope
        ? answer && answer.lookup === lookup ? answer.message : 'Checking who gets your ticket…'
        : undefined;
    return <SupportRecipientContext.Provider value={{ message, watch }}>{children}</SupportRecipientContext.Provider>;
};

export const SupportRecipientLine = ({ className }: { className: string }) => {
    const recipient = useContext(SupportRecipientContext);
    const watch = recipient?.watch;
    useLayoutEffect(() => watch?.(), [watch]);
    return recipient?.message ? <p className={className} aria-live="polite">{recipient.message}</p> : null;
};
