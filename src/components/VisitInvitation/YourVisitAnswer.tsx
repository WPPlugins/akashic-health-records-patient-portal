import { useState } from 'react';
import type { VisitInvitationView } from '../../types/visitInvitation';
import { DECLINE_REASON_MAX, acceptIsUnfinished, visitTitle } from '../../utils/visitInvitationWords';

const whenText = (start?: string, end?: string): string | undefined => {
    if (!start) return undefined;
    const from = new Date(start).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return end ? `${from} to ${new Date(end).toLocaleTimeString(undefined, { timeStyle: 'short' })}` : from;
};

/**
 * The invitee's own answer to a team video visit: which team and patient, when, whether the time moved, whether their
 * time is held, and Accept / Decline with an optional reason. Used by the invitee's view and by a staff member who is
 * themselves invited, so both say the same thing.
 */
export const YourVisitAnswer = ({
    view,
    busy,
    onRespond,
}: {
    view: Pick<VisitInvitationView, 'start' | 'end' | 'team' | 'teamUnresolved' | 'patient' | 'timeChangedSinceAnswer' | 'reservation' | 'declineReason' | 'yourInvitation'>;
    busy: boolean;
    onRespond: (response: 'accepted' | 'declined', declineReason?: string) => void;
}) => {
    const [declining, setDeclining] = useState(false);
    const [reason, setReason] = useState('');
    const answered = view.yourInvitation?.response;
    // A moved time needs a fresh answer, whatever was answered before.
    const needsAnswer = !answered || view.timeChangedSinceAnswer;
    // An accept whose hold is not confirmed (including no reservation reported) keeps its buttons, so it can be finished.
    const unfinished = acceptIsUnfinished({ response: answered, reservation: view.reservation });
    const when = whenText(view.start, view.end);

    return (
        <div className="space-y-2" data-testid="your-visit-answer">
            <p className="text-sm font-semibold">{visitTitle(view)}</p>
            {when && <p className="text-sm text-muted-foreground">{when}</p>}
            {view.teamUnresolved && (
                <p className="text-xs text-muted-foreground">This invitation was sent before visits named their team.</p>
            )}
            {view.timeChangedSinceAnswer && (
                <div className="text-sm text-warning" role="status">The time of this visit has changed since you answered. Please answer again.</div>
            )}

            {!needsAnswer && answered === 'accepted' && (
                <p className="text-sm text-muted-foreground">
                    {view.reservation?.state === 'reserved'
                        ? 'You accepted. The time is held on your calendar.'
                        : view.reservation?.state === 'not-applicable'
                          ? 'You accepted.'
                          : view.reservation
                            ? 'You accepted, but your time is not held yet. Accept again to finish.'
                            : 'You accepted, but your time is not confirmed as held. Accept again to finish.'}
                </p>
            )}
            {!needsAnswer && answered === 'declined' && (
                <p className="text-sm text-muted-foreground">
                    You declined this invitation.{view.declineReason ? ` Your reason: “${view.declineReason}”` : ''}
                </p>
            )}

            {(needsAnswer || unfinished) && !declining && (
                <>
                    <p className="text-xs text-muted-foreground">Accepting adds this visit to your calendar and holds the time.</p>
                    <span className="flex flex-wrap gap-2">
                        <button type="button" className="btn btn-green" disabled={busy} onClick={() => onRespond('accepted')}>
                            Accept
                        </button>
                        <button type="button" className="btn btn-red" disabled={busy} onClick={() => setDeclining(true)}>
                            Decline
                        </button>
                    </span>
                </>
            )}

            {declining && (
                <div className="space-y-2">
                    <label htmlFor="visit-decline-reason" className="text-sm">
                        Reason (optional). Only the organizer and you will see it.
                    </label>
                    <textarea
                        id="visit-decline-reason"
                        className="w-full rounded-md border border-border p-2 text-sm"
                        maxLength={DECLINE_REASON_MAX}
                        rows={2}
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">{reason.length}/{DECLINE_REASON_MAX}</p>
                    <span className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            className="btn btn-red"
                            disabled={busy}
                            onClick={() => {
                                onRespond('declined', reason);
                                setDeclining(false);
                            }}
                        >
                            Decline the visit
                        </button>
                        <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => setDeclining(false)}>
                            Back
                        </button>
                    </span>
                </div>
            )}
        </div>
    );
};

export default YourVisitAnswer;
