import type { CampaignCounts, CampaignDelivery } from '../../../services/CampaignService';

//
// S4e-1 - turning campaign counters into an HONEST report.
//
// THE WHOLE POINT OF THIS MODULE IS THAT ABSENT IS NOT ZERO. A campaign sent before S4e-1 shipped
// carries no SES message tags and will never receive a delivery event. Rendering it "0 delivered"
// asserts that its mail did not land, when the truth is that we never measured - the same false
// assertion class as reference-authz-denial-never-renders-as-empty-data.
//
// NEVER write `counts.delivered ?? 0` anywhere in this file or its consumers. That single
// expression is the bug this module exists to prevent, and it looks completely reasonable.
//

export type TrackingVerdict =
    | { kind: 'untracked' }
    | { kind: 'full' }
    | { kind: 'partial'; tracked: number; sent: number };

/**
 * How much of this campaign's delivery we can actually speak to.
 *
 * `partial` is not hypothetical: a campaign parked in `sending` across the S4e-1 deploy has some
 * recipients tagged and some not, so its delivery figures are a FLOOR. Presence of the counter
 * cannot detect that - only the denominator can.
 */
export function describeTracking(counts: CampaignCounts): TrackingVerdict {
    const tracked = counts.trackedSends;
    if (tracked === undefined || tracked === 0) return { kind: 'untracked' };
    if (tracked >= counts.sent) return { kind: 'full' };
    return { kind: 'partial', tracked, sent: counts.sent };
}

const DELIVERY_ROWS: { label: string; key: keyof CampaignDelivery }[] = [
    { label: 'Delivered', key: 'delivered' },
    { label: 'Bounced', key: 'bounced' },
    { label: 'Spam complaints', key: 'complained' },
    { label: 'Unsubscribed', key: 'unsubscribed' },
    // S4e-2
    { label: 'Clicked', key: 'clicked' },
    { label: 'Booked', key: 'booked' },
];

export function reportRows(
    counts: CampaignCounts, delivery: CampaignDelivery | null | undefined,
): { label: string; value: number }[] {
    const rows = [
        { label: 'Sent', value: counts.sent },
        { label: 'Failed', value: counts.failed },
        { label: 'Suppressed', value: counts.suppressed },
    ];

    // `null` MEANS NO DELIVERY ROW EXISTS (the campaign was never tracked); `undefined` means
    // THIS RESPONSE never carried the field at all (final fix wave, CRITICAL 2 - only `GET /{id}`
    // attaches `delivery`; send/schedule/cancel/list/post/put don't). Both honestly mean "no
    // measurement on this payload", and neither is zero, so they're deliberately handled alike here
    // with `==` rather than `===` - this is the one spot in this file where loose equality is
    // correct, not sloppy. Returning early with no delivery rows is the honest answer either way.
    // Never `delivery ?? {}`: that turns "never measured" into "measured, all absent", which
    // reads on screen as though the mail simply never arrived.
    if (delivery == null) return rows;

    for (const { label, key } of DELIVERY_ROWS) {
        const value = delivery[key];
        // `!== undefined`, never `??`. A tracked campaign with genuinely zero deliveries MUST show
        // "Delivered 0"; a counter that never fired must show no row. `?? 0` collapses those two.
        if (value !== undefined) rows.push({ label, value });
    }

    // SURFACED, NEVER CLAMPED (spec §3). More deliveries than sends is impossible and means a
    // real bug - most likely dedup failing. Clamping would destroy the only evidence, so the numbers
    // are reported exactly as stored and the anomaly is announced where a developer will find it.
    if (delivery.delivered !== undefined && delivery.delivered > counts.sent) {
        console.warn(
            `CAMPAIGN_REPORT_IMPOSSIBLE_COUNTS: delivered=${delivery.delivered} exceeds sent=${counts.sent}`,
        );
    }

    return rows;
}
