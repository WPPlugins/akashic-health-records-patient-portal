import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog.tsx';
import { Checkbox } from '../ui/checkbox.tsx';
import { Input } from '../ui/input.tsx';
import { Label } from '../ui/label.tsx';
import {
    useOrgAuthorizationServiceContext,
    type OrgAuthorizationAgreement,
    type OrgAuthorizationStatusValue,
} from '../../services/OrgAuthorizationService.tsx';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import AgreementText from '../OrgAuthorizationPrompt/AgreementText.tsx';
import { rememberAttestedStatus, attestedStatusStillSettling, subscribeAttested } from '../../utils/recentAttestations.ts';
import {
    AUTHORIZATION_STATUS_BADGE_CLASS,
    authorizationStatusLabel,
    canSubmitAuthorization,
    checkInPanelCopy,
    coverableByPacket,
    declinedGuidance,
    isAcceptedSignedForm,
    isDeclinedRefusal,
    shouldShowRecordAuthorizationAction,
    SIGNED_FORM_ACCEPT,
    SIGNED_FORM_REJECTION,
} from './recordAuthorizationDialog.helpers.ts';
import { relayServerFailure } from '../../utils/fetchFailureMessage';
import { RECORDS_INSTRUMENT, attestationClaim, getOrgRequireSignedFormFor, type ConsentInstrumentId } from '../../config/consentInstruments.ts';
import { ORG_AGREEMENT_ORDER, orgAgreementName } from '../OrgAgreements/orgAgreements';
import { formatDateForDisplay } from '../../lib/utils';
import { useAgreementAnswerNotice } from '../../hooks/useAgreementAnswerNotice';

interface RecordAuthorizationDialogProps {
    patientId: string;
    // Optional - used only for the dialog's copy ("Record authorization for {patientName}"). Falls
    // back to a generic "the patient" when omitted so callers aren't forced to resolve a name.
    patientName?: string;
    /**
 * - fires when an authorization is actually RECORDED, with the resulting status.
 *
 * Added so the receptionist's booking flow can re-open once the desk has captured it: that flow now
 * refuses to book a first appointment for an unauthorized organization, and without this it could not
 * tell that the thing it is waiting for had just happened.
 *
 * ADDITIVE AND OPTIONAL, deliberately - the two existing call sites are unchanged and this component
 * remains the ONE in-office capture mechanism. The alternative was calling `attest` directly from the
 * booking dialog, which is the "second consent mechanism" that card explicitly forbids.
 */
    onRecorded?: (status: OrgAuthorizationStatusValue) => void;
    /**
     * HOW LOUDLY THIS OFFERS ITSELF. `row` is the original: a bordered status row with a peer-weight
     * button. `fallback` draws the same capture as a quiet second line under whatever asked first.
     *
     * Spencer, 2026-09-01, narrowing a path that already shipped: attestation is for a patient
     * "physically in the office" who "can't log into our system (incapacitated/elderly/etc) or someone
     * that just refuses to use the portal", and "should really only be done in person at checkin time".
     *
     * THE WEIGHT IS DOING REAL WORK, which is why this is a presentation prop rather than a class
     * name passed in: a desk under pressure reaches for whichever control looks like the answer. Where
     * the patient can be asked to answer for themselves, that has to be the loud thing and this has to
     * be the quiet one. They must never be drawn as peers.
     */
    presentation?: 'row' | 'fallback';
    /**
     * WHICH OF THE THREE DOCUMENTS THIS ROW IS ABOUT.
     *
     * DEFAULTS TO THE HIPAA AUTHORIZATION, and that default is a compatibility choice rather than a
     * preference: it is the instrument whose BEHAVIOUR the old welded "Authorization to Treat" actually
     * had - an unsigned authorization meant the practice could not see the record, which answers access,
     * on an object whose name said treatment. Every call site that names nothing keeps doing exactly
     * what it did before the split.
     *
     * Check-in passes all three, one row each, because that is the flow Spencer specified as a
     * bundle. Do not make this required: five other call sites are single-document surfaces and
     * making them choose would force each one to decide a question it was never asking.
     */
    instrument?: ConsentInstrumentId;
    /** Whether the patient has a portal login. Only `false` changes the check-in panel's wording. */
    patientHasLogin?: boolean;
    /**
     * What a row shows while its status is read. A page listing the three documents together passes `show`, so
     * each is named and checking rather than missing; a single row elsewhere stays quiet, its default.
     */
    whileReading?: 'quiet' | 'show';
    /** A surface that keeps its rows current passes a number it advances; each advance reads the status again quietly. */
    reread?: number;
}

// Phase 2 (clinical-authorization gate), client Task 11 - the STAFF-facing surface: a status row
// on the receptionist patient workspace (Profile tab) plus an in-office "Record authorization"
// attest flow, for patients who can't/won't complete the portal-side agreement themselves
// (OrgAuthorizationPrompt.tsx, Task 9) or the self-booking inline agreement
// (SelfBookingAuthorization.tsx, Task 10). One combined component (status row + its own dialog),
// mirroring both of those in shape: fetch getStatus() on mount, refresh local state from the
// attest response instead of a full refetch.
//
// Grounding (task-11-report.md): NO staff-readable list of a patient's full-proxy RelatedPersons
// exists client-side today - RelatedPersonAuthorityService.getAuthorities() is self-scoped to the
// CALLER-patient's own token ("Self-scoped server-side to the caller-patient (via the trusted
// token)"), not usable by a staff caller reading a DIFFERENT patient's grants. So the grantor
// selector described in spec §7 (patient default / a full-proxy RP) is deferred - this always
// attests on behalf of the patient; grantorRelatedPersonId is never sent. Follow-on: once a
// staff-readable full-proxy-RelatedPerson-list endpoint exists, add the selector here.
//
// The witness is NOT a client field - the server derives `attestedBy` from the logged-in
// practitioner's own auth context (see AttestParams in OrgAuthorizationService.tsx).
const RecordAuthorizationDialog = ({
    patientId,
    patientName,
    onRecorded,
    presentation = 'row',
    instrument = RECORDS_INSTRUMENT,
    patientHasLogin,
    whileReading = 'quiet',
    reread,
}: RecordAuthorizationDialogProps) => {
    const { getStatus, getAgreement, attest, uploadSignedForm } = useOrgAuthorizationServiceContext();
    const { wpOrganization } = useAuthServiceContext();

    // 'loading' is a local sentinel (not an OrgAuthorizationStatusValue) so the row renders nothing
    // during the initial fetch instead of flashing an incorrect status.
    // 'unreadable' is a failed read, kept apart so it never renders as an unanswered agreement.
    const [status, setStatus] = useState<'loading' | 'unreadable' | OrgAuthorizationStatusValue>('loading');
    const [readAttempt, setReadAttempt] = useState(0);
    const [answeredAt, setAnsweredAt] = useState<string | undefined>();
    const [agreedVersion, setAgreedVersion] = useState<number | undefined>();
    const [dialogOpen, setDialogOpen] = useState(false);
    const [agreement, setAgreement] = useState<OrgAuthorizationAgreement | null>(null);
    const [agreementError, setAgreementError] = useState<string | null>(null);
    const [file, setFile] = useState<File | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    // ONE SIGNED PACKET, MARKED FOR EACH AGREEMENT IT COVERS. A combined packet is acceptable once it is
    // marked for every agreement it includes. The scan is uploaded once and every agreement ticked here
    // is attested against that same document, each in its own call, so the marking stays per agreement.
    // `packetCandidates` holds the other agreements nobody has answered yet.
    const [packetCandidates, setPacketCandidates] = useState<ConsentInstrumentId[]>([]);
    const [alsoCovers, setAlsoCovers] = useState<ConsentInstrumentId[]>([]);
    // Kept across a retry, so a failure part-way neither uploads the scan twice nor records an
    // agreement twice.
    const [packetDocumentId, setPacketDocumentId] = useState<string | undefined>();
    const [recordedHere, setRecordedHere] = useState<ConsentInstrumentId[]>([]);
    // One id per opening of the dialog: a retry repeats it, so the server can tell finishing this
    // attestation from recording a new one.
    const [attestationId, setAttestationId] = useState(() => crypto.randomUUID());
    // An answer given anywhere may have changed this row: until its own read lands it says Checking and offers nothing.
    const [checking, setChecking] = useState(false);
    const [rereads, setRereads] = useState(0);
    const readFor = useRef('');

    // Which read is newest, and how many answers were recorded here since: a read answers only if nothing newer has.
    const latestRead = useRef(0);
    const localAnswers = useRef(0);
    // Which opening of the capture may still read and write. It only counts up, so a capture closed, unmounted or
    // moved to another patient, document or practice is never revived when the old scope comes back.
    const captureOwner = useRef(0);
    const practice = wpOrganization.current?.id;
    useEffect(() => {
        captureOwner.current += 1;
        setDialogOpen(false);
        setSubmitting(false);
        return () => { captureOwner.current += 1; };
    }, [patientId, instrument, practice]);

    // An agreement recorded from a sibling row's packet stops reading as outstanding here.
    useEffect(() => subscribeAttested((attestedPatient, attestedInstrument, attestedStatus, attestedOrganization) => {
        if (attestedPatient !== patientId || attestedInstrument !== instrument) return;
        // Another practice's answer is not this row's, however late it arrives.
        if (attestedOrganization !== wpOrganization.current?.id) return;
        localAnswers.current += 1;
        setStatus(attestedStatus);
        setChecking(false);
    }), [patientId, instrument]);

    // A row its surface keeps current is read again by that surface's one timer on return, not by its own listener.
    useAgreementAnswerNotice(
        { patientId, instrument, practiceId: () => wpOrganization.current?.id },
        () => { setChecking(true); setRereads((count) => count + 1); },
        reread === undefined ? () => setRereads((count) => count + 1) : undefined,
    );

    useEffect(() => {
        let cancelled = false;
        const read = ++latestRead.current;
        const answersBefore = localAnswers.current;
        const organization = wpOrganization.current?.id;
        // Another patient, document or practice never shows the answer read for the one before.
        const owner = `${patientId}|${instrument}|${organization ?? ''}`;
        if (readFor.current && readFor.current !== owner) { setStatus('loading'); setChecking(false); }
        readFor.current = owner;
        // Answers only for the patient, row and practice it was asked for, if no newer read or recorded answer came first.
        const stillAnswers = () => !cancelled && read === latestRead.current && answersBefore === localAnswers.current
            && wpOrganization.current?.id === organization;
        (async () => {
            try {
                // ONE DOCUMENT PER ROW, and WHICH one is the caller's to say. Check-in renders three of
                // these; every other call site names nothing and gets the HIPAA Authorization, which is
                // the instrument whose BEHAVIOUR the old welded "Authorization to Treat" actually had.
                // THE DATE WAS ALWAYS ON THE WIRE AND THIS DESTRUCTURE THREW IT AWAY.
                //
                // The response is `{ status, answeredAt? }` and only the status was read, so a settled
                // instrument rendered the bare word Authorized: no date, nothing to open, nothing to
                // tell one attestation from another. The patient's own portal has shown these three
                // instruments WITH their dates the whole time, so the chart was the thinner account of
                // the same fact.
                //
                // AND THE VERSION TRAVELS WITH IT NOW. This used to say the route deliberately did
                // not answer which version was agreed, and that was true of it: the pinned version sits
                // on the Consent and the read returned only the status and the date, so the one thing a
                // row could have shown was the wording in force today - sound in every part and false
                // as a record. The status read returns `agreedVersion` off the uri the Consent pinned.
                const { status: fetched, answeredAt: at, agreedVersion: version } = await getStatus(patientId, undefined, instrument);
                // A 'none' taken inside the index-lag window after OUR OWN attest is not an answer
                // about this patient, it is the search index being behind. Replay the 200 we hold.
                const settling = fetched === 'none' ? attestedStatusStillSettling(patientId, instrument, organization) : undefined;
                if (stillAnswers()) { setStatus(settling ?? fetched); setAnsweredAt(at); setAgreedVersion(version); setChecking(false); }
            } catch (err) {
                console.error('Failed to load org-authorization status:', err);
                // Not 'none': offering capture here would invite an attestation over an answer the
                // patient may already have given.
                if (stillAnswers()) { setStatus('unreadable'); setChecking(false); }
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [getStatus, patientId, instrument, readAttempt, reread, rereads, wpOrganization]);

    // The requirement for THE DOCUMENT THIS DIALOG RECORDS, not one org-wide answer - the server gate
    // it mirrors is per-instrument, and a client gate reading a different setting than the server would
    // either block a submit the server would accept or wave through one it will refuse.
    const requireSignedForm = getOrgRequireSignedFormFor(wpOrganization.current, instrument);

    const openDialog = () => {
        const opening = ++captureOwner.current;
        const stillOpen = () => opening === captureOwner.current;
        setDialogOpen(true);
        setAttestationId(crypto.randomUUID());
        setFile(null);
        setSubmitError(null);
        setAlsoCovers([]);
        setPacketCandidates([]);
        setPacketDocumentId(undefined);
        setRecordedHere([]);
        // Read fresh on every open: an agreement answered since the page loaded must not be offered.
        // One that cannot be read is left out rather than guessed at.
        const origin = wpOrganization.current?.id;
        void (async () => {
            const others = ORG_AGREEMENT_ORDER.filter((other) => other !== instrument);
            const open = await Promise.all(others.map(async (other) => {
                try {
                    const { status: fetched } = await getStatus(patientId, undefined, other);
                    const settled = fetched === 'none' ? attestedStatusStillSettling(patientId, other, origin) : undefined;
                    return coverableByPacket(settled ?? fetched) ? other : null;
                } catch {
                    return null;
                }
            }));
            if (stillOpen()) setPacketCandidates(open.filter((other): other is ConsentInstrumentId => other !== null));
        })();
        if (!agreement) {
            setAgreementError(null);
            void (async () => {
                try {
                    const fetched = await getAgreement(undefined, instrument);
                    if (stillOpen()) setAgreement(fetched);
                } catch (err) {
                    console.error('Failed to load org-authorization agreement:', err);
                    if (stillOpen()) setAgreementError('Could not load the agreement. Try again.');
                }
            })();
        }
    };

    const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
        const chosen = event.target.files?.[0] ?? null;

        // THE ACCEPT ATTRIBUTE IS A HINT, NOT A CHECK - every file picker offers "All files" beside it,
        // so a type this surface cannot use still arrives here. It is refused with a sentence naming
        // what IS accepted, because a control that silently drops the file leaves the desk believing the
        // signed form is attached when nothing is.
        //
        // The list is the one the Documents upload already uses. This upload had NO list at all, which
        // put the looser control on the more legally serious act: this is the surface that records the
        // signed copy of a document a patient's care depends on.
        //
        // IT STILL GATES NOTHING. Spencer's ruling stands - the attestation is what is relied on, and
        // the upload is offered and never required in order to record the agreement. Refusing a .zip is
        // not the same as refusing to record: the dialog submits with no file at all, exactly as before.
        if (chosen && !isAcceptedSignedForm(chosen)) {
            setFile(null);
            setFileError(SIGNED_FORM_REJECTION);
            event.target.value = '';
            return;
        }

        setFileError(null);
        setFile(chosen);
    };

    const handleSubmit = async () => {
        if (!agreement) return;
        if (!canSubmitAuthorization(requireSignedForm, file)) return;

        setSubmitting(true);
        setSubmitError(null);
        // The packet marks only count with a scan behind them.
        const covered = file || packetDocumentId ? alsoCovers : [];
        const recorded = [...recordedHere];
        const skipped: ConsentInstrumentId[] = [];
        // Every answer this send learns belongs to the practice it was sent at, whatever is open when it returns.
        const origin = wpOrganization.current?.id;
        // Every read and write after the first wait goes ahead only while this opening still owns the capture.
        const owner = captureOwner.current;
        const owns = () => owner === captureOwner.current && wpOrganization.current?.id === origin;
        let current: ConsentInstrumentId = instrument;
        let ownStatus: OrgAuthorizationStatusValue | undefined;
        try {
            // Answered elsewhere since this opened: the fresh answer is shown and nothing is written over it.
            if (!recorded.includes(instrument)) {
                const fresh = await getStatus(patientId, undefined, instrument).catch(() => undefined);
                if (!owns()) return;
                if (!fresh) {
                    setSubmitError('This agreement could not be checked just now, so nothing was recorded. Please try again.');
                    return;
                }
                const now = (fresh.status === 'none' ? attestedStatusStillSettling(patientId, instrument, origin) : undefined) ?? fresh.status;
                if (!shouldShowRecordAuthorizationAction(now)) {
                    localAnswers.current += 1;
                    setStatus(now);
                    setAnsweredAt(fresh.answeredAt);
                    setAgreedVersion(fresh.agreedVersion);
                    setChecking(false);
                    setSubmitError(`${orgAgreementName(instrument)} was answered elsewhere while this was open (${authorizationStatusLabel(now, instrument)}), so nothing was recorded.`);
                    return;
                }
            }
            const documentReferenceId = packetDocumentId ?? (file ? await uploadSignedForm(patientId, file) : undefined);
            if (!owns()) return;
            setPacketDocumentId(documentReferenceId);
            if (!recorded.includes(instrument)) {
                const { status: newStatus } = await attest({
                    patientId,
                    ...(documentReferenceId ? { documentReferenceId } : {}),
                    agreedVersion: agreement.version,
                    // The same document this dialog read its status and its text from.
                    instrument: instrument,
                    attestationId,
                });
                rememberAttestedStatus(patientId, instrument, newStatus, origin);
                if (!owns()) return;
                setStatus(newStatus);
                ownStatus = newStatus;
                recorded.push(instrument);
                setRecordedHere([...recorded]);
            }
            // Each marked agreement is its own attestation against the same scan, at its own current
            // wording, so the record says per agreement what the packet was taken to cover.
            for (const other of covered) {
                if (recorded.includes(other)) continue;
                current = other;
                const otherNow = await getStatus(patientId, undefined, other).then(
                    ({ status: fetched }) => (fetched === 'none' ? attestedStatusStillSettling(patientId, other, origin) : undefined) ?? fetched,
                    () => undefined,
                );
                if (!owns()) return;
                if (!otherNow || !coverableByPacket(otherNow)) {
                    skipped.push(other);
                    continue;
                }
                const otherAgreement = await getAgreement(undefined, other);
                if (!owns()) return;
                const { status: otherStatus } = await attest({
                    patientId,
                    documentReferenceId,
                    agreedVersion: otherAgreement.version,
                    instrument: other,
                    attestationId,
                });
                rememberAttestedStatus(patientId, other, otherStatus, origin);
                if (!owns()) return;
                recorded.push(other);
                setRecordedHere([...recorded]);
            }
            if (skipped.length) {
                setSubmitError(`Recorded ${recorded.map(orgAgreementName).join(' and ')}. ${skipped.map(orgAgreementName).join(' and ')} was not recorded: it was answered elsewhere or could not be checked.`);
                if (ownStatus) onRecorded?.(ownStatus);
                return;
            }
            setDialogOpen(false);
            //: told AFTER the write succeeded, never on opening the dialog - a booking flow that
            // unblocked on intent rather than on the recorded answer would be the gate not existing.
            onRecorded?.(ownStatus ?? status as OrgAuthorizationStatusValue);
        } catch (err) {
            console.error('Failed to record org authorization:', err);
            // The patient declined after this dialog opened; the row now says so, and keeps saying so while the index lags.
            if (isDeclinedRefusal(err) && current === instrument) rememberAttestedStatus(patientId, instrument, 'declined', origin);
            if (!owns()) return;
            const reason = relayServerFailure(err, 'Please try again.');
            // A part-way failure says exactly which agreements are on record and which is not, and
            // Record it again finishes only what is left.
            setSubmitError(recorded.length
                ? `Recorded ${recorded.map(orgAgreementName).join(' and ')}. ${orgAgreementName(current)} was not recorded: ${reason}`
                : relayServerFailure(err, 'Failed to record authorization. Please try again.'));
            if (ownStatus) onRecorded?.(ownStatus);
        } finally {
            if (owns()) setSubmitting(false);
        }
    };

    const canSubmit = canSubmitAuthorization(requireSignedForm, file);
    const subject = patientName || 'the patient';
    const orgName = wpOrganization.current?.name || 'this organization';
    // WHICH DOCUMENT THIS ROW IS. Check-in renders three of these, and a desk that cannot tell them
    // apart is a desk recording a legal attestation against whichever one it happened to open.
    const documentName = orgAgreementName(instrument);
    const coveredNow = file || packetDocumentId ? alsoCovers : [];
    // A row whose answer is being read again, or could not be read, records nothing until its own read says it may.
    const unchecked = checking || status === 'loading' || status === 'unreadable';

    const captureDialog = (
        // The X and Escape wait for a save in flight, so a closed dialog never hides whether it was recorded.
        <Dialog open={dialogOpen} onOpenChange={(open) => { if (!submitting) setDialogOpen(open); }}>
            <DialogContent className="max-w-[560px]" data-testid="record-authorization-dialog">
                <DialogHeader>
                    <DialogTitle>Record {subject}&rsquo;s {documentName}</DialogTitle>
                    <DialogDescription>
                        Record that {subject} answered <b>{documentName}</b> for {orgName}, captured in
                        office. {coveredNow.length
                            ? <>The signed packet also records {coveredNow.map((other, index) => (
                                <span key={other}>{index > 0 && ' and '}<b>{orgAgreementName(other)}</b></span>
                            ))}, and nothing else.</>
                            : 'This records that one document and no other.'}
                    </DialogDescription>
                </DialogHeader>

                {/* ⚠️ THE WARNING IS INSIDE THE DIALOG, ABOVE THE CONTROL THAT DOES IT — not a hint on the
                    surface that opens it. An attestation for a patient who was not present produces a
                    legally attested consent nobody gave, and it looks identical to a real one
                    afterwards, so the failure only surfaces when somebody disputes it. This is the last
                    moment it can still be read. */}
                <p
                    className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-ink"
                    data-testid="record-authorization-presence-warning"
                >
                    {/* THE CLAIM FOLLOWS THE DOCUMENT. This said "that this patient agreed" for all
                        three - right for the two grants, and wrong for the privacy notice, which is an
                        acknowledgement: what is recorded there is that the patient WAS TOLD. Attesting
                        it as a grant records something a patient cannot meaningfully give, on the one
                        document whose whole distinction is that it is not one. */}
                    You are recording, on the record, {attestationClaim(instrument)}. Only do this{' '}
                    <b>with them in front of you</b>.
                </p>

                {agreement && <AgreementText text={agreement.text} />}
                {agreementError && <p className="text-destructive text-xs">{agreementError}</p>}

                <div className="space-y-1">
                    <Label htmlFor="record-authorization-signed-form">
                        Signed form{requireSignedForm ? ' (required)' : ' (optional)'}
                    </Label>
                    <Input
                        id="record-authorization-signed-form"
                        type="file"
                        accept={SIGNED_FORM_ACCEPT}
                        onChange={handleFileChange}
                        // Locked once the scan is uploaded: a retry records against that document, so
                        // choosing another file here would attach a scan nothing points at.
                        disabled={submitting || Boolean(packetDocumentId)}
                    />
                    {file && (
                        <p className="text-xs text-muted-foreground" data-testid="record-authorization-signed-form-name">
                            {packetDocumentId ? `${file.name} (uploaded; the rest are recorded against it)` : file.name}
                        </p>
                    )}
                    {fileError && (
                        <p className="text-destructive text-xs" data-testid="record-authorization-signed-form-error">
                            {fileError}
                        </p>
                    )}
                    {/* THE REQUIREMENT IS STATED NOW THAT NOTHING ENFORCES IT.
                        Submit no longer waits for a file, and neither does the server - the attestation
                        is what we rely on. But the org set this requirement and it is still real, so it
                        has to be SAID rather than left as a parenthetical on a label somebody scanning
                        the dialog will not read. Spencer: "just show the upload option and say you're
                        required to upload a scanned copy of the signed forms".
                        ⛔ Only when the setting is on. With it off, nothing here claims anything is
                        required, and that path is untouched. */}
                    {requireSignedForm && (
                        <p className="text-xs text-muted-foreground" data-testid="record-authorization-signed-form-required">
                            This practice requires a scanned copy of the signed forms to be uploaded. You
                            can record the agreement now and attach it afterwards.
                        </p>
                    )}
                </div>

                {(file || packetDocumentId) && packetCandidates.length > 0 && (
                    <fieldset className="space-y-2" data-testid="record-authorization-packet-covers">
                        <legend className="text-sm font-medium">This signed packet also covers</legend>
                        {packetCandidates.map((other) => (
                            <div key={other} className="flex items-center gap-2">
                                <Checkbox
                                    id={`record-authorization-covers-${other}`}
                                    checked={alsoCovers.includes(other)}
                                    disabled={submitting || recordedHere.includes(other)}
                                    onCheckedChange={(checked) => setAlsoCovers((current) => (
                                        checked === true ? [...current, other] : current.filter((id) => id !== other)
                                    ))}
                                />
                                <Label htmlFor={`record-authorization-covers-${other}`}>{orgAgreementName(other)}</Label>
                            </div>
                        ))}
                        <p className="ak-field-help">
                            Tick only what the packet includes. Each one is recorded against this one scan.
                        </p>
                    </fieldset>
                )}

                {submitError && <p className="text-destructive text-xs">{submitError}</p>}
                {status === 'unreadable' && !checking && !submitting && (
                    <p className="text-destructive text-xs" data-testid="record-authorization-unchecked">
                        {documentName} could not be checked just now, so it cannot be recorded until it is.{' '}
                        <button
                            type="button"
                            className="underline underline-offset-2"
                            onClick={() => { setChecking(true); setReadAttempt((attempt) => attempt + 1); }}
                        >
                            Check again
                        </button>
                    </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                    <button
                        type="button"
                        className="btn btn-green"
                        onClick={() => void handleSubmit()}
                        disabled={submitting || !agreement || !canSubmit || unchecked}
                    >
                        {submitting && <Loader2 className="size-4 animate-spin" />}
                        {submitting ? 'Saving…' : 'Record it'}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );

    // An open capture outlives a row that is reading or could not read: the draft and the chosen file stay.
    const openCapture = dialogOpen ? captureDialog : null;

    if (status === 'loading' || (checking && !dialogOpen)) {
        // The desk lists the three agreements together, and a row still reading must not look like one that is not there.
        if (presentation !== 'fallback') {
            if (whileReading !== 'show' && status === 'loading') return openCapture;
            // The row frame the answered row uses, naming its document; no badge or act until its own answer is read.
            return (
                <div
                    className="flex items-center gap-2 rounded border border-border bg-muted px-3 py-2 text-sm"
                    role="status"
                    data-testid="org-authorization-status-loading"
                >
                    {openCapture}
                    <span className="truncate font-medium">{orgAgreementName(instrument)}</span>
                    <span className="shrink-0 text-xs text-secondary">Checking…</span>
                </div>
            );
        }
        return (
            <div className="flex items-center gap-2 px-3 py-2 text-sm" role="status" data-testid="org-authorization-status-loading">
                {openCapture}
                <span className="font-medium">{orgAgreementName(instrument)}</span>
                <span className="text-xs text-secondary">Checking…</span>
            </div>
        );
    }

    if (status === 'unreadable') {
        return (
            <div
                className="flex items-center justify-between gap-2 rounded border border-gray-200 bg-gray-50 px-3 py-2"
                data-testid="org-authorization-status-unreadable"
            >
                <div className="flex min-w-0 items-center gap-2 text-sm">
                    <ShieldAlert size={16} className="shrink-0" />
                    <span className="truncate font-medium">{orgAgreementName(instrument)}</span>
                    <span className="shrink-0 text-xs text-secondary">Could not load this agreement.</span>
                </div>
                <button
                    type="button"
                    className="btn btn-blue-ghost-sm"
                    onClick={() => { setStatus('loading'); setReadAttempt((attempt) => attempt + 1); }}
                >
                    Retry
                </button>
                {openCapture}
            </div>
        );
    }

    const label = authorizationStatusLabel(status, instrument);
    const badgeClass = AUTHORIZATION_STATUS_BADGE_CLASS[status];
    const showAction = shouldShowRecordAuthorizationAction(status);

    /* THE ASK, THEN THE FALLBACK - AND THE ORDER IS FIXED HERE RATHER THAN AT THE CALL SITE.
       Both lines are rendered by this component on purpose: a caller that had to supply the loud half
       itself could supply it wrong, or omit it, and the attestation would be alone on the screen again
       as the only thing that looks like an answer. Keeping them together makes "the ask is primary"
       true by construction.

       The capture panel is rendered only where something is actually outstanding - with nothing to
       capture there is no fallback to offer, and a line explaining a path nobody needs is noise on the
       busiest screen at the desk.

       BUT AN ANSWERED DOCUMENT NO LONGER RENDERS NOTHING. It used to return null, and with all three
       answered that left the section a heading with nothing under it: at the desk, "all three are in
       place" and "we could not load them" looked identical, on the screen where somebody is deciding
       whether care proceeds. That is the empty-data failure with its polarity flipped - the data is
       present and good and the screen still says nothing.

       An answered document falls through to the settled status row below, which is the SAME row the
       patient's own record already draws for these three. Reused rather than drawn again: one rendering
       of "which instrument, and what is its state" is what keeps the desk and the record from telling
       a patient two different stories, and the row already names its instrument and carries no action
       once there is nothing to record.

       THE WEIGHT IS STILL RIGHT, which was the original reason for returning null. A patient owing
       one of three now shows ONE amber capture panel and two quiet grey lines - not three panels with
       two saying "done". The loud half stays loud and the settled half stays settled. */
    if (presentation === 'fallback' && (showAction || status === 'declined')) {
        /* THE PANEL READS THE STATUS, NOT A BOOLEAN. It used to derive all three of its sentences
           from `showAction`, so a patient who DECLINED was described as one who "has not answered" -
           and then offered the capture link, which is the desk being invited to overturn a decision it
           was never told about. `showAction` is true for four different states and cannot tell a blank
           from a refusal. */
        const copy = checkInPanelCopy(status, subject, documentName, patientHasLogin !== false);
        return (
            <div
                className="rounded-md border border-amber-300 bg-amber-50 p-3"
                data-testid="org-authorization-checkin-panel"
            >
                <p className="text-sm font-semibold text-amber-ink">
                    {copy.heading}
                </p>
                <p className="mt-1 text-sm text-amber-ink">
                    {copy.consequence}
                </p>
                {/* ⚠️ THE PRIMARY IS A SENTENCE, NOT A BUTTON, AND THAT IS A DEFICIT RATHER THAN A CHOICE.
                    The deck draws "Ask them to sign in and agree" as a filled primary control. Nothing in
                    the product performs that action for ONE patient: `PatientPortalInviteService` starts a
                    practice-wide invitation run paced over days, which is emphatically not what this
                    button would mean. ⛔ Wiring it there would fire a campaign at the whole panel from a
                    check-in screen. Recorded on the card rather than invented here.
                    AND IT IS ABSENT ONCE THE PATIENT HAS ANSWERED - telling a desk to go and get a yes
                    from somebody who already said no is the one instruction this screen must not give. */}
                {copy.ask && <p className="mt-2 text-sm font-medium text-amber-ink">{copy.ask}</p>}
                {status === 'declined' ? (
                <p className="mt-2 text-xs leading-snug text-amber-ink" data-testid="org-authorization-declined-note">
                    {declinedGuidance(subject)}
                </p>
                ) : (
                <p className="mt-2 text-xs leading-snug text-amber-ink" data-testid="org-authorization-fallback">
                    {patientHasLogin === false
                        ? <>They have <b>no portal login</b>, so with them here —{' '}</>
                        : <>If they <b>cannot</b> use the portal or <b>refuse</b> to —{' '}</>}
                    <button type="button" className="underline underline-offset-2" onClick={openDialog}>
                        record their agreement for them
                    </button>
                </p>
                )}
                {captureDialog}
            </div>
        );
    }

    return (
        <div
            className="flex flex-wrap items-center justify-between gap-2 rounded border border-gray-200 bg-gray-50 px-3 py-2"
            data-testid="org-authorization-status-row"
        >
            {/* THE ROW NAMES ITS INSTRUMENT, because three rows that do not are three identical rows.
                A patient's record carries all three of these one under another, and until this line
                they read "Not authorized / Record authorization" three times with nothing saying which
                document each governs - so the desk had to open each dialog to find out which one it
                was about to attest to. That is a legal act performed with the patient in the room, and
                it now matters more than it did: the booking gate refuses until an answer is on record,
                so this row is where a desk goes to put one there.

                The name comes from `orgAgreementName`, the one lookup every other surface reads, and
                not from a literal here. The same instrument had already picked up three different names
                across the booking flow, the admin editor and the attestation, and a legal instrument
                named three ways is three documents to anyone reading the evidence later. */}
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                {status === 'active' ? <ShieldCheck size={16} className="shrink-0" /> : <ShieldAlert size={16} className="shrink-0" />}
                <span className="truncate font-medium" data-testid="org-authorization-instrument-name">
                    {orgAgreementName(instrument)}
                </span>
                <span className={`min-w-0 rounded-full px-2 py-0.5 text-xs font-medium ${badgeClass}`}>{label}</span>
                {/* Only when there is one. A `proposed` row carries the date the question was RAISED
                    rather than an answer, and a patient with nothing on record has no date at all, so
                    the absence is meaningful and is left silent rather than filled with a dash. */}
                {answeredAt && (
                    <span className="shrink-0 text-xs text-secondary" data-testid="org-authorization-answered-at">
                        {formatDateForDisplay(answeredAt)}
                    </span>
                )}
                {/* THE WORDING THE ANSWER WAS GIVEN AGAINST, and only where an answer exists. A
                    `proposed` row has nobody's agreement behind it, so its pinned version is what the
                    question presumes rather than what anybody read, and printing it would state as
                    agreed something nobody has answered.

                    An absence stays silent: the server returns no version rather than substituting the
                    one in force now, and a dash in its place would read as a version that is missing
                    rather than one that could not be read. */}
                {agreedVersion !== undefined && status !== 'proposed' && status !== 'none' && (
                    <span className="shrink-0 text-xs text-secondary" data-testid="org-authorization-agreed-version">
                        {agreedVersion < 0 ? `Akashic wording v${-agreedVersion}` : `v${agreedVersion}`}
                    </span>
                )}
            </div>

            {showAction && (
                <button type="button" className="btn btn-blue btn-sm" onClick={openDialog}>
                    Record authorization
                </button>
            )}
            {status === 'declined' && (
                // The note takes its own line under the status, so it never runs into the date beside it.
                <span className="min-w-0 basis-full text-xs text-secondary" data-testid="org-authorization-declined-note">
                    {declinedGuidance(subject)}
                </span>
            )}

            {captureDialog}
        </div>
    );
};

export default RecordAuthorizationDialog;
