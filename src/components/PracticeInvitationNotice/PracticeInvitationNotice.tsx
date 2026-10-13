import React, { useCallback, useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import {
    usePracticeInvitationService,
    type PracticeInvitation,
} from '../../services/PracticeInvitationService.tsx';
import { relayServerFailure } from '../../utils/fetchFailureMessage';

// - a practice is asking to add your account, and only you can say yes.
//
// Spencer, 2026-08-21: *"nobody should be able to attach your account to their organization by typing
// your address."* Signup no longer binds an account that already exists; it leaves an invitation. This is
// where the account holder finds it.
//
// IT IS A NOTICE, NOT A DESTINATION, and that is the whole reason it works. The person did not ask for
// this and has no reason to go looking for it - they were named by somebody else, possibly a stranger. A
// screen you have to navigate to would be found only by people who already knew.
//
// WHERE THEY WILL SEE IT, stated plainly because it is a real constraint rather than a choice: they see
// it on a portal where they ALREADY hold a role. A practitioner signing in against the NEW practice's site
// resolves to no roles there - that is what being uninvited means - so the invitation cannot be answered
// from the practice that sent it. The common case is somebody already staff at another practice, and they
// answer it there.
//
// ZERO WordPress: Tailwind + lucide only.

const PracticeInvitationNotice: React.FC = () => {
    const { fetchMyPracticeInvitations, respondToPracticeInvitation } = usePracticeInvitationService();

    const [invitations, setInvitations] = useState<PracticeInvitation[]>([]);
    const [busyFor, setBusyFor] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [outcome, setOutcome] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            setInvitations(await fetchMyPracticeInvitations());
        } catch {
            // SILENT ON A FAILED READ, deliberately, and for the mirror of the reason the owner notice
            // is: this one would show an ALARMING claim - "a practice you have never heard of wants your
            // account" - and it must not appear on the strength of a request that did not complete.
            // It also must not appear as an error: almost every reader has no invitations, so a failure
            // banner here would be noise on a surface where the correct output is nothing at all.
            setInvitations([]);
        }
    }, [fetchMyPracticeInvitations]);

    useEffect(() => { void load(); }, [load]);

    const answer = useCallback(async (invitation: PracticeInvitation, decision: 'accept' | 'decline') => {
        setBusyFor(invitation.organizationId);
        setError(null);
        try {
            await respondToPracticeInvitation(invitation.organizationId, decision);

            // REMOVED FROM THE LIST LOCALLY rather than re-fetched. The row is settled server-side, so
            // a re-read would return the same shorter list one round trip later - and in between, the
            // card the person just answered would still be on screen with live buttons.
            setInvitations((current) =>
                current.filter((item) => item.organizationId !== invitation.organizationId));

            setOutcome(decision === 'accept'
                // SIGN OUT AND BACK IN, and saying so is not a papering-over. Which practices a person
                // may act in is minted into their token at sign-in, so a practice accepted mid-session is
                // genuinely not reachable until the next one. Leaving that unsaid produces the support
                // call where somebody accepted and "nothing happened".
                ? `You are now an administrator of ${invitation.organizationName}. Sign out and back in to switch to it.`
                : `${invitation.organizationName} was turned down. Nothing was added to your account.`);
        } catch (responseError) {
            setError(relayServerFailure(responseError, 'That could not be completed.'));
        } finally {
            setBusyFor(null);
        }
    }, [respondToPracticeInvitation]);

    // NOTHING AT ALL is the right output for almost everybody. No empty state, no "you have no
    // invitations" - a reader who was never invited should not learn that invitations exist.
    if (invitations.length === 0 && !outcome) return null;

    return (
        <div role="status" className="mb-4 rounded border border-blue-300 bg-blue-50 p-4">
            {invitations.map((invitation) => (
                <div key={invitation.organizationId} className="mb-3 last:mb-0">
                    <p className="flex items-center gap-2 font-semibold text-ink-strong">
                        <Building2 className="h-4 w-4" />
                        {invitation.organizationName} was set up with your email address
                    </p>

                    {/* 🔻 2026-09-08 - REWRITTEN, and the order is the point. It opened on
                        "Nothing has been added to your account", which denies a suspicion the reader
                        has not formed yet; a sentence cannot reassure before it has said what the
                        thing IS. Now: what happened, what accepting makes true, what declining costs.
                         The middle sentence still spells out that administrator is not a small thing
                        to agree to by reflex - that was right, and it is kept. */}
                    <p className="mt-1 text-sm text-muted-foreground">
                        Someone created this practice with your email address and named you its administrator, responsible for its staff, settings, and billing. Accept to take this on. Decline and nothing changes; your account stays as it is.
                    </p>

                    <div className="mt-3 flex justify-end gap-2">
                        {/* A VARIANT, NOT A MISSING CONTROL. This was `btn` alone, and the base rule
                            carries a transparent border and no background - so a real button rendered as
                            text with padding, beside a filled Accept. The banner's own sentence sends an
                            unexpecting reader to this one, which made the quieter control the recommended
                            act and the consequential one the only thing that looked pressable.

                            Blue-ghost rather than red or green: refusing is the safe exit, not a
                            destruction, and green would echo the Accept it has to be told apart from.
                            Grey was retired on 2026-09-07, and the neutral and exit acts across the
                            approved decks are blue-ghost - the same reading applied to the collaboration
                            team's Leave control. */}
                        <button
                            type="button"
                            className="btn btn-blue-ghost"
                            disabled={busyFor === invitation.organizationId}
                            onClick={() => void answer(invitation, 'decline')}
                        >
                            Turn it down
                        </button>
                        <button
                            type="button"
                            className={`btn btn-green ${busyFor === invitation.organizationId ? 'btn-busy' : ''}`}
                            disabled={busyFor === invitation.organizationId}
                            onClick={() => void answer(invitation, 'accept')}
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

export default PracticeInvitationNotice;
