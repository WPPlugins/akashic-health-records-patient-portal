import { useCallback, useEffect, useMemo, useState } from 'react';
import { YourVisitAnswer } from './YourVisitAnswer';
import { acceptIsUnfinished, acceptedSentence, cleanDeclineReason, noOneToInviteSentence, readAnswerRefusal, refusalSentence, type VisitSheetAudience } from '../../utils/visitInvitationWords';
import { Loader2, ShieldCheck, UserPlus, Users } from 'lucide-react';

import { useAppointmentServiceContext } from '../../services/AppointmentService.tsx';
import { Badge } from '../ui/badge.tsx';
import { Checkbox } from '../ui/checkbox.tsx';
import { DismissibleAlert } from '../ui/dismissible-alert.tsx';
import { Label } from '../ui/label.tsx';
import { Separator } from '../ui/separator.tsx';
import type {
    VisitInviteeNotice,
    VisitInviteeView,
    VisitInvitationView,
} from '../../types/visitInvitation.ts';
import { useFhirReferenceNames } from '../../hooks/useFhirReferenceNames.ts';
// The rule and the labels come from the module that already owns them for the video roster -
// "NEVER RENDER THE RAW REFERENCE" is written there in capitals. Imported, never re-derived.
import {
    PARTICIPANT_NEUTRAL_LABEL,
    parseParticipantReference,
    type ResolvableParticipantType,
} from '../video/participantIdentity.ts';
import { relayServerFailure } from '../../utils/fetchFailureMessage';

// - the two-party negotiation over who may JOIN a telehealth visit.
//
// PARTICIPATION IS NOT PRESENCE. Nothing here governs who may sit in the room with the patient or the
// practitioner - that is their business and always was. This panel is about someone joining as a
// separately authenticated, individually audited participant, which is why it needs both sides to agree.
//
// THE THREE LAYERS, rendered in the order the server enforces them:
// 1. the practice's switch - staff may force a strict 1:1 session, and nothing below renders while off
// 2. TWO-PARTY CONSENT - one side proposes, the OTHER must approve before anything is sent
// 3. each invitee answers for themselves (a separate surface - see the note at the foot of this file)
//
// EVERY DECISION IS THE SERVER'S. This component never computes eligibility, never decides which party
// the caller is, and never marks anything released - it renders what the server returned and posts intent
// back. That is deliberate: a client-side gate is not a gate (),
// and this one guards who can see a patient's visit.

interface VisitInvitationPanelProps {
    appointmentId: string;
    /** Optional display resolver - the server returns refs + class only, never names. */
    resolveDisplayName?: (ref: string) => string | undefined;
    className?: string;
    /**
 * - fired after a mutation that SUCCEEDED, so a parent holding its own copy of the same
 * facts can re-derive. `MyVisitInvitations` mounts this panel inside each of its rows and counts
 * invitations in its header; without this, removing the last invitee left that header counting an
 * invitation that no longer existed until a real page reload.
 * Deliberately not fired on failure - see the call site.
 */
    onChanged?: () => void;
    /** Who is reading, for the words only; the practice's wording when not given. */
    audience?: VisitSheetAudience;
}

const classLabel = (memberClass?: string) =>
    memberClass === 'related-person' ? 'Family / caregiver'
        : memberClass === 'practitioner' ? 'Clinician'
        : undefined;

/**
 * What a row says while we are still asking who someone is.
 *
 * A SEPARATE STATE FROM "we asked and got nothing", deliberately. Collapsing the two either
 * announces an unknown before anyone has looked, or leaves a resolved-as-nameless row sitting on a
 * placeholder forever.
 */
const RESOLVING_LABEL = 'Loading…';

/**
 * The name to show for a care-team reference - and it is NEVER the reference.
 *
 * THIS PANEL RENDERED RAW UUIDs. `displayFor` fell back to `ref.split('/')[1]`, and no call site
 * ever passed the optional `resolveDisplayName` - all three of them - so the front desk was asked to
 * invite a colleague by picking from **four 36-character ids**, each labelled only "Clinician". A
 * screen-reader user heard the id read out digit by digit, and the toast said *"336664c5-9b28-... has
 * been invited."*
 *
 * The fallback chain ends in a stated, PHI-free label - the rule and the labels both come from
 * `participantIdentity.ts`, which already says NEVER RENDER THE RAW REFERENCE in capitals and is
 * imported here rather than re-derived.
 */
const neutralLabelFor = (ref: string): string => {
    const parsed = parseParticipantReference(ref);
    if (parsed && parsed.type in PARTICIPANT_NEUTRAL_LABEL) {
        return PARTICIPANT_NEUTRAL_LABEL[parsed.type as ResolvableParticipantType];
    }
    return 'Someone from the collaboration team';
};

/**
 * The invitation email is content-free by design ("You have a telehealth visit invitation. Sign in to
 * view.") - so the only thing worth reporting here is when it could not be delivered at all.
 *
 * NOT AN ERROR. The approval succeeded and the invitee can still find it in their own list; what the
 * practice needs to know is that nobody was nudged, because they are the only party who can fix that.
 * Both non-'sent' outcomes are surfaced, but only 'no-address' is actionable by the reader, so it gets the
 * specific sentence and a send failure gets the honest generic one.
 */
const undeliveredNotice = (notified?: VisitInviteeNotice[]): string | undefined => {
    const missing = (notified ?? []).filter((entry) => entry.outcome === 'no-address').length;
    const failed = (notified ?? []).filter((entry) => entry.outcome === 'send-failed').length;
    if (missing) {
        return `Invitation approved, but ${missing} member${missing === 1 ? ' has' : 's have'} no email address on file — they will see it when they next sign in.`;
    }
    if (failed) {
        return `Invitation approved, but the email could not be sent to ${failed} member${failed === 1 ? '' : 's'} — they will see it when they next sign in.`;
    }
    return undefined;
};

/** What the OTHER side still owes, phrased for the person reading it rather than as a state name. */
const statusOf = (invitee: VisitInviteeView, released: string[]): { text: string; tone: 'pending' | 'sent' | 'yes' | 'no' } => {
    // Accepted is only finished once their time is held (or they hold no time, as a related person). A missing
    // reservation cannot vouch for the hold, so it is not finished either.
    if (acceptIsUnfinished(invitee)) {
        return { text: invitee.reservation ? 'Accepted — their time is not held yet' : 'Accepted — their time is not confirmed as held', tone: 'pending' };
    }
    if (invitee.response === 'accepted') return { text: 'Accepted', tone: 'yes' };
    if (invitee.response === 'declined') return { text: 'Declined', tone: 'no' };
    if (released.includes(invitee.ref)) return { text: 'Invited — waiting for their answer', tone: 'sent' };
    return { text: 'Waiting for the other party to agree', tone: 'pending' };
};

export const VisitInvitationPanel = ({
    appointmentId,
    resolveDisplayName,
    className,
    onChanged,
    audience,
}: VisitInvitationPanelProps) => {
    const { fetchVisitInvitation, updateVisitInvitation, respondToVisitInvitation } =
        useAppointmentServiceContext();

    const [view, setView] = useState<VisitInvitationView | null>(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    // An accept whose time is not held yet is not a success, so the notice carries its own tone.
    const [noticeTone, setNoticeTone] = useState<'success' | 'warning'>('success');
    const [checked, setChecked] = useState<Set<string>>(new Set());

    const load = useCallback(async () => {
        try {
            setError(null);
            setView(await fetchVisitInvitation(appointmentId));
        } catch (loadError) {
            // Stated rather than swallowed: a panel that silently renders nothing is indistinguishable
            // from "this appointment has no invitations", which is a different and misleading fact.
            setError(relayServerFailure(loadError, 'Could not load visit invitations.'));
        } finally {
            setLoading(false);
        }
    }, [appointmentId, fetchVisitInvitation]);

    useEffect(() => {
        void load();
    }, [load]);

    const act = useCallback(
        async (request: Parameters<typeof updateVisitInvitation>[0], successMessage?: string) => {
            setBusy(true);
            setError(null);
            setNotice(null);
            try {
                const result = await updateVisitInvitation(request);
                // - DO NOT `setView(result)`. The type says it is safe
                // (`VisitInvitationWriteResult extends VisitInvitationView`) and **the server does not
                // honour that**: `AppointmentVisitInvitation/put.ts` returns appointmentId, allowed,
                // invitees, released, awaitingYourApproval, party, rejected and notified - but NEVER
                // `eligibleMembers`, which is computed only in `get.ts`. Storing the write response left
                // `eligibleMembers` undefined, so `addable` collapsed to `[]` and removing the last
                // invitee rendered "This patient has no care team members who can be invited to a visit."
                // while the server reported three. A false claim about the record, which is why this is
                // a card at all - the mild end of.
                //
                // A refetch rather than a merge, and the reason is not caution: the eligible set
                // genuinely CHANGES as a result of the mutation (a withdrawn invitee is restored to it),
                // so the previous view's copy is stale too. Only the server can compute it. This is the
                // same shape `respond()` below already uses.
                setView(await fetchVisitInvitation(appointmentId));
                setChecked(new Set());
                // Told only on SUCCESS - a parent that re-derives after a failed write convinces itself
                // something happened. Pinned by its own test.
                onChanged?.();
                // The server accepts the good refs and reports the rest rather than failing the whole
                // call, so a legitimate invitee is never punished for a bad ref beside them - but the
                // caller has to be TOLD, or a name silently vanishing looks like the app losing data.
                // The approval SUCCEEDED - an undelivered nudge is not an error and must not read as one.
                // But an invitation recorded as sent with nothing delivered is exactly the evidentiary
                // gap -reminder-email-leg-has-no-address-check describes, and the practice is
                // the only party who can close it. The email is a nudge, never the mechanism: the invitee
                // still finds this in their own list, which is what the second half of the copy says.
                const undelivered = undeliveredNotice(result.notified);
                if (result.rejected?.length) {
                    setError(
                        `${result.rejected.length} selection${result.rejected.length === 1 ? ' is' : 's are'} no longer on this patient's collaboration team and ${result.rejected.length === 1 ? 'was' : 'were'} not added.`,
                    );
                } else if (undelivered) {
                    setNotice(undelivered);
                } else if (successMessage) {
                    setNotice(successMessage);
                }
            } catch (actionError) {
                setError(relayServerFailure(actionError, 'That change could not be saved.'));
            } finally {
                setBusy(false);
            }
        },
        [updateVisitInvitation, fetchVisitInvitation, appointmentId, onChanged],
    );

    // The invitee's own answer. No ref is sent: the server takes the responder from the auth context, so
    // this call structurally cannot answer on someone else's behalf.
    // It sends the revision the person was looking at, so a time that moved underneath them is refused rather than
    // accepted unseen. What they are told afterwards comes from whether their time is actually held, never from the
    // appointment alone.
    const respond = useCallback(
        async (response: 'accepted' | 'declined', declineReason?: string) => {
            setBusy(true);
            setError(null);
            setNotice(null);
            try {
                const result = await respondToVisitInvitation(appointmentId, response, {
                    revision: view?.revision,
                    declineReason: cleanDeclineReason(declineReason),
                });
                setView(await fetchVisitInvitation(appointmentId));
                if (response === 'declined') {
                    setNoticeTone('success');
                    setNotice('You declined this visit.');
                } else {
                    // A result with no reservation cannot certify the hold, so it is a warning, never a finished accept.
                    const said = acceptedSentence(result.reservation);
                    setNoticeTone(said.tone);
                    setNotice(said.text);
                }
                onChanged?.();
            } catch (respondError) {
                const refusal = readAnswerRefusal(respondError);
                const said = refusalSentence(refusal);
                setError(refusal.code === 'OTHER' ? relayServerFailure(respondError, 'That answer could not be saved.') : said.text);
                // The answer was refused because what they saw is out of date: show them the current invitation.
                if (said.reread) {
                    try {
                        setView(await fetchVisitInvitation(appointmentId));
                    } catch {
                        // The refusal is already on screen; a failed refresh must not replace it.
                    }
                }
            } finally {
                setBusy(false);
            }
        },
        [appointmentId, fetchVisitInvitation, respondToVisitInvitation, view?.revision, onChanged],
    );

    const invitedRefs = useMemo(() => new Set((view?.invitees ?? []).map((i) => i.ref)), [view]);
    const eligible = useMemo(
        () => (view?.eligibleMembers ?? []).filter((m) => !invitedRefs.has(m.ref)),
        [view, invitedRefs],
    );

    // THIS ADDS NO NEW PROVIDER REQUIREMENT, and that was checked rather than assumed - a panel that
    // renders fine today must not start throwing because it learned to say a name. `useFhirReferenceNames`
    // needs the Practitioner, Patient and RelatedPerson contexts, and all three accessors throw when
    // absent; but `AppointmentServiceProvider` - which this panel ALREADY requires - is nested INSIDE
    // `PractitionerServiceProvider` and `RelatedPersonServiceProvider` in `App.tsx`'s
    // `BaseServiceProviders`, with `PatientServiceProvider` above both in the main pyramid. So anywhere
    // this component can mount at all, all three are necessarily already there.
    //
    // Every reference this panel will name, in one list, so one hook resolves them all and a person
    // named in two sections cannot be named two different ways.
    const referencedRefs = useMemo(
        () => [
            ...(view?.awaitingYourApproval ?? []),
            ...(view?.invitees ?? []).map((i) => i.ref),
            ...(view?.eligibleMembers ?? []).map((m) => m.ref),
        ],
        [view],
    );
    const { names, attempted } = useFhirReferenceNames(referencedRefs);

    const displayFor = useCallback(
        (ref: string) => {
            // A caller-supplied resolver still wins - it is the surface's own, already-loaded answer.
            const supplied = resolveDisplayName?.(ref);
            if (supplied) return supplied;

            const resolved = names[ref];
            if (resolved) return resolved;

            // NEVER the raw reference. Still asking and asked-and-got-nothing are different states
            // and the reader is told which.
            return attempted.has(ref) ? neutralLabelFor(ref) : RESOLVING_LABEL;
        },
        [resolveDisplayName, names, attempted],
    );

    //
    // - YOU ARE NEVER ASKED TO INVITE SOMEONE WE CANNOT NAME.
    //
    // OBSERVED at the front desk: four rows, two of them reading **"A practitioner - Clinician"**, and
    // two `GET /R4/Practitioner/...` calls returning **403** at the same moment. A receptionist could not
    // tell the two apart, could not tell who they would be pulling into a patient's visit, and got no
    // explanation.
    //
    // THE REFUSAL IS NOT NECESSARILY THE BUG - OFFERING THEM ANYWAY IS. The roster comes from the
    // patient's COLLABORATION TEAMS, which are cross-organization by design, so a member this practice
    // genuinely may not read is an expected state rather than a fault. Two indistinguishable unnamed
    // rows are worse than none.
    //
    // AND THE FIX IS NOT A BETTER PLACEHOLDER. No wording makes "A practitioner" choosable when there
    // are two of them. They are removed from the offer and COUNTED, so the reader still knows the team is
    // larger than the list - an honest absence rather than an invented stranger.
    //
    // NOTHING HERE IS A PERMISSION DECISION, deliberately. `eligibleInvitees` on the server still
    // decides who may actually be proposed, and it is unchanged; this only stops the UI ASKING a question
    // the reader cannot answer. Widening the Practitioner read to "fix" the name would be the wrong
    // repair - inviting someone into a visit is PHI-adjacent and this sits on the consent surface.
    //
    const isNamed = useCallback(
        (ref: string) => Boolean(resolveDisplayName?.(ref) || names[ref]),
        [resolveDisplayName, names],
    );
    // Only people with a name are offered. One still being asked for is held back rather than drawn
    // as a placeholder row, so the list only ever grows by people the reader can recognise; one asked
    // for and not named is counted below instead. Keyed on "finished asking", never on label text.
    const addable = useMemo(() => eligible.filter((m) => isNamed(m.ref)), [eligible, isNamed]);
    const resolvingCount = eligible.filter((m) => !isNamed(m.ref) && !attempted.has(m.ref)).length;
    const unnameableCount = eligible.length - addable.length - resolvingCount;

    if (loading) {
        return (
            <div className={`flex items-center gap-2 text-sm text-muted-foreground ${className ?? ''}`}>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Loading visit invitations…
            </div>
        );
    }

    if (!view) {
        return error ? (
            <DismissibleAlert status="error" onDismiss={() => setError(null)} className={className}>
                {error}
            </DismissibleAlert>
        ) : null;
    }

    const isStaff = view.party === 'practitioner';

    // Slice 7 - the INVITEE's own view. Deliberately a different screen, not a variant of the
    // negotiation: they have exactly one decision to make and no business seeing who else was discussed.
    if (view.party === 'invitee') {
        return (
            <section className={`space-y-3 ${className ?? ''}`} aria-labelledby="visit-invitation-heading">
                <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    <h3 id="visit-invitation-heading" className="text-sm font-semibold">
                        You have been asked to join this visit
                    </h3>
                </div>

                {error && (
                    <DismissibleAlert status="error" onDismiss={() => setError(null)}>
                        {error}
                    </DismissibleAlert>
                )}
                {notice && (
                    <DismissibleAlert status={noticeTone} onDismiss={() => setNotice(null)}>
                        {notice}
                    </DismissibleAlert>
                )}

                <YourVisitAnswer view={view} busy={busy} onRespond={(response, reason) => void respond(response, reason)} />
            </section>
        );
    }

    return (
        <section className={`space-y-4 ${className ?? ''}`} aria-labelledby="visit-invitation-heading">
            <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <h3 id="visit-invitation-heading" className="text-sm font-semibold">
                    Collaboration team in this visit
                </h3>
            </div>

            {error && (
                <DismissibleAlert status="error" onDismiss={() => setError(null)}>
                    {error}
                </DismissibleAlert>
            )}
            {notice && (
                <DismissibleAlert status={noticeTone} onDismiss={() => setNotice(null)}>
                    {notice}
                </DismissibleAlert>
            )}

            {/* 🔴 THE VIEWER'S OWN INVITATION — when this staff member is themselves a released invitee.
                Found in a browser (card 114 UI spec, S4): the accept control used to be gated on
                `party === 'invitee'`, and the server only reports that party when the caller is NOT
                same-org staff. So an IN-ORG invitee — which, until akashic.health ships, is the only kind
                that can exist — had 32 controls on the page and no way to answer.

                🚨 Keyed on `yourInvitation` being PRESENT, never on `party`. One code path then serves
                both populations, and the future outsider inherits a surface that has actually been
                exercised in a browser rather than one that has never run.

                Rendered ABOVE the negotiation deliberately: what is being asked of YOU outranks what you
                are administering for others. Their staff controls stay — hiding them would break their
                day job on the one appointment they were invited to, and protect nothing, since they can
                already see this roster on every other appointment in the practice. */}
            {view.yourInvitation && (
                <div className="rounded-md border border-border p-3 space-y-2">
                    <p className="text-sm font-semibold">You have been asked to join this visit</p>
                    <YourVisitAnswer view={view} busy={busy} onRespond={(response, reason) => void respond(response, reason)} />
                </div>
            )}

            {/* Layer 1 — the practice's switch. Staff only: a patient turning off the practitioner's
                ability to propose would be a veto dressed as a setting, and the patient already holds a
                real veto — refusing to approve. */}
            {isStaff && (
                <div className="flex items-start gap-2">
                    <Checkbox
                        id="visit-invitation-allowed"
                        checked={view.allowed}
                        disabled={busy}
                        onCheckedChange={(next) =>
                            void act(
                                { appointmentId, action: 'set-allowed', allowed: next === true },
                                next === true ? 'Collaboration team invitations enabled.' : 'This visit is now one-to-one only.',
                            )
                        }
                    />
                    <div className="grid gap-0.5">
                        <Label htmlFor="visit-invitation-allowed" className="text-sm font-normal">
                            Allow collaboration team members to be invited
                        </Label>
                        <p className="text-xs text-muted-foreground">
                            Turn this off to keep the visit strictly between the patient and the practitioner.
                        </p>
                    </div>
                </div>
            )}

            {!view.allowed ? (
                <p className="text-sm text-muted-foreground">
                    {isStaff
                        ? 'Collaboration team invitations are turned off for this visit.'
                        : 'This visit is one-to-one. Your practice has not enabled collaboration team invitations for it.'}
                </p>
            ) : (
                <>
                    {/* Layer 2 — what THIS caller still owes a decision on. The server tells us; we never
                        infer it, because "whose turn is it" is the whole two-party gate. */}
                    {view.awaitingYourApproval.length > 0 && (
                        <div className="rounded-md border border-border p-3 space-y-2">
                            <div className="flex items-center gap-2 text-sm font-medium">
                                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                                Waiting for your approval
                            </div>
                            <p className="text-xs text-muted-foreground">
                                {isStaff
                                    ? 'The patient asked for these people to join. They are not invited until you agree.'
                                    : 'Your practice asked for these people to join. They are not invited until you agree.'}
                            </p>
                            <ul className="space-y-2">
                                {view.awaitingYourApproval.map((ref) => (
                                    <li key={ref} className="flex items-center justify-between gap-3">
                                        <span className="text-sm">{displayFor(ref)}</span>
                                        <span className="flex gap-2">
                                            <button
                                                type="button"
                                                className="btn btn-green"
                                                disabled={busy}
                                                onClick={() =>
                                                    void act(
                                                        { appointmentId, action: 'approve', refs: [ref] },
                                                        `${displayFor(ref)} has been invited.`,
                                                    )
                                                }
                                            >
                                                Approve
                                            </button>
                                            {/* Declining is a WITHDRAWAL, and that is the honest verb: it removes
                                                the proposal rather than recording a "no" the other side could
                                                mistake for the invitee's own answer. Removing needs no approval —
                                                nobody objects to fewer people. */}
                                            <button
                                                type="button"
                                                className="btn btn-red"
                                                disabled={busy}
                                                onClick={() =>
                                                    void act(
                                                        { appointmentId, action: 'withdraw', refs: [ref] },
                                                        `${displayFor(ref)} was not added.`,
                                                    )
                                                }
                                            >
                                                Decline
                                            </button>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {view.invitees.length > 0 && (
                        <ul className="space-y-2">
                            {view.invitees.map((invitee) => {
                                const status = statusOf(invitee, view.released);
                                return (
                                    <li key={invitee.ref} className="flex flex-wrap items-center justify-between gap-3">
                                        <span className="grid min-w-0 gap-0.5">
                                            <span className="text-sm break-words">{invitee.display || displayFor(invitee.ref)}</span>
                                            {classLabel(invitee.class) && (
                                                <span className="text-xs text-muted-foreground">
                                                    {classLabel(invitee.class)}
                                                </span>
                                            )}
                                            {/* Their own words, shown only to the organizer (the server sends it to no one else). */}
                                            {invitee.response === 'declined' && invitee.declineReason && (
                                                <span className="text-xs text-muted-foreground break-words" data-testid="visit-invitee-decline-reason">
                                                    Reason: “{invitee.declineReason}”
                                                </span>
                                            )}
                                        </span>
                                        <span className="flex items-center gap-2">
                                            <Badge variant={status.tone === 'yes' ? 'default' : 'secondary'}>
                                                {status.text}
                                            </Badge>
                                            <button
                                                type="button"
                                                className="btn btn-red"
                                                disabled={busy}
                                                onClick={() =>
                                                    void act(
                                                        { appointmentId, action: 'withdraw', refs: [invitee.ref] },
                                                        `${displayFor(invitee.ref)} was removed from this visit.`,
                                                    )
                                                }
                                            >
                                                Remove
                                            </button>
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    )}

                    {(addable.length > 0 || unnameableCount > 0) && <Separator />}

                    {/* The checklist. Per-member, never per-team: the team is the ELIGIBLE SET, not the
                        unit of invitation — fanning an entire cardiac team into a routine follow-up is
                        noise and tells eight people about one appointment. */}
                    {(addable.length > 0 || unnameableCount > 0) && (
                        <div className="space-y-2">
                            <div className="flex items-center gap-2 text-sm font-medium">
                                <UserPlus className="h-4 w-4" aria-hidden="true" />
                                Ask someone from the collaboration team to join
                            </div>
                            <ul className="space-y-2">
                                {addable.map((member) => (
                                    <li key={member.ref} className="flex items-start gap-2">
                                        <Checkbox
                                            id={`invite-${member.ref}`}
                                            checked={checked.has(member.ref)}
                                            disabled={busy}
                                            onCheckedChange={(next) =>
                                                setChecked((previous) => {
                                                    const updated = new Set(previous);
                                                    if (next === true) updated.add(member.ref);
                                                    else updated.delete(member.ref);
                                                    return updated;
                                                })
                                            }
                                        />
                                        <Label htmlFor={`invite-${member.ref}`} className="grid gap-0.5 font-normal">
                                            <span className="text-sm">{displayFor(member.ref)}</span>
                                            {classLabel(member.class) && (
                                                <span className="text-xs text-muted-foreground">
                                                    {classLabel(member.class)}
                                                </span>
                                            )}
                                        </Label>
                                    </li>
                                ))}
                            </ul>
                            {/*
                              * CARD 508 — the honest remainder. The reader is told the team is larger than
                              * the list rather than being handed a stranger to click.
                              * ⭐ It says WHY as far as we honestly know it — "we can't show you their
                              * details" — and does not assert which practice they are at, because from here
                              * a refused read and a missing record look identical.
                              */}
                            {unnameableCount > 0 && (
                                <p className="text-xs text-muted-foreground" data-testid="visit-invitation-unnameable-note">
                                    {unnameableCount === 1
                                        ? '1 other person on this collaboration team isn’t shown here — we can’t show you their details.'
                                        : `${unnameableCount} other people on this collaboration team aren’t shown here — we can’t show you their details.`}
                                </p>
                            )}
                            {/*
                              * 🗣️ CARD 479 — TWO PROPERTIES THIS SENTENCE HAS TO KEEP. Spencer, 2026-08-18,
                              * approved refining the wording before release; these are what must survive it.
                              *
                              * 1. ⛔ NO CONSENT VOCABULARY. *"agree"* and *"invited"* both read as a fresh
                              *    authorization, and this panel mints **no `Consent`** — `utils/visitInvitation.ts`
                              *    says so in its own words, and the roster it offers is the patient's
                              *    COLLABORATION TEAM, approved earlier. Consent words here teach a receptionist
                              *    that an authorization is being taken when none is. That is the confusion that
                              *    produced this card: a same-practice colleague appeared to need the patient's
                              *    permission twice.
                              * 2. ⭐ NAME THIS VISIT. That phrase is the entire distinction between record access
                              *    (already granted, org-wide, and genuinely needing nothing new) and visit
                              *    participation (approved per call). The old line named neither.
                              *
                              * ⚖️ *"approves"* rather than *"has to agree"* deliberately: it states what happens
                              * instead of imposing a gate, and it reads the same from the patient's side of the
                              * panel. The heading above already says *"Ask someone from the collaboration team to join"*,
                              * so the care-team fact needs no restating and one sentence is enough.
                              */}
                            <p className="text-xs text-muted-foreground">
                                {isStaff
                                    ? 'The patient approves anyone joining this visit.'
                                    : 'Your practice approves anyone joining this visit.'}
                            </p>
                            <button
                                type="button"
                                className="btn btn-blue"
                                disabled={busy || checked.size === 0}
                                onClick={() =>
                                    void act(
                                        { appointmentId, action: 'propose', refs: [...checked] },
                                        'Sent for approval.',
                                    )
                                }
                            >
                                {busy ? 'Saving…' : `Ask to add ${checked.size || ''}`.trim()}
                            </button>
                        </div>
                    )}

                    {view.invitees.length === 0 && addable.length === 0 && resolvingCount === 0 && (
                        <p className="text-sm text-muted-foreground">
                            {/* An empty state that names the REASON. "No one to add" would send a
                                receptionist hunting a bug; the real cause is that this patient has no
                                care team set up, which is a different and actionable fact. Said to the
                                reader: the patient hears "your" team, a helper hears whose. */}
                            {noOneToInviteSentence(audience)}
                        </p>
                    )}
                </>
            )}
        </section>
    );
};

export default VisitInvitationPanel;

// THE INVITEE'S OWN ACCEPT/DECLINE IS NOT HERE, AND THAT IS A KNOWN GAP, NOT AN OMISSION.
// `PUT /R4/appointment-visit-invitation-response` exists and is tested, but an invitee has no way to
// DISCOVER the invitation yet:
// - the read route above refuses anyone who is not the patient or same-org staff, so a cross-org
// invitee cannot load it;
// - a released invitee is written onto the appointment as a bare `Practitioner/{id}` participant, and
// the ORG-scoped appointment query joins on `actor=PractitionerRole/...` - their role is only added
// when they ACCEPT, which they cannot do until they can see it. That is circular for exactly the
// cross-org member collaboration teams exist for.
// Resolving it is a product decision (a notification? a patient-scoped read? widening the read route?),
// so it is recorded on rather than answered here by inventing a channel.
