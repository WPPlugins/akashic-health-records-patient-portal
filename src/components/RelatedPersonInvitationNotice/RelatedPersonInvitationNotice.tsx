import React, { useCallback, useContext, useEffect, useState } from 'react';
import { HandHeart } from 'lucide-react';
import {
    useRelatedPersonServiceContext,
    type PendingInvitation,
} from '../../services/RelatedPersonService.tsx';
import { useActAs } from '../../hooks/useActAs';
import { readMyProxies } from '../../hooks/useMyProxies';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import { useHttpService } from '../../services/HttpService.tsx';
import { useLifetime } from '../../hooks/useLifetime';
import { announceAcceptedLink, cancelAcceptedLink } from '../../hooks/acceptedLinkRefresh';
import { useFirstSignInGateStatus } from '../FirstSignInGate/firstSignInGateStatus.tsx';
import { formatFhirHumanName } from '../../utils/fhirHumanName.tsx';
import { relayServerFailure } from '../../utils/fetchFailureMessage';
import { invitationSentence } from './invitationSentence';
import { DemoVisitRoleContext } from '../../pages/Demo/DemoRoleSwitch';

// Somebody has asked for access to your record, and it is sitting still.
//
// Spencer, 2026-09-01: *"When someone invites you to be a related person it should display everywhere
// on all screens at the top... That can't be buried within an inner page since it needs acted on now."*
//
// THIS REPLACES THE FAMILY-PAGE LIST rather than joining it. That list renders on a page somebody has
// to go looking for - and a person who has just been invited has no reason to go there, because they
// were not expecting anything. The only people who ever saw it were the ones who already knew.
// And the person on the other side is waiting, unable to tell a refusal from never having been seen.
//
// DO NOT MOUNT BOTH. The same invitation answered in one place and still live in the other is how a
// patient answers twice and how the second answer contradicts the first.
//
// ZERO WordPress: Tailwind + lucide only.
const RelatedPersonInvitationNotice: React.FC = () => {
    const { fetchMyPendingInvitations, acceptCaregiverInvite, declineCaregiverInvite } =
        useRelatedPersonServiceContext();
    const { actingAs } = useActAs();
    const { currentUser } = useAuthServiceContext();
    const { get } = useHttpService();
    const accountId = currentUser?.fhir?.id;
    const lifetime = useLifetime();

    // Leaving the signed-in shell ends any wait for an accepted link.
    useEffect(() => () => cancelAcceptedLink(), []);

    /**
     * THE MANDATORY AKASHIC GATE GOES FIRST, and this was found by walking rather than reasoned about.
     *
     * OBSERVED 2026-09-02: a brand-new account signed in, Akashic's own Privacy Notice opened as a
     * blocking modal, and this banner was rendering behind it - having already fetched. The agreements
     * notice beside it correctly returned before its fetch and stayed silent.
     * Same principle, already settled: nothing data-backed renders behind a blocking agreement gate,
     * and an org-scoped authenticated request must not fire behind a gate the person has not answered.
     * `unknown` - the gate has not finished asking - is treated like unanswered.
     */
    const mandatoryGateIsClear = useFirstSignInGateStatus() === 'clear';

    const [invitations, setInvitations] = useState<PendingInvitation[]>([]);
    const [busyFor, setBusyFor] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [outcome, setOutcome] = useState<string | null>(null);
    const [loadFailed, setLoadFailed] = useState(false);
    const [reloadToken, setReloadToken] = useState(0);
    // A demo visit offers no invitations: the server refuses the list, so it is not asked.
    const inDemoVisit = useContext(DemoVisitRoleContext) !== undefined;

    useEffect(() => {
        // SUPPRESSED WHILE ACTING AS SOMEBODY ELSE, and the drawing settles this rather than leaving
        // it to taste: an invitation *"is addressed to your own account - so it cannot be answered at all
        // while you are acting as somebody else."* Returning BEFORE the fetch, not hiding the result,
        // because the list is scoped to whoever the request is made as.
        if (actingAs || !mandatoryGateIsClear || inDemoVisit) return;

        let cancelled = false;
        (async () => {
            try {
                const result = await fetchMyPendingInvitations();
                if (cancelled) return;
                setInvitations(result);
                setLoadFailed(false);
            } catch (err) {
                console.error('Failed to load pending invitations:', err);
                if (!cancelled) setLoadFailed(true);
            }
        })();

        return () => { cancelled = true; };
    }, [fetchMyPendingInvitations, actingAs, mandatoryGateIsClear, inDemoVisit, reloadToken]);

    const answer = useCallback(async (invitation: PendingInvitation, decision: 'accept' | 'decline') => {
        // The account, practice and screen that answered. An answer the server admitted stands; what follows it
        // (the wait, the sentence, the busy state) is this banner's only while it is still that one.
        const alive = lifetime();
        const owner = accountId;
        setBusyFor(invitation.id);
        setError(null);
        const inviter = formatFhirHumanName(invitation.invitedBy?.name, { emptyText: 'That person' });
        try {
            if (decision === 'accept') {
                const accepted = await acceptCaregiverInvite(invitation.id);
                if (!alive()) return;
                // The server's own answer names the link; every proxy list waits for that one to show.
                // The wait is for the account that accepted, with its own reader for a screen that mounts no list.
                if (accepted?.id && owner) {
                    void announceAcceptedLink(
                        { relatedPersonId: accepted.id, subjectName: inviter },
                        { accountId: owner, read: (signal) => readMyProxies(get, signal, owner) },
                    );
                }
            } else {
                // A REAL DECLINE, against a real route. The Family page's "Not now" only hid the row, so
                // it returned on reload and the inviter still could not tell a refusal from silence.
                await declineCaregiverInvite(invitation.id);
                if (!alive()) return;
            }

            // REMOVED LOCALLY rather than re-fetched, so it disappears on every screen the moment it is
            // answered - a re-read would return the same shorter list one round trip later, and in
            // between, the row just answered would still be on screen with live buttons.
            setInvitations((current) => current.filter((item) => item.id !== invitation.id));

            setOutcome(decision === 'accept'
                ? `You now have access to ${inviter}'s record.`
                // Says the answer is FINAL rather than implying it can be undone here. A decline is an
                // answer; the way back is a new invitation from them, not a control on this banner.
                : `${inviter} has been told you declined. Nothing was added to your account.`);
        } catch (err) {
            if (alive()) setError(relayServerFailure(err, 'That could not be completed.'));
        } finally {
            if (alive()) setBusyFor(null);
        }
    }, [acceptCaregiverInvite, declineCaregiverInvite, accountId, get, lifetime]);

    if (actingAs || !mandatoryGateIsClear) return null;

    /**
     * AN EMPTY LIST AND A FAILED LOAD ARE DIFFERENT FACTS, and carrying this across from the
     * Family-page surface is deliberate rather than incidental - it was found live on 2026-08-23, where
     * the request answered 403 on the first load after a sign-in and the section rendered exactly as it
     * does for somebody nobody has invited.
     *
     * It matters more here than in most places because of WHAT is hidden: somebody asking for access
     * to your record. A person who was invited and never shown it simply does not respond, and nothing
     * anywhere reports that they were never told.
     */
    if (invitations.length === 0 && !outcome) {
        if (!loadFailed) return null;

        return (
            <div role="status" className="mb-4 rounded border border-amber-300 bg-amber-50 p-4">
                {/* Says what we could not DO, never what exists. We do not know whether anybody has
                    invited them, so any wording implying either answer would be inventing one. */}
                <p className="text-sm text-ink-strong">
                    We couldn&rsquo;t check whether anyone has invited you to help with their care.
                </p>
                <div className="mt-3 flex justify-end">
                    <button type="button" className="btn" onClick={() => setReloadToken((n) => n + 1)}>
                        Try again
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div role="status" className="mb-4 rounded border border-amber-300 bg-amber-50 p-4">
            {invitations.map((invitation) => (
                <div key={invitation.id} className="mb-3 last:mb-0" data-testid={`invitation-${invitation.id}`}>
                    <p className="flex items-center gap-2 font-semibold text-ink-strong">
                        <HandHeart className="size-4 shrink-0" aria-hidden="true" />
                        {/* The sentence lives in ONE place and names what the person may DO, never what
                            they ARE - see invitationSentence.ts for why no noun is used at all. */}
                        {invitationSentence(
                            formatFhirHumanName(invitation.invitedBy?.name, { emptyText: 'Someone' }),
                            invitation.grantScope,
                            invitation.origin,
                        )}
                    </p>

                    <p className="mt-1 text-sm text-ink-muted">
                        Nothing has been shared yet. If you were not expecting this, decline it &mdash; your
                        account stays exactly as it is.
                    </p>

                    {/* Destructive left, affirmative right, matching the settled pattern on the family
                        screens. Decline is a real answer here, so it is a button rather than a dismissal. */}
                    <div className="mt-3 flex justify-end gap-2">
                        <button
                            type="button"
                            className="btn btn-red-sm"
                            disabled={busyFor === invitation.id}
                            onClick={() => void answer(invitation, 'decline')}
                            data-testid={`decline-${invitation.id}`}
                        >
                            Decline
                        </button>
                        <button
                            type="button"
                            className={`btn btn-green-sm ${busyFor === invitation.id ? 'btn-busy' : ''}`}
                            disabled={busyFor === invitation.id}
                            onClick={() => void answer(invitation, 'accept')}
                            data-testid={`accept-${invitation.id}`}
                        >
                            Accept
                        </button>
                    </div>
                </div>
            ))}

            {error && <p role="alert" className="mt-2 text-sm font-medium text-destructive">{error}</p>}
            {outcome && <p className="mt-2 text-sm text-ink-strong">{outcome}</p>}
        </div>
    );
};

export default RelatedPersonInvitationNotice;
