import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Building2 } from 'lucide-react';
import { usePracticeInvitationService, type PracticeInvitation } from '../../services/PracticeInvitationService.tsx';
import { PRACTICE_OWNER_UPDATED_EVENT, useOrganizationOwnerService } from '../../services/OrganizationOwnerService.tsx';
import { useAuthServiceContext } from '../../services/AuthService';
import { authSessionId } from '../../services/authStorage';
import { environment } from '../../environments/environment';
import { startSaveOperation, isSaveRetired, SaveRetiredError, type SaveOperation, type SaveTransport } from '../../utils/saveOperation';
import { decodePracticeInvitation, invitationProgress, readInvitationMarker, retainedInvitationMarkers, writeInvitationMarker, type InvitationMarker, type InvitationMembership } from '../../utils/practiceInvitationRecovery';
import { referencesPractitioner } from '../OrganizationOwnerNotice/ownerReference';

const ACCEPTANCE_DEADLINE_MS = 120_000;
const keyOf = (invitation: PracticeInvitation) => invitation.organizationId + ':' + (invitation.instance ?? invitation.createdAt);
const phaseOf = (invitation: PracticeInvitation) => invitation.progress ? invitationProgress.indexOf(invitation.progress) : -1;
const isTerminal = (invitation: PracticeInvitation) => invitation.status === 'declined' || invitation.outcome === 'completed';

interface ConfirmedOwner {
    organizationId: string;
    practitionerId: string;
    acceptedAt: number;
}

const predatesOwnership = (owner: ConfirmedOwner | undefined, organizationId: string, membership: InvitationMembership | undefined) =>
    Boolean(owner && membership && owner.organizationId === organizationId
        && referencesPractitioner(membership.practitionerId, owner.practitionerId)
        && Date.parse(membership.confirmedAt) <= owner.acceptedAt);

const invitationReceipt = (invitation: PracticeInvitation, practiceId: string | undefined) => ({
    invitation,
    message: invitation.status === 'declined' ? `${invitation.organizationName} was turned down. Nothing was added to your account.`
        : practiceId ? `Your acceptance at ${invitation.organizationName} is complete.`
            : `Your original acceptance at ${invitation.organizationName} is complete. Sign out and back in to check current access.`,
});

interface OpeningProps {
    accountId: string;
    installation: string;
    practiceId?: string;
    confirmedOwner?: ConfirmedOwner;
    onCheck?(): void;
    onAccepted?(): void;
    belongs(): boolean;
    fetchMyPracticeInvitations: ReturnType<typeof usePracticeInvitationService>['fetchMyPracticeInvitations'];
    respondToPracticeInvitation: ReturnType<typeof usePracticeInvitationService>['respondToPracticeInvitation'];
}
export const InvitationOpening: React.FC<OpeningProps> = ({
    accountId, installation, practiceId, confirmedOwner, onCheck, onAccepted, belongs, fetchMyPracticeInvitations, respondToPracticeInvitation,
}) => {
    const [opening] = useState(() => crypto.randomUUID());
    const [invitations, setInvitations] = useState<PracticeInvitation[]>([]);
    const [checked, setChecked] = useState(false);
    const [busy, setBusy] = useState<Record<string, string>>({});
    const [messages, setMessages] = useState<Record<string, string>>({});
    const [settled, setSettled] = useState<Record<string, ReturnType<typeof invitationReceipt>>>({});
    const terminalKeys = useRef(new Set<string>());
    const live = useRef(true);
    const operations = useRef(new Set<SaveOperation>());
    const busyRef = useRef(new Map<string, string>());
    const rowsRef = useRef(invitations);
    rowsRef.current = invitations;
    const marker = (invitation: PracticeInvitation) => invitation.instance
        ? readInvitationMarker(accountId, installation, invitation.organizationId, invitation.instance) : 'unavailable';
    const checkKnownMembership = (value: PracticeInvitation) => {
        const previous = rowsRef.current.find(row => keyOf(row) === keyOf(value));
        const held = marker(value);
        const knownOperation = previous?.operationId ?? (held && held !== 'unavailable' ? held.operationId : undefined);
        if (knownOperation && knownOperation !== value.operationId) throw new Error('Original invitation operation changed');
        const known = previous?.membership ?? (held && held !== 'unavailable' && held.operationId === value.operationId ? held.membership : undefined);
        if (known && value.membership && (known.practitionerId !== value.membership.practitionerId
            || known.practitionerRoleId !== value.membership.practitionerRoleId
            || known.platformManagerRoleId !== value.membership.platformManagerRoleId)) throw new Error('Original membership proof changed');
    };
    const begin = useCallback((deadlineMs?: number) => {
        const operation = startSaveOperation(() => live.current && belongs(), deadlineMs);
        operations.current.add(operation);
        const admit = () => { if (!live.current || !belongs()) throw new SaveRetiredError(); operation.admit(); };
        return { operation, admit, transport: { admit, signal: operation.transport.signal } as SaveTransport };
    }, [belongs]);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
            operations.current.forEach(operation => operation.retire());
            operations.current.clear();
        };
    }, []);
    const merge = (fresh: PracticeInvitation[]) => {
        // A check can finish after a decision settles this exact instance.
        const canMerge = (value: PracticeInvitation) => {
            if (terminalKeys.current.has(keyOf(value))) return false;
            const held = marker(value);
            return isTerminal(value) || !held || held === 'unavailable' || held.state !== 'settled';
        };
        const eligible = fresh.filter(canMerge);
        eligible.forEach(checkKnownMembership);
        const byKey = new Map(rowsRef.current.filter(value => canMerge(value) && (value.operationId || marker(value)))
            .map(value => [keyOf(value), value]));
        const receipts: typeof settled = {};
        for (const value of eligible) {
            const key = keyOf(value), previous = byKey.get(key);
            const held = marker(value);
            if (isTerminal(value)) {
                if (held === 'unavailable') throw new Error('Original recovery storage is unavailable');
                if (held && held.state !== 'settled') {
                    if (!writeInvitationMarker({ ...held, state: 'settled',
                        ...(value.operationId ? { operationId: value.operationId } : {}),
                        ...(value.membership ? { membership: value.membership } : {}) }, held.attempt)) throw new Error('Original recovery changed');
                }
                terminalKeys.current.add(key);
                if (previous || held && held.state !== 'settled') receipts[key] = invitationReceipt(value, practiceId);
                if (value.outcome === 'completed') onAccepted?.();
                byKey.delete(key);
                continue;
            }
            const observed = held && held !== 'unavailable' && held.operationId === value.operationId ? held.membership : undefined;
            byKey.set(keyOf(value), previous?.membership && !value.membership ? { ...previous, currentStanding: 'unavailable' }
                : observed && !value.membership ? { ...value, membership: observed, outcome: 'membership-confirmed', currentStanding: 'unavailable' } : value);
        }
        rowsRef.current = [...byKey.values()];
        setInvitations(rowsRef.current);
        if (Object.keys(receipts).length) setSettled(current => ({ ...current, ...receipts }));
    };
    const load = useCallback(async () => {
        const { operation, admit, transport } = begin();
        try {
            const fresh = await operation.step(() => fetchMyPracticeInvitations(transport));
            admit();
            const decoded = fresh.map(value => decodePracticeInvitation(value, true))
                .filter(value => (!practiceId || value.organizationId === practiceId) && !busyRef.current.has(keyOf(value)));
            admit();
            setMessages(current => ({ ...current, discovery: '' }));
            merge(decoded);
        } catch (error) {
            if (isSaveRetired(error) || !operation.belongs()) return;
            // Known progress remains reachable when its later read is unavailable.
            if (rowsRef.current.length || retainedInvitationMarkers(accountId, installation).length) {
                setMessages(current => ({ ...current, discovery: 'Progress could not be refreshed. Your original invitation is retained.' }));
            } else if (practiceId) {
                setMessages(current => ({ ...current, discovery: 'We could not check your practice invitation. Try again.' }));
            }
        } finally {
            if (practiceId && operation.belongs()) setChecked(true);
            operations.current.delete(operation);
            operation.retire();
        }
    }, [begin, fetchMyPracticeInvitations, practiceId, onAccepted]);
    useEffect(() => { void load(); }, [load]);
    const check = () => { onCheck?.(); void load(); };
    const answer = async (invitation: PracticeInvitation, decision: 'accept' | 'decline' | 'continue') => {
        const key = keyOf(invitation);
        if (busyRef.current.has(key) || !invitation.instance) return;
        const { operation, admit, transport } = begin(decision === 'decline' ? undefined : ACCEPTANCE_DEADLINE_MS);
        const attempt = crypto.randomUUID();
        busyRef.current.set(key, attempt); setBusy(current => ({ ...current, [key]: attempt }));
        setMessages(current => ({ ...current, [key]: '' }));
        let held: InvitationMarker | undefined;
        let priorMarker: InvitationMarker | undefined;
        let retained = false;
        const ownMarker = () => {
            const current = marker(invitation);
            return current && current !== 'unavailable' && current.state !== 'settled' && current.attempt === attempt;
        };
        try {
            admit();
            let selected = invitation;
            const prior = marker(invitation);
            if (prior === 'unavailable') throw new Error('Invitation recovery storage is unavailable');
            priorMarker = prior;
            if (decision === 'accept' && prior && prior.state !== 'unsent') throw new Error('Check the original invitation before continuing');
            if (decision === 'continue') {
                const fresh = await operation.step(() => fetchMyPracticeInvitations(transport));
                admit();
                const found = fresh.map(value => decodePracticeInvitation(value)).find(value => value.organizationId === invitation.organizationId && value.instance === invitation.instance);
                if (!found?.operationId || found.operationId !== invitation.operationId
                    || prior?.operationId && prior.operationId !== found.operationId
                    || phaseOf(found) < phaseOf(invitation)) throw new Error('The original operation could not be confirmed');
                checkKnownMembership(found);
                if (found.outcome === 'completed') {
                    merge([found]);
                    return;
                }
                if (prior && !prior.operationId && !writeInvitationMarker({ ...prior, operationId: found.operationId, state: 'known',
                    ...(found.membership ? { membership: found.membership } : {}) }, prior.attempt)) throw new Error('Original admission recovery changed');
                selected = found;
            }
            const knownMembership = selected.membership ?? invitation.membership ?? prior?.membership;
            held = { version: 1, accountId, installation, organizationId: invitation.organizationId, instance: invitation.instance,
                opening, attempt, ...(selected.operationId ? { operationId: selected.operationId } : {}), state: selected.operationId ? 'known' : 'unsent' };
            if (knownMembership) held.membership = knownMembership;
            admit();
            if (!writeInvitationMarker(held, prior?.attempt)) throw new Error('Invitation recovery could not be retained');
            retained = true;
            const ownedTransport: SaveTransport = { ...transport, admit: () => {
                admit();
                if (!ownMarker() || busyRef.current.get(key) !== attempt) throw new SaveRetiredError();
            }, onSend: () => {
                admit();
                if (!held || !ownMarker()) throw new SaveRetiredError();
                if (!writeInvitationMarker({ ...held, state: 'unconfirmed' }, attempt)) throw new Error('Invitation dispatch could not be retained');
            } };
            let nextDecision = decision;
            // Each request must advance through the finite phase list before another request is sent.
            for (;;) {
                const result = await operation.step(() => respondToPracticeInvitation(invitation.organizationId, nextDecision,
                    { instance: selected.instance, ...(selected.operationId ? { operationId: selected.operationId } : {}) }, ownedTransport), true);
                admit();
                if (!ownMarker()) throw new SaveRetiredError();
                const decoded = decodePracticeInvitation(result);
                checkKnownMembership(decoded);
                if (decoded.organizationId !== invitation.organizationId || decoded.instance !== invitation.instance
                    || nextDecision === 'continue' && decoded.operationId !== selected.operationId
                    || held.membership && !decoded.membership
                    || phaseOf(decoded) < phaseOf(selected)) throw new Error('Original invitation answer is unconfirmed');
                if (nextDecision === 'decline' ? decoded.status !== 'declined' : decoded.status !== 'accepted' || !decoded.operationId) {
                    throw new Error('Invitation decision is unconfirmed');
                }

                const done = isTerminal(decoded);
                held = { ...held, ...(decoded.operationId ? { operationId: decoded.operationId } : {}),
                    ...(decoded.membership ? { membership: decoded.membership } : {}), state: done ? 'settled' : 'known' };
                if (!writeInvitationMarker(held, attempt)) throw new Error('Original recovery marker changed');
                admit();
                if (done) {
                    terminalKeys.current.add(key);
                    if (decoded.outcome === 'completed') onAccepted?.();
                    setInvitations(current => current.filter(value => keyOf(value) !== key));
                    setSettled(current => ({ ...current, [key]: invitationReceipt(decoded, practiceId) }));
                    return;
                }

                merge([decoded]);
                if ((decoded.outcome !== 'continuation-required' && decoded.outcome !== 'membership-confirmed')
                    || decoded.reason || decoded.currentStanding === 'unavailable' || decoded.currentStanding === 'changed'
                    || phaseOf(decoded) <= phaseOf(selected)) {
                    setMessages(current => ({ ...current, [key]: 'Setup paused. Check the original invitation before continuing.' }));
                    return;
                }
                selected = decoded;
                nextDecision = 'continue';
            }
        } catch (error) {
            const currentMarker = marker(invitation);
            const failedBeforeRetention = !retained && (!currentMarker || currentMarker === 'unavailable' || currentMarker.attempt === priorMarker?.attempt);
            if (!isSaveRetired(error) && operation.belongs() && (failedBeforeRetention || ownMarker())) setMessages(current => ({ ...current,
                [key]: 'The result is not confirmed. Check the original invitation before doing anything further.' }));
        } finally {
            if (operation.belongs() && busyRef.current.get(key) === attempt) {
                busyRef.current.delete(key);
                setBusy(current => { if (current[key] !== attempt) return current; const next = { ...current }; Reflect.deleteProperty(next, key); return next; });
            }
            operations.current.delete(operation); operation.retire();
        }
    };
    const showInvitation = (invitation: PracticeInvitation) => {
        if (invitation.status !== 'accepted') return true;
        const held = marker(invitation);
        const membership = invitation.membership ?? (held && held !== 'unavailable' ? held.membership : undefined);
        return !predatesOwnership(confirmedOwner, invitation.organizationId, membership);
    };
    const visibleInvitations = invitations.filter(showInvitation);
    const visibleReceipts = Object.entries(settled).filter(([, receipt]) => showInvitation(receipt.invitation));
    const undiscovered = retainedInvitationMarkers(accountId, installation).filter(held =>
        !predatesOwnership(confirmedOwner, held.organizationId, held.membership)
        && !invitations.some(row => row.organizationId === held.organizationId && row.instance === held.instance));
    if (!visibleInvitations.length && !visibleReceipts.length && !undiscovered.length) {
        if (!practiceId) return null;
        if (!checked) return <p role="status">Checking your practice invitation…</p>;
        return <div className="space-y-2">
            {messages.discovery
                ? <p role="alert">{messages.discovery}</p>
                : <p>There is no pending invitation for this practice on your account.</p>}
            <button type="button" className="btn btn-blue-ghost" onClick={check}>Check invitations</button>
        </div>;
    }
    return <div role="status" className="mb-4 rounded border border-blue-300 bg-blue-50 p-4">
        {undiscovered.map(held => <div key={held.organizationId + ':' + held.instance} className="mb-3">
            <p>{held.membership ? 'Your original administrator membership is recorded. Current access has not been checked. Some setup may still need to finish.'
                : 'The original invitation is retained. Check its progress before continuing.'}</p>
            <button type="button" className="btn btn-blue-ghost" onClick={check}>Check</button>
        </div>)}
        {visibleInvitations.map(invitation => {
            const key = keyOf(invitation), held = marker(invitation), waiting = held && held !== 'unavailable' && held.state !== 'unsent' && (held.state !== 'settled' || invitation.status === 'pending');
            const uncertain = invitation.status !== 'pending' || waiting || invitation.outcome === 'held';
            const canContinue = invitation.operationId && invitation.outcome !== 'completed' && (!held || held !== 'unavailable' && held.state !== 'settled' && (!held.operationId || held.operationId === invitation.operationId));
            return <div key={key} className="mb-3 last:mb-0">
                <p className="flex items-center gap-2 font-semibold text-ink-strong"><Building2 className="h-4 w-4" />{invitation.organizationName} was set up with your email address</p>
                {busy[key] ? <p className="mt-1 text-sm text-muted-foreground">
                    {invitation.status === 'accepted' ? 'Setting up administrator access…' : 'Saving your invitation response…'}
                </p> : invitation.status === 'pending' && !uncertain ? <p className="mt-1 text-sm text-muted-foreground">Someone created this practice with your email address and named you its administrator, responsible for its staff, settings, and billing. Accept to take this on. Decline and nothing changes; your account stays exactly as it is.</p>
                    : <p className="mt-1 text-sm text-muted-foreground">{invitation.membership ? 'Your original administrator membership is recorded. Current access has not been checked. Some setup may still need to finish.' : 'The original invitation is retained. Check its progress before continuing.'}</p>}
                <div className="mt-3 flex justify-end gap-2">
                    {!uncertain && <><button type="button" className="btn btn-blue-ghost" disabled={Boolean(busy[key]) || !invitation.instance} onClick={() => void answer(invitation, 'decline')}>Turn it down</button>
                        <button type="button" className={`btn btn-green ${busy[key] ? 'btn-busy' : ''}`} disabled={Boolean(busy[key]) || !invitation.instance} onClick={() => void answer(invitation, 'accept')}>Accept</button></>}
                    <button type="button" className="btn btn-blue-ghost" disabled={Boolean(busy[key])} onClick={check}>Check</button>
                    {canContinue && !busy[key] && <button type="button" className="btn btn-green" onClick={() => void answer(invitation, 'continue')}>Continue</button>}
                </div>
                {invitation.reason === 'legacy-assistance' && <p className="mt-2 text-sm">This earlier acceptance needs assistance to confirm its original work.</p>}
                {messages[key] && <p role="alert" className="mt-2 text-sm font-medium text-destructive">{messages[key]}</p>}
            </div>;
        })}
        {messages.discovery && <p role="alert" className="mt-2 text-sm">{messages.discovery}</p>}
        {visibleReceipts.map(([key, { message }]) => <p key={key} className="mt-2 text-sm text-ink-strong">{message}</p>)}
    </div>;
};
const PracticeInvitationNotice: React.FC = () => {
    const { currentUser, currentOrganization, wpOrganization, actingAsSessionRef } = useAuthServiceContext();
    const { fetchMyPracticeInvitations, respondToPracticeInvitation } = usePracticeInvitationService();
    const { fetchOwner } = useOrganizationOwnerService();
    const [ownerRead, setOwnerRead] = useState<{ scope: string; owner: ConfirmedOwner }>();
    const [ownerChecks, setOwnerChecks] = useState(0);
    const service = useRef({ fetchMyPracticeInvitations, respondToPracticeInvitation, generation: 0 });
    if (service.current.fetchMyPracticeInvitations !== fetchMyPracticeInvitations || service.current.respondToPracticeInvitation !== respondToPracticeInvitation) {
        service.current = { fetchMyPracticeInvitations, respondToPracticeInvitation, generation: service.current.generation + 1 };
    }
    const accountId = currentUser?.cognito?.sub;
    const practitionerId = currentUser?.fhir?.resourceType === 'Practitioner' ? currentUser.fhir.id : undefined;
    const session = authSessionId();
    const epoch = actingAsSessionRef.current;
    const practice = wpOrganization.current?.id;
    const practiceVersion = wpOrganization.current?.meta?.versionId;
    const organization = currentOrganization?.id;
    const storageScope = () => JSON.stringify([window.location.origin, environment.credentialStack, environment.sessionPortal,
        environment.orgAuthorizationApi, session, practice, organization]);
    const installation = storageScope();
    const scope = [accountId, practitionerId, session, epoch, practice, organization, installation, service.current.generation].join('|');
    const rendered = useRef(scope); rendered.current = scope;
    const belongs = useCallback(() => rendered.current === scope && authSessionId() === session && actingAsSessionRef.current === epoch
        && wpOrganization.current?.id === practice && storageScope() === installation, [scope, session, epoch, practice, installation, actingAsSessionRef, wpOrganization]);
    useEffect(() => {
        if (!accountId || !session || !practice || !practitionerId || organization !== practice) return;
        let current: SaveOperation | undefined;
        const refresh = () => {
            current?.retire();
            const operation = startSaveOperation(belongs);
            current = operation;
            const transport = { ...operation.transport, organizationId: practice };
            void operation.step(() => fetchOwner(practice, transport))
                .then(owner => {
                    if (!operation.belongs()) return;
                    const acceptedAt = Date.parse(owner?.acceptedAt ?? '');
                    const confirmed = owner?.status === 'accepted' && owner.needsOwner === false
                        && (!owner.transition || owner.transition.state === 'settled') && owner.ownerStanding === 'effective'
                        && referencesPractitioner(owner.ownerPractitionerId, practitionerId) && Number.isFinite(acceptedAt);
                    setOwnerRead(confirmed ? { scope, owner: { organizationId: practice, practitionerId, acceptedAt } } : undefined);
                })
                .catch(() => { if (operation.belongs()) setOwnerRead(undefined); })
                .finally(() => operation.retire());
        };
        const ownerChanged = (event: Event) => { if ((event as CustomEvent<unknown>).detail === practice) refresh(); };
        window.addEventListener(PRACTICE_OWNER_UPDATED_EVENT, ownerChanged);
        refresh();
        return () => {
            window.removeEventListener(PRACTICE_OWNER_UPDATED_EVENT, ownerChanged);
            current?.retire();
        };
    }, [accountId, session, practice, practitionerId, organization, practiceVersion, scope, belongs, fetchOwner, ownerChecks]);
    return accountId && session ? <InvitationOpening key={scope} accountId={accountId} installation={installation} belongs={belongs}
        confirmedOwner={ownerRead?.scope === scope ? ownerRead.owner : undefined}
        onCheck={() => setOwnerChecks(checks => checks + 1)}
        fetchMyPracticeInvitations={fetchMyPracticeInvitations} respondToPracticeInvitation={respondToPracticeInvitation} /> : null;
};
export default PracticeInvitationNotice;
