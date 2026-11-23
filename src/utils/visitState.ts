import type { Appointment, Encounter } from 'fhir/r4';

/**
 * The one state a visit shows on every screen, from its booking and its linked visit record. needs-checking:
 * an ended booking with care recorded, which staff check and nothing changes on its own. ended: out of live work.
 * booking: nothing beyond the booking, which keeps its own status.
 */
export type VisitState = 'needs-checking' | 'ended' | 'completed' | 'in-progress' | 'booking';

const ENDED_BOOKING: ReadonlySet<string> = new Set(['cancelled', 'noshow', 'entered-in-error']);
const CARE_RECORDED: ReadonlySet<string> = new Set(['in-progress', 'onleave', 'finished']);

export const visitState = (booking?: Appointment['status'], visit?: Encounter['status']): VisitState => {
    if (booking && ENDED_BOOKING.has(booking)) return visit && CARE_RECORDED.has(visit) ? 'needs-checking' : 'ended';
    if (visit === 'finished') return 'completed';
    if (visit === 'in-progress' || visit === 'onleave') return 'in-progress';
    return 'booking';
};

/** States that can still carry a visit record opened before care began. */
export const hasUnstartedVisitRecord = (visit?: Encounter['status']): boolean =>
    visit === 'planned' || visit === 'arrived' || visit === 'triaged';

// Started care first, then finished care; a cancelled or mistaken record never stands for the visit.
const VISIT_RANK: Partial<Record<Encounter['status'], number>> = {
    'in-progress': 0, onleave: 0, finished: 1, triaged: 2, arrived: 2, planned: 3,
};

/** The visit record that speaks for this booking, among those linked to it. */
export const visitFor = (encounters: readonly Encounter[], appointmentId: string): Encounter | undefined =>
    encounters
        .filter((encounter) => VISIT_RANK[encounter.status] !== undefined
            && encounter.appointment?.some((link) => link.reference === `Appointment/${appointmentId}`))
        .sort((a, b) => (VISIT_RANK[a.status] ?? 9) - (VISIT_RANK[b.status] ?? 9))[0];

const ENDED_AS: Partial<Record<Appointment['status'], string>> = {
    cancelled: 'cancelled',
    noshow: 'marked missed',
    'entered-in-error': 'marked as a mistake',
};

/** How an ended booking reads in a sentence: "the booking is cancelled". */
export const endedBookingWords = (status: Appointment['status'] | undefined): string =>
    (status && ENDED_AS[status]) || 'cancelled';
