// - collaboration-team visit invitations, client contract.
//
// PARTICIPATION IS NOT PRESENCE (Spencer, 2026-08-03). A spouse sitting beside the patient, or a
// colleague beside the practitioner, is nobody's business but theirs - that is still one connection and
// nothing here applies to it. What these types describe is someone joining the visit as a SEPARATELY
// AUTHENTICATED, INDIVIDUALLY AUDITED participant.
//
// The appointment stays a plain 1:1 booking. There is no "team appointment" type to render, nothing for
// booking to classify, and nothing to convert when a 1:1 turns out to need the team - an invitation just
// attaches, at scheduling or any time after.
//
// Mirrors the server's response shapes in api/src/handlers/AppointmentVisitInvitation/. Keep the two in
// sync deliberately; nothing generates one from the other.

/**
 * Which side of the two-party agreement the CURRENT caller speaks for. Server-derived, never asserted.
 *
 * `'invitee'` is NOT a consent party - it is a third VIEWER shape (slice 7). An invitee reads their own
 * invitation and answers it; they never propose, approve, or see the rest of the negotiation. The server's
 * own state machine keeps `Party` to the two real sides; only this response field widens.
 */
export type VisitInvitationParty = 'patient' | 'practitioner' | 'invitee';

export type VisitInvitationResponse = 'accepted' | 'declined';

/** A collaboration-team member's class, so the UI can label a clinician differently from a family member. */
export type VisitInviteeClass = 'practitioner' | 'related-person' | 'patient';

/**
 * Whether the invitee's time is actually held (team video slice 0 contract, section 4). Read from the reservation, never
 * from the appointment: an accept whose hold did not finish is `not-reserved` and is not a completed booking. A related
 * person holds no capacity (`not-applicable`).
 */
export type VisitReservationState = 'reserved' | 'not-reserved' | 'not-applicable' | 'conflict';

export interface VisitReservation {
    state: VisitReservationState;
    reason?: string;
}

/** The team the invitation belongs to. `null` with `teamUnresolved` for an older invitation the server could not place. */
export interface VisitTeamRef {
    id: string;
    name: string;
}

/** One of the patient's collaboration teams a visit can invite from, with its own eligible members. */
export interface VisitInvitationTeam {
    teamId: string;
    name: string;
    eligibleMembers: { ref: string; class?: VisitInviteeClass }[];
}

/**
 * What an invitee sees of one invitation (contract section 6): the same shape on the discovery list, the invitation
 * read, the respond result and the calendar row.
 */
export interface VisitInviteeProjection {
    appointmentId: string;
    /** The Appointment version the caller saw. Accepting sends it back; without it the server refuses (428). */
    revision?: string;
    start?: string;
    end?: string;
    appointmentStatus?: string;
    /** The time moved since the caller last answered: they must answer again. */
    timeChangedSinceAnswer?: boolean;
    team?: VisitTeamRef | null;
    teamUnresolved?: boolean;
    patient?: { display?: string };
    response?: VisitInvitationResponse;
    reservation?: VisitReservation;
    /** The caller's own reason, when they declined with one. */
    declineReason?: string;
    /** Who hosts the visit; `display` is null when the server could not read a name. Only beside a confirmed team. */
    host?: VisitHost | null;
    /** The other people the visit has actually invited and how each answered. Read-only; only beside a confirmed team. */
    attendees?: VisitAttendee[];
}

export interface VisitHost { display: string | null }

/** One other invitee, as the server lets an invitee see them: a name (or none it could read) and a saved answer. */
export interface VisitAttendee {
    display: string | null;
    response: 'accepted' | 'declined' | 'awaiting';
}

export interface VisitInviteeView {
    /** `Practitioner/{id}` or `RelatedPerson/{id}`. */
    ref: string;
    class?: VisitInviteeClass;
    /** Organizer view only (contract section 6): the invitee's name, hold state and decline reason. */
    display?: string;
    reservation?: VisitReservation;
    declineReason?: string;
    proposedBy: VisitInvitationParty;
    /**
 * Which parties have approved so far. BOTH must appear before the invitation is sent - that is the
 * whole gate, and it is why a one-sided entry must render as pending rather than as invited.
 */
    approvedBy: VisitInvitationParty[];
    /** The invitee's own answer, once they have given one. */
    response?: VisitInvitationResponse;
}

export interface VisitInvitationView {
    appointmentId: string;
    party: VisitInvitationParty;
    /**
 * The practice's switch. A receptionist may untick it to force a strict 1:1 session; while it is off
 * no proposal is possible at all.
 */
    allowed: boolean;
    invitees: VisitInviteeView[];
    /** Both parties agreed - the invitation has actually gone out to these refs. */
    released: string[];
    /** What THIS caller still has to decide on. Drives the "N awaiting your approval" prompt. */
    awaitingYourApproval: string[];
    /**
     * The name of each person awaiting this caller's approval, read by the server for that decision only: the caller's
     * own read of somebody from outside their practice is refused. Absent from an older server; a ref with no name
     * here keeps the panel's own lookup and neutral label.
     */
    approvalNames?: Record<string, string>;
    /**
 * The checklist source: members of the patient's collaboration teams who may be proposed.
 *
 * Computed server-side by the SAME allowlist the write path applies, so the checklist can never
 * offer someone a propose call would then refuse. Deliberately refs + class only - display names come
 * from the client's existing practitioner/related-person services rather than widening what this
 * endpoint discloses.
 */
    eligibleMembers: { ref: string; class?: VisitInviteeClass }[];
    /**
     * The visit's bound team: the first Ask names the one team a visit invites from (TEAM_REQUIRED), and every
     * later Ask is from it. Absent until then.
     */
    teamId?: string;
    /**
     * The patient's available collaboration teams, each with exactly its own eligible members (the same rule as
     * the write). The panel offers only the team in use; absent on an older server.
     */
    teams?: VisitInvitationTeam[];
    /** Present only when `party === 'invitee'` - the caller's OWN invitation, and nothing else. */
    yourInvitation?: { ref: string; response?: VisitInvitationResponse };
    /** Visit timing, so an invitee can answer "do you want to join?" - unanswerable without a when. */
    start?: string;
    end?: string;
    appointmentStatus?: string;
    /** Whether the visit is a video visit, by the rule the write refuses an Ask with. Absent from an older server. */
    modality?: 'telehealth' | 'in-person' | 'unknown';
    /** Team video slice 0 fields (absent on an older server). */
    revision?: string;
    timeChangedSinceAnswer?: boolean;
    team?: VisitTeamRef | null;
    teamUnresolved?: boolean;
    patient?: { display?: string };
    /** The caller's own hold, when they are an invitee. */
    reservation?: VisitReservation;
    declineReason?: string;
    /** The invitee's read-only view of who hosts and who else is invited (see `VisitInviteeProjection`). */
    host?: VisitHost | null;
    attendees?: VisitAttendee[];
}

/**
 * One row of `GET /R4/my-visit-invitations` - the invitee's discovery list, and with `view=calendar` their accepted
 * visits for a date range. `response` is absent until they answer; unanswered rows sort first.
 */
export type MyVisitInvitation = VisitInviteeProjection;

/** The answer an invitee sends. `revision` is required to accept; a decline may carry a reason of at most 200 characters. */
export interface VisitInvitationAnswer {
    response: VisitInvitationResponse;
    revision?: string;
    declineReason?: string;
}

/**
 * A refused answer, by the server's code (contract sections 2, 4 and 6). `TIME_CHANGED`, `STALE_REVISION` and
 * `REVISION_REQUIRED` all mean: read the invitation again and ask again. A conflict carries the clash's times only when
 * the caller may see that appointment; otherwise `reason: 'not-visible'`.
 */
export type VisitAnswerRefusal =
    | { code: 'TIME_CHANGED' | 'STALE_REVISION' | 'REVISION_REQUIRED'; message?: string }
    | { code: 'RESERVATION_CONFLICT'; conflictStart?: string; conflictEnd?: string; reason?: 'not-visible'; message?: string }
    | { code: 'NOT_TELEHEALTH' | 'OTHER'; message?: string };

/**
 * What happened when we tried to tell a NEWLY released invitee there is something waiting for them.
 *
 * THREE STATES, NOT A BOOLEAN, and the distinction is the point. `no-address` is the practice's to fix
 * (collect an address, or phone them); `send-failed` is ours. Collapsing them sends someone chasing the
 * wrong problem - the mistake had to retrofit when a two-state flag recorded "no second channel
 * to notify" for what was really a misconfiguration.
 *
 * The email is a NUDGE, never the mechanism: an invitee can always find the invitation themselves via
 * `GET /R4/my-visit-invitations`. So a failure here must not read as a failed approval - but it must not
 * read as a delivered one either.
 */
export type VisitNoticeOutcome = 'sent' | 'no-address' | 'send-failed';

export interface VisitInviteeNotice {
    ref: string;
    outcome: VisitNoticeOutcome;
}

/**
 * The write route's response: the negotiation state after the call, plus what the server had to say about
 * THIS call.
 *
 * `rejected` and `notified` are both "the call succeeded, and here is what you need to know" channels -
 * partial acceptance rather than an all-or-nothing failure, because a legitimate invitee should never be
 * punished for a bad ref beside them, and an approval should never be undone by an undeliverable email.
 *
 * - THIS IS DELIBERATELY **NOT** `extends VisitInvitationView`, AND THAT IS THE WHOLE POINT.
 * It used to be, which made the type promise a field the wire never carries: `eligibleMembers` is
 * computed only in `AppointmentVisitInvitation/get.ts` and appears nowhere in `put.ts`. A caller that
 * trusted the declaration and stored a write response as a view got `eligibleMembers === undefined`,
 * which rendered "This patient has no care team members who can be invited to a visit." while the server
 * reported three - a false claim about the record.
 * Do NOT "tidy" this back into an `extends`. The omission is the contract. If the server ever starts
 * returning the eligible set from the write route, add the field HERE explicitly and delete this note -
 * an `extends` would once again describe the read route rather than this one.
 * Nothing in this repo type-checks the response cast at the `put<T>()` boundary, so a lying type is
 * never caught by a build; it is caught by a panel telling a receptionist something untrue.
 */
export interface VisitInvitationWriteResult extends Omit<VisitInvitationView, 'eligibleMembers'> {
    /** Refs the server refused: no longer on any of the patient's care teams. */
    rejected: string[];
    /** One row per invitee released BY THIS CALL. Absent on a server that predates the notice. */
    notified?: VisitInviteeNotice[];
}

export type VisitInvitationAction = 'propose' | 'approve' | 'withdraw' | 'set-allowed';

export interface VisitInvitationRequest {
    appointmentId: string;
    action: VisitInvitationAction;
    /** The team the invitation belongs to; required by the first propose (contract section 5). */
    teamId?: string;
    /** For propose / approve / withdraw. */
    refs?: string[];
    /** For set-allowed only. */
    allowed?: boolean;
}
