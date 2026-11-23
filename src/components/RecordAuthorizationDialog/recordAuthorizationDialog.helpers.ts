// Phase 2 (clinical-authorization gate), client Task 11 - pure helpers behind
// RecordAuthorizationDialog.tsx, kept dependency-free (no React/HTTP imports) so they're testable
// without rendering. Mirrors careAccess.helpers.ts's shape (pure derivations behind a component
// that otherwise needs a service context to test end to end).
import type { OrgAuthorizationStatusValue } from '../../services/OrgAuthorizationService.tsx';
import { CONSENT_INSTRUMENT_DEFINITIONS, RECORDS_INSTRUMENT, type ConsentInstrumentId } from '../../config/consentInstruments.ts';

// Staff-facing status row label per spec §7.
export const AUTHORIZATION_STATUS_LABELS: Record<OrgAuthorizationStatusValue, string> = {
    active: 'Authorized',
    proposed: 'Pending — awaiting patient agreement',
    none: 'Not authorized',
    // The label says an answer was given, or the desk reads missing paperwork and helpfully overturns it.
    // It names no one: the status carries no actor, and a guardian may have answered for a minor.
    withdrawn: 'Withdrawn',
    declined: 'Declined',
};

// Nothing recorded is not a refusal: the record-access agreement says what is missing, the others say
// it is not recorded yet. A patient's own answer keeps the label above.
export const authorizationStatusLabel = (
    status: OrgAuthorizationStatusValue,
    instrument: ConsentInstrumentId,
): string => {
    if (status === 'active' && CONSENT_INSTRUMENT_DEFINITIONS[instrument].kind === 'acknowledgement') return 'Acknowledged';
    if (status !== 'none') return AUTHORIZATION_STATUS_LABELS[status];
    return instrument === RECORDS_INSTRUMENT ? 'Record access not authorized' : 'Not recorded';
};

// Tailwind badge classes per status - active (authorized/green), proposed (in-progress/amber),
// none (not started/gray). Mirrors the color conventions used elsewhere for similar status pills
// (e.g. queueItemDisplay.tsx).
export const AUTHORIZATION_STATUS_BADGE_CLASS: Record<OrgAuthorizationStatusValue, string> = {
    active: 'bg-emerald-100 text-emerald-800',
    proposed: 'bg-amber-100 text-amber-800',
    none: 'bg-gray-100 text-gray-800',
    // Distinct from `none`'s gray: a deliberate decision reads differently from a blank, and staff have to
    // be able to tell them apart at a glance on a list.
    withdrawn: 'bg-rose-100 text-rose-800',
    // The semantic NEUTRAL rather than a palette grey: a decline and a withdrawal are both decisions,
    // but only a withdrawal took something away, so this must recede rather than alarm. `--sunken` is the
    // recessed surface and `--ink-muted` is secondary text - 4.8:1, AA for normal text.
    // AND `none` IS DELIBERATELY LEFT ON ITS PALETTE GREY, even though converting it would take this
    // file's hardcoded count to zero. `none` means paperwork that was never done and `declined` means the
    // patient answered - collapsing both onto the same neutral would make the two indistinguishable at a
    // glance, which is the exact confusion added the `withdrawn` label to prevent. Burning that
    // last pair down needs a second distinguishable neutral, which is a palette decision, not this card's.
    declined: 'bg-sunken text-ink-muted',
};

// The "Record authorization" action only makes sense while the org isn't already fully
// authorized - offering it at 'active' would just be a redundant re-attest.
//
// - IT STAYS AVAILABLE AT 'withdrawn', AND THAT IS DELIBERATE RATHER THAN AN OVERSIGHT.
// Attestation records the PATIENT'S decision witnessed in person; it is not the practice deciding for
// them. A patient who withdrew and later comes to the desk to re-authorize must have a way to do it -
// tech-averse patients never use the portal, which is the whole reason the attest path exists. What
// prevents casual reversal is the LABEL above, not the removal of the button: staff see that a person
// made a decision, rather than paperwork that was never done.
// A decline is the patient's answer and the server refuses to record over it, so the desk is not offered
// the action at all. Only the patient changes it.
export const shouldShowRecordAuthorizationAction = (status: OrgAuthorizationStatusValue): boolean =>
    status !== 'active' && status !== 'declined';

// What the desk is told in place of the action on a declined agreement. Who may answer, not who did: the
// patient, or for a minor an established guardian, from their own portal.
export const declinedGuidance = (subject: string): string =>
    'Only someone entitled to answer for ' + subject + ' can change this, from their own portal: the patient, or '
    + 'for a minor an established guardian. The desk cannot record it for them.';

// The server's refusal of an attestation over the patient's current decline.
export const isDeclinedRefusal = (error: unknown): boolean => {
    const refusal = error as { status?: number; body?: { status?: string } } | null;
    return refusal?.status === 409 && refusal.body?.status === 'declined';
};

// Which other agreements a signed packet may be marked as covering: only ones nobody has answered. A
// decline or a withdrawal is the patient's decision, and a checkbox beside another agreement must never
// be the thing that overturns it; that still takes its own dialog.
export const coverableByPacket = (status: OrgAuthorizationStatusValue): boolean =>
    status === 'none' || status === 'proposed';

// THE SIGNED-FORM SETTING SPEAKS; IT DOES NOT BLOCK.
//
// This was `!requireSignedForm || file !== null` - Submit disabled until a file was attached, matched by
// a server that refused the same case. Spencer, 2026-09-02: "We don't gate based on the upload... We just
// show the upload option and say 'you're required to upload a scanned copy of the signed forms' and just
// rely on their attest that they did it. If they don't actually upload them then the org can complain to
// them, as far as we're concerned on our end, the front desk attested that the patient agreed to them."
//
// THE COST OF THE OLD BEHAVIOUR WAS PAID BY THE PATIENT, who is standing at the desk having agreed while
// the scanner is busy and the form goes in the folder for tonight. The agreement could not be recorded at
// all, and the booking gate that depends on it kept refusing - preventing care over our own paperwork.
//
// KEPT AS A FUNCTION RATHER THAN DELETED, and the parameters kept with it. Its callers pass the org
// setting and the file, and a signature that still takes both is what lets the requirement come BACK as a
// warning or a follow-up without every call site being rewritten. Deleting it would also silently drop
// the `submitting` half of the disabled condition at the one call site that uses it.
export const canSubmitAuthorization = (_requireSignedForm: boolean, _file: File | null): boolean => true;

// WHAT THE CHECK-IN PANEL SAYS, AND IT IS THE SAME SAFEGUARD AS AUTHORIZATION_STATUS_LABELS ABOVE
// RATHER THAN A SECOND ONE.
//
// Found in a walk: the panel read "<patient> has not answered Consent to Treat" for a patient whose
// server status was 'declined' - measured at the wire - and then offered to record their agreement for
// them. The status row above was worded so a decision could not be mistaken for paperwork nobody did;
// the check-in panel is where a desk actually meets one, with the patient standing in front of them,
// and it threw that away because it derived its sentence from a BOOLEAN
// (shouldShowRecordAuthorizationAction) rather than from the status. A boolean cannot tell a blank
// from a refusal.
//
// THE IMPERATIVE IS WITHHELD ONCE THE PATIENT HAS ANSWERED, and that is the half doing the work.
// "Ask them to sign in and agree" is the correct instruction for an unanswered document and an
// instruction to overturn a decision for an answered one. The in-person capture link stays for an
// unanswered or withdrawn agreement; a decline is changed only by the patient.
export interface CheckInPanelCopy {
    heading: string;
    consequence: string;
    // The imperative, or null once the patient has answered or has no login to answer with.
    ask: string | null;
}

export const checkInPanelCopy = (
    status: OrgAuthorizationStatusValue,
    subject: string,
    documentName: string,
    hasLogin = true,
): CheckInPanelCopy => {
    if (status === 'declined') {
        return {
            heading: `${documentName} was declined for ${subject}`,
            consequence: 'They cannot be seen for care. This is an answer, not missing paperwork; only someone entitled to answer for them can change it.',
            ask: null,
        };
    }
    if (status === 'withdrawn') {
        return {
            heading: `${documentName} was withdrawn for ${subject}`,
            consequence: 'They cannot be seen for care. It was taken back, and only someone entitled to answer for them can give it again.',
            ask: null,
        };
    }
    return {
        heading: `${subject} has not answered ${documentName}`,
        consequence: 'They cannot be seen until all three agreements are answered.',
        // With no login there is nothing to sign in to, so recording it here is the only way through.
        ask: hasLogin ? 'Ask them to sign in and agree.' : null,
    };
};

/**
 * The file types the signed-form upload takes, and the sentence it refuses everything else with.
 *
 * THE LIST IS THE ONE THE DOCUMENTS UPLOAD ALREADY USES. This upload had no list at all, which put the
 * looser control on the more legally serious act: the Documents area accepts a PDF or a Word file, and
 * the surface that records the signed copy of a patient's consent accepted anything at all.
 *
 * IT GATES NOTHING, AND THAT IS UNCHANGED. The attestation is what the record relies on; the upload is
 * offered and never required in order to record an agreement. Refusing a `.zip` is not refusing to
 * record - the dialog still submits with no file whatsoever.
 *
 * The extension is checked as well as the MIME type on purpose: a browser reports `application/msword`
 * for a `.doc` and an empty string for the same file on some platforms, so trusting `type` alone
 * refuses valid documents on the machines least likely to be able to work around it.
 */
export const SIGNED_FORM_ACCEPT = 'application/pdf,.doc,.docx';

const SIGNED_FORM_MIME_TYPES = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

export const SIGNED_FORM_REJECTION = 'That file type cannot be attached. Upload a PDF or a Word document.';

export const isAcceptedSignedForm = (file: File): boolean =>
    SIGNED_FORM_MIME_TYPES.includes(file.type)
    || /\.(pdf|docx?)$/i.test(file.name);
