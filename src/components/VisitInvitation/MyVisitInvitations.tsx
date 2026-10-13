import { useCallback, useEffect, useState } from 'react';
import { acceptIsUnfinished, visitTitle } from '../../utils/visitInvitationWords';
import { CalendarClock, Loader2 } from 'lucide-react';

import { useAppointmentServiceContext } from '../../services/AppointmentService.tsx';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import { useCapabilityServiceContext } from '../../services/CapabilityService.tsx';
import { HttpError } from '../../services/HttpService.tsx';
import { DismissibleAlert } from '../ui/dismissible-alert.tsx';
import { VisitInvitationPanel } from './VisitInvitationPanel.tsx';
import type { MyVisitInvitation } from '../../types/visitInvitation.ts';
import { relayServerFailure } from '../../utils/fetchFailureMessage';

// - "visits you've been asked to join".
//
// THIS IS THE ENTRY POINT THAT MAKES ACCEPTANCE REACHABLE AT ALL. A released invitee is written onto
// the appointment as a bare `Practitioner/{id}` participant, and their `PractitionerRole` - the key the
// ORG-scoped appointment query joins on - is only added when they ACCEPT. So a CROSS-ORG invitee appears
// on no calendar of theirs and in no queue: without this list they could not see the invitation they were
// expected to answer, and could not answer it to become visible. That is the population collaboration
// teams exist for, so the list is the feature, not a convenience.
//
// It renders nothing at all when there is nothing to answer - a permanently-empty section on every
// clinician's overview would be noise for the majority who are never invited to anything.

/**
 * Who can hold a visit invitation at all - THE FALLBACK RULE, no longer the primary one.
 *
 * A PATIENT never can - `visitInvitationEligibility.ts` removes the patient ref from the proposable set
 * by construction, since they are the subject of the visit rather than a guest at it. So on the patient
 * portal this must not fire a request that is guaranteed to 403; the route's `allowedRoles` excludes
 * PATIENTS precisely because granting them would be a dead role.
 *
 * Practitioners and related persons are the two invitee classes (`RosterClass` minus `patient`).
 *
 * WHY THIS IS NOT ENOUGH, and why walk named this component as the clearest instance of
 * finding B30: `resourceType` is IDENTITY, not CAPABILITY. Every staff human is a `Practitioner`
 * resource - HR, Marketing, Billing, an Admin - so all of them pass this set and fire
 * `GET /R4/my-visit-invitations`, while the route grants only ADMINS, PRACTITIONERS, RECEPTIONISTS and
 * RELATED_PERSONS. The denials the walk counted are this gate being asked a question it cannot answer.
 */
const CAN_HOLD_INVITATIONS = new Set(['Practitioner', 'RelatedPerson']);

export const MyVisitInvitations = ({ className }: { className?: string }) => {
    const { fetchMyVisitInvitations } = useAppointmentServiceContext();
    const { currentUser } = useAuthServiceContext();
    const { mayCall } = useCapabilityServiceContext();

    const [invitations, setInvitations] = useState<MyVisitInvitation[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [openId, setOpenId] = useState<string | null>(null);

    const viewerType = currentUser?.fhir?.resourceType;

    // - ask the session what it may call, and fall back to the identity rule only when there is
    // no answer to be had.
    //
    // THE `??` IS LOAD-BEARING AND IT IS NOT THE `??`-FALLBACK DEFECT FAMILY. `mayCall` returns
    // `undefined` for NOT KNOWN - never for "no" - and the fallback is the rule this component used
    // before the signal existed, not an invented value. That is what makes the two halves of this fix
    // safe to deploy in either order: until the server route is live, `mayCall` is `undefined`
    // everywhere and this component behaves exactly as it did yesterday. A version that treated
    // "unknown" as "denied" would hide every genuine invitation for the whole window between the two
    // merges - and an unanswered invitation going unnoticed is the one failure this list exists to
    // prevent.
    const eligible = mayCall('GET', '/my-visit-invitations')
        ?? Boolean(viewerType && CAN_HOLD_INVITATIONS.has(viewerType));

    const load = useCallback(async () => {
        // Don't ask a question whose answer is structurally "no". This is also what lets the component be
        // mounted on a SHARED surface (the patient portal serves both the patient and their related
        // person) without a guard at every call site that could be got wrong independently.
        if (!eligible) {
            setLoading(false);
            return;
        }
        try {
            setError(null);
            setInvitations(await fetchMyVisitInvitations());
        } catch (loadError) {
            // A 401/403 here means "this caller cannot hold invitations", which is not an error worth
            // showing a human - it is the same non-answer as an empty list. Anything else IS surfaced,
            // because a silent failure would look identical to having no invitations, and the whole
            // point of this list is that an unanswered invitation must not go unnoticed.
            // `HttpError` (HttpService.tsx) carries the status precisely so callers can tell a genuine
            // "cannot" from a transient failure. Read that one field - no speculative `response.status`
            // fallback, because an untested alternative path is not defence, it is a second thing to be
            // wrong.
            const status = loadError instanceof HttpError ? loadError.status : undefined;
            if (status === 401 || status === 403) {
                setLoading(false);
                return;
            }
            setError(relayServerFailure(loadError, 'Could not load your visit invitations.'));
        } finally {
            setLoading(false);
        }
    }, [eligible, fetchMyVisitInvitations]);

    useEffect(() => {
        void load();
    }, [load]);

    if (!eligible) return null;

    // What still needs the person: unanswered, a time that moved since they answered, or an accept whose hold is not
    // confirmed (no reservation reported counts). A finished answer belongs on the calendar it created, not on a to-do list.
    const pending = invitations.filter((invitation) =>
        !invitation.response || invitation.timeChangedSinceAnswer || acceptIsUnfinished(invitation));

    if (loading) {
        return (
            <div className={`flex items-center gap-2 text-sm text-muted-foreground ${className ?? ''}`}>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Checking for visit invitations…
            </div>
        );
    }

    if (error) {
        return (
            <DismissibleAlert status="error" onDismiss={() => setError(null)} className={className}>
                {error}
            </DismissibleAlert>
        );
    }

    if (pending.length === 0) return null;

    return (
        <section className={`space-y-3 ${className ?? ''}`} aria-labelledby="my-visit-invitations-heading">
            <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="my-visit-invitations-heading" className="text-sm font-semibold">
                    Visits you have been asked to join ({pending.length})
                </h3>
            </div>

            <ul className="space-y-2">
                {pending.map((invitation) => (
                    <li key={invitation.appointmentId} className="rounded-md border border-border p-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <span className="grid min-w-0 gap-0.5">
                                <span className="text-sm font-medium break-words">{visitTitle(invitation)}</span>
                                <span className="text-sm text-muted-foreground">
                                    {invitation.start
                                        ? new Date(invitation.start).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
                                        : 'Time to be confirmed'}
                                </span>
                                {invitation.timeChangedSinceAnswer && (
                                    <span className="text-xs text-warning">The time changed. Please answer again.</span>
                                )}
                                {invitation.response === 'accepted' && !invitation.timeChangedSinceAnswer && (
                                    <span className="text-xs text-warning">
                                        {invitation.reservation ? 'Accepted, but your time is not held yet.' : 'Accepted, but your time is not confirmed as held.'}
                                    </span>
                                )}
                            </span>
                            <button
                                type="button"
                                className="btn btn-blue"
                                onClick={() =>
                                    setOpenId((current) =>
                                        current === invitation.appointmentId ? null : invitation.appointmentId,
                                    )
                                }
                            >
                                {openId === invitation.appointmentId ? 'Close' : 'Respond'}
                            </button>
                        </div>

                        {/* Reuses the panel rather than restating accept/decline: one implementation of
                            "answer an invitation" means the two can never drift apart. */}
                        {openId === invitation.appointmentId && (
                            <div className="mt-3 border-t border-border pt-3">
                                {/* Card 165 — this list holds its own copy of the same facts (the header
                                    count above), and the panel is where they get mutated. Without this the
                                    count kept naming an invitation the user had just removed, until a real
                                    page reload. `load` re-reads the list's own source; the panel re-reads
                                    the appointment's. */}
                                <VisitInvitationPanel
                                    appointmentId={invitation.appointmentId}
                                    onChanged={() => void load()}
                                />
                            </div>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    );
};

export default MyVisitInvitations;
