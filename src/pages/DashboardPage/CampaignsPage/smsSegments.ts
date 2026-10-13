// - what an SMS body actually costs the practice, surfaced in the composer.
//
// WHY THIS EXISTS AT ALL. A campaign has ONE `body`, shared by both channels, and the composer
// allows 20,000 characters - which is a perfectly ordinary email and **125 SMS segments**. At
// $0.029/segment that is $3.63 PER RECIPIENT, so a 5,000-patient campaign would cost about $18,000
// and the practice would have no way to know before clicking Send.
//
// The billing unit is the SEGMENT, not the message, and the boundary is invisible in a text box: 160
// characters costs one, 161 costs two. Nothing in the UI hints at that, so this module is what turns
// an invisible cliff into a number on the screen.

/** GSM-7 fits 160 characters per segment; cost is per segment. Mirrors the server's constant. */
export const SMS_SEGMENT_CHARS = 160;

/**
 * $0.029 per segment (settled 2026-08-09).
 *
 * A DISPLAY ESTIMATE, NEVER A BILL. The authoritative count is what the server meters at send
 * time from what actually went on the wire - a body edited after this renders, a CTA link expanded
 * into the placeholder, or a non-GSM-7 character can all move it. Label it as an estimate wherever
 * it is shown.
 */
export const SMS_PRICE_PER_SEGMENT_USD = 0.029;

/**
 * Appended to every campaign text by the SERVER, so the practice never types it.
 *
 * MUST MATCH `SMS_OPT_OUT_FOOTER` IN THE API (utils/campaign/campaignSms.ts) EXACTLY. Duplicated
 * rather than imported because these are two repositories with no shared package. If they drift, this
 * estimate silently under-reports what every recipient is charged.
 *
 * THE PROTECTION IS THAT **BOTH SIDES PIN THE SAME LITERAL** - this file's test cannot see the API
 * at all, so on its own it proves nothing about the server. That was verified rather than assumed:
 * changing the API's constant left this repository's suite entirely green. The API has its own test
 * pinning the identical string, so a change on either side is red *somewhere*.
 * If either fails, re-sync BOTH. Loosening either assertion removes the only thing connecting them.
 */
export const SMS_OPT_OUT_FOOTER = ' Reply STOP to opt out.';

/** The server substitutes this with the recipient's portal login URL. Mirrors campaignCta.ts. */
export const CTA_PLACEHOLDER = '[[AKASHIC_CTA]]';

/**
 * A stand-in length for the login URL the placeholder becomes.
 *
 * NOMINAL, and it is the one genuinely uncertain input to the estimate. The real URL carries a
 * per-recipient token, so its length is not knowable while the practice is typing. 40 is a
 * representative length; being a little wrong here is why the figure on screen says "estimated".
 * Counting it at ALL matters far more than the exact value: the placeholder is 15 characters and
 * the URL is roughly 40, so ignoring the difference would under-report by ~25 characters - enough to
 * hide a segment boundary on exactly the campaigns that use a login link.
 */
export const NOMINAL_CTA_URL_CHARS = 40;

/**
 * What will actually go on the wire, as closely as the client can predict it: the practice's text,
 * with the CTA placeholder expanded, plus the server's opt-out footer.
 *
 * THE ESTIMATE MUST PRICE THE WIRE TEXT, NOT THE TEXTAREA. Both additions are invisible in the box
 * the practice is typing into, and both are charged. Pricing the raw textarea would under-report every
 * campaign - and would do it in the direction that costs the practice money.
 */
export const smsWireTextFor = (smsBody: string): string =>
    smsBody.split(CTA_PLACEHOLDER).join('x'.repeat(NOMINAL_CTA_URL_CHARS)) + SMS_OPT_OUT_FOOTER;

/** Segments this body will bill as. Never fewer than one - an empty message is still a send. */
export const smsSegmentsFor = (body: string): number =>
    Math.max(1, Math.ceil(body.length / SMS_SEGMENT_CHARS));

/** Estimated per-recipient cost, in dollars. */
export const smsCostPerRecipientUsd = (body: string): number =>
    smsSegmentsFor(body) * SMS_PRICE_PER_SEGMENT_USD;

/**
 * Characters until this body costs another segment.
 *
 * THE MOST USEFUL NUMBER ON THE SCREEN, because it is the one that changes behaviour: "12
 * characters until this costs 2 segments" lets a practice trim a sentence and halve their bill.
 * A segment count alone tells them what it costs; this tells them what to do about it.
 */
export const charactersUntilNextSegment = (body: string): number => {
    const used = body.length % SMS_SEGMENT_CHARS;
    return used === 0 && body.length > 0 ? SMS_SEGMENT_CHARS : SMS_SEGMENT_CHARS - used;
};
