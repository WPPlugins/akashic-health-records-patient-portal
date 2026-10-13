import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TriangleAlert, UserPlus, KeyRound, Users } from 'lucide-react';
import { toast } from 'sonner';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '../../../components/ui/dialog';
import { Button } from '../../../components/ui/button';
import { Input } from '../../../components/ui/input';
import { Label } from '../../../components/ui/label';
// Imported DIRECTLY, not through the services barrel. The barrel pulls the whole service graph into
// any type-check or render of this file (the 2.1GB tsc problem this repo knows well); a direct import
// keeps this component testable on its own, which is the difference between the logic here being
// covered and being build-gated like the page it mounts into.
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '../../../components/ui/select';
import { useDependentService, type CoGuardianRelationship } from '../../../services/DependentService.tsx';
import { calculateAge } from '../../../utils/dateUtils';
import { HttpError } from '../../../services/HttpService.tsx';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';

// - the minimal parent-facing client.
//
// The server has been deployed and complete to spec since 2026-07-31, but nothing called it: three live
// endpoints with no way in, so the whole minor-child lifecycle was unreachable from the UI. This is the
// "server-first with MINIMAL client" the design asked for - two dialogs, no orchestration.

// A refusal reads as one, never as the gateway raw denial.
const errorText = (error: unknown, fallback: string): string => relayServerFailure(error, fallback);

/** A fresh standing check: only a read that answered may say allowed or denied; a failed one is unknown. */
export type GuardianStanding = 'allowed' | 'denied' | 'unknown';

/** What a guardian-only form needs from the page that offers it: a fresh check that the caller still may. */
export interface GuardianOnlyScope {
    /** Confirmed only by a fresh read for this send; denied or unknown sends nothing. */
    confirmEligible?: (signal: AbortSignal) => Promise<GuardianStanding>;
    /** A settled answer the page keeps for this viewer and person after the form itself is gone. */
    onSettled?: (text: string) => void;
}

const NO_LONGER = (childName: string) => `You can no longer do this for ${childName}. Nothing was sent.`;
// Unknown standing is not a denial: nothing is sent, and the form keeps what was entered for another try.
const UNCHECKED = (childName: string) => `We could not check that you can still do this for ${childName}. Nothing was sent; your details are kept, so try again.`;

/** How long a guardian-only send may spend checking standing and preparing before it gives up, sending nothing. */
export const GUARDIAN_SEND_DEADLINE_MS = 20_000;

const TOO_LONG = 'This could not be checked in time. Nothing was sent; try again.';

type OpeningOwner = { signal: AbortSignal; isCurrent: () => boolean };

// One opening of a guardian-only form owns its send. Closing it, another child, unmounting or another viewer
// retires that send at once; the child is compared as rendered, before any effect runs.
const useOwnedOpening = (childPatientId: string) => {
    const lifetime = useRef({ child: childPatientId, controller: new AbortController() });
    const shownChild = useRef(childPatientId);
    shownChild.current = childPatientId;
    const retire = () => {
        lifetime.current.controller.abort();
        lifetime.current = { child: shownChild.current, controller: new AbortController() };
    };
    useEffect(() => {
        const stop = onViewerChange(retire);
        return () => { stop(); retire(); };
    }, [childPatientId]);
    return {
        retire,
        owner: (): OpeningOwner => {
            if (lifetime.current.child !== shownChild.current) retire();
            const held = lifetime.current;
            return { signal: held.controller.signal, isCurrent: () => lifetime.current === held && held.child === shownChild.current && !held.controller.signal.aborted };
        },
    };
};

// One send of a guardian-only form: it belongs to the opening, child and viewer it began under, is checked again
// within a deadline just before it leaves, and publishes nothing once retired. A server refusal for the same viewer
// still reaches the page, which keeps it beside the person after the form is gone.
const ownedGuardianSend = async <T,>(
    scope: GuardianOnlyScope,
    childName: string,
    owner: OpeningOwner,
    send: (transport: { admit: () => void; signal: AbortSignal }) => Promise<T>,
): Promise<{ kind: 'sent'; value: T } | { kind: 'settled' | 'expired' | 'unknown'; text: string } | { kind: 'failed'; error: unknown } | { kind: 'retired' }> => {
    const controller = new AbortController();
    const sentFor = viewerEpoch();
    const sameViewer = () => viewerEpoch() === sentFor;
    const ours = () => owner.isCurrent() && sameViewer() && !controller.signal.aborted;
    const leave = () => controller.abort();
    owner.signal.addEventListener('abort', leave);
    const stop = onViewerChange(leave);
    let expired = false;
    let admitted = 0;
    const deadlineAt = Date.now() + GUARDIAN_SEND_DEADLINE_MS;
    const timer = setTimeout(() => { if (admitted < 2) { expired = true; controller.abort(); } }, GUARDIAN_SEND_DEADLINE_MS);
    const ended = () => (expired && owner.isCurrent() && sameViewer() ? { kind: 'expired' as const, text: TOO_LONG } : { kind: 'retired' as const });
    try {
        // A confirmation still out when the send is retired or overdue is not waited for.
        const retired = new Promise<GuardianStanding>((resolve) => controller.signal.addEventListener('abort', () => resolve('unknown'), { once: true }));
        const standing = scope.confirmEligible ? await Promise.race([scope.confirmEligible(controller.signal), retired]) : 'allowed';
        if (standing !== 'allowed') {
            if (!ours()) return ended();
            if (standing === 'unknown') return { kind: 'unknown', text: UNCHECKED(childName) };
            scope.onSettled?.(NO_LONGER(childName));
            return { kind: 'settled', text: NO_LONGER(childName) };
        }
        if (!ours()) return ended();
        const sending = send({
            signal: controller.signal,
            admit: () => {
                if (!ours()) throw new DOMException('This was put aside before it was sent.', 'AbortError');
                // Checked here too, so a late continuation cannot slip in before the deadline's timer runs.
                if (admitted < 2 && Date.now() >= deadlineAt) {
                    expired = true;
                    controller.abort();
                    throw new DOMException('This took too long to prepare.', 'AbortError');
                }
                admitted += 1;
            },
        });
        // Until it is admitted to the network the send is given up with its form or deadline; after that it is awaited.
        const givenUp = new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => {
            if (admitted < 2) reject(new DOMException('This was put aside before it was sent.', 'AbortError'));
        }, { once: true }));
        sending.catch(() => undefined);
        givenUp.catch(() => undefined);
        const value = await Promise.race([sending, givenUp]);
        return ours() ? { kind: 'sent', value } : { kind: 'retired' };
    } catch (error) {
        if (error instanceof HttpError && error.status >= 400 && error.status < 500) {
            const text = errorText(error, NO_LONGER(childName));
            if (sameViewer()) scope.onSettled?.(text);
            return ours() ? { kind: 'settled', text } : { kind: 'retired' };
        }
        if (!ours()) return ended();
        return { kind: 'failed', error };
    } finally {
        clearTimeout(timer);
        stop();
        owner.signal.removeEventListener('abort', leave);
    }
};

/**
 * 2a - create a login-less minor plus an immediately-active parent proxy.
 *
 * The server does this atomically (child Patient thin link full-proxy authority Consent
 * guardianship attestation), so there is nothing to orchestrate here.
 */
// A caller can draw its own trigger; `open` shows the dialog.
export const AddDependentDialog = ({ onCreated, renderTrigger }: {
    onCreated: (added: { childPatientId: string; relatedPersonId: string; subjectName: string }) => void;
    renderTrigger?: (open: () => void) => ReactNode;
}) => {
    const { createDependent } = useDependentService();
    const [open, setOpen] = useState(false);
    const [firstname, setFirstname] = useState('');
    const [lastname, setLastname] = useState('');
    const [birthDate, setBirthDate] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const submit = async () => {
        setError(null);

        // birthDate gates EVERYTHING downstream - the 12-17 redaction band, the 18+ messaging and
        // collaboration gate, the invoice-author notice. A child created without one sits silently
        // outside all of them, so this is refused here rather than left to the server to reject.
        if (!firstname.trim() || !lastname.trim() || !birthDate.trim()) {
            setError("A first name, last name and date of birth are all required.");
            return;
        }

        /*
 * - SAID BEFORE THE REQUEST, BECAUSE IT IS ALREADY TRUE WHEN THE DATE IS TYPED.
 *
 * Adding somebody already 18 used to answer 201 and close like any success, and the
 * dependent then never appeared: a guardian link self-expires at 18, so the record existed and
 * its creator could never see, reach or delete it. The obvious human response to a silent
 * success is to try again - which is how two orphaned records were created in one sitting.
 *
 * The server refuses this too, and that refusal is the real gate - a client check is not a
 * gate. This one exists so the guardian is told at the moment they can still act on it, rather
 * than after a round trip; the two say the SAME sentence on purpose.
 */
        const age = calculateAge(birthDate.trim());

        if (age !== null && age >= 18) {
            setError(
                "They are already 18, so they cannot be added as a child — a guardian link ends at 18. "
                + "They need their own account, and you can ask them to sign up and then invite you as a caregiver.",
            );
            return;
        }

        setSaving(true);
        // An answer arriving after a switch says nothing under another account.
        const askedAs = viewerEpoch();
        try {
            const created = await createDependent({ firstname, lastname, birthDate });
            if (viewerEpoch() !== askedAs) return;
            const subjectName = firstname.trim() + ' ' + lastname.trim();
            toast.success(`${firstname.trim()} was added.`);
            setOpen(false);
            setFirstname('');
            setLastname('');
            setBirthDate('');
            // The new child's id is handed on so the list can WAIT for them rather than refetching once
            // and hoping. HealthLake is read-after-write eventual, so the refetch behind a 201 can come
            // back without the child - and a guardian told "they were added" who then does not see them
            // adds them again. Duplicate child records are worse than a slow list.
            onCreated({ ...created, subjectName });
        } catch (e) {
            if (viewerEpoch() !== askedAs) return;
            // A failure must NOT look like a success. The server flow is not transactional - a
            // failure partway can leave an orphaned child record - so the parent has to know it did
            // not complete rather than find a half-made dependent later.
            setError(errorText(e, 'Could not add the child. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            {renderTrigger ? renderTrigger(() => setOpen(true)) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                <UserPlus className="mr-1 h-4 w-4" aria-hidden="true" />
                Add a child
            </Button>
            )}

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Add a child</DialogTitle>
                        <DialogDescription>
                            This creates a record for your child with you as their guardian. They will not
                            have their own login — you can give them one later.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3">
                        <div className="space-y-1">
                            <Label htmlFor="dependent-firstname">First name</Label>
                            <Input id="dependent-firstname" value={firstname}
                                onChange={(e) => setFirstname(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="dependent-lastname">Last name</Label>
                            <Input id="dependent-lastname" value={lastname}
                                onChange={(e) => setLastname(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="dependent-birthdate">Date of birth</Label>
                            <Input id="dependent-birthdate" type="date" value={birthDate}
                                onChange={(e) => setBirthDate(e.target.value)} />
                            <p className="ak-field-help">
                                Required — their date of birth determines what they and you can each see
                                as they get older.
                            </p>
                        </div>

                        {error && (
                            <p role="alert" className="text-sm text-destructive">{error}</p>
                        )}

                        <div className="flex justify-end">
                            <Button type="button" className="btn btn-green" onClick={submit} disabled={saving}>
                                {saving ? 'Adding…' : 'Add child'}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};

/**
 * 2b - give an existing child their OWN login, bound to their existing record.
 *
 * Parent-initiated by design: a minor cannot bind terms of service, so the adult with capacity is
 * always the acting party. The child's record and full history carry over - the Cognito user is created
 * with the existing patient_id pre-set rather than minting a fresh Patient.
 */
export const ActivateChildDialog = ({
    childPatientId,
    childName,
    onActivated,
    renderTrigger,
    confirmEligible,
    onSettled,
}: {
    childPatientId: string;
    childName: string;
    onActivated: () => void;
    renderTrigger?: (open: () => void) => ReactNode;
} & GuardianOnlyScope) => {
    const { activateChildLogin } = useDependentService();
    const opening = useOwnedOpening(childPatientId);
    const [open, setOpen] = useState(false);
    const [email, setEmail] = useState('');
    const [error, setError] = useState<string | null>(null);
    // Busy only for the opening that sent: a retired send leaves no busy state and cannot clear a newer one.
    const [sendingFor, setSendingFor] = useState<OpeningOwner | null>(null);
    const saving = !!sendingFor?.isCurrent();

    const submit = async () => {
        setError(null);
        if (!email.trim()) {
            setError('An email address is required so they can set a password.');
            return;
        }

        const sentTo = email.trim();
        const owner = opening.owner();
        setSendingFor(owner);
        const outcome = await ownedGuardianSend({ confirmEligible, onSettled }, childName, owner, (transport) => activateChildLogin(childPatientId, email, transport));
        // Only the opening that sent this settles it: a newer opening's busy state and messages are its own.
        setSendingFor((current) => (current === owner ? null : current));
        if (outcome.kind === 'retired' || !owner.isCurrent()) return;
        if (outcome.kind === 'sent') {
            toast.success(`An invitation was sent to ${sentTo}.`);
            onActivated();
            setOpen(false);
            setEmail('');
        } else if (outcome.kind === 'settled' || outcome.kind === 'expired' || outcome.kind === 'unknown') {
            setError(outcome.text);
        } else if (outcome.kind === 'failed') {
            setError(errorText(outcome.error, 'Could not send the invitation. Please try again.'));
        }
    };

    return (
        <>
            {/* Card 238 / finding B17 — this is the ONE action button on the row whose label grows with
                the data (`childName`), and at 390px it ran 196px past the right edge on a page that could
                not scroll sideways: ~140px of it was on screen reading "Give Adole", still tappable, on a
                control that CREATES A LOGIN ACCOUNT FOR A CHILD.

                🚨 The cause is in the shared primitive, not here: `ui/button.tsx` carries
                `whitespace-nowrap shrink-0` in its base classes, so a long label can neither wrap nor let
                the button shrink. ⛔ That base is NOT changed — it is right for the short, fixed labels
                every other button has, and altering it is a design decision across the whole product.
                Overridden here instead, where the label is variable-length. `cn()` runs tailwind-merge,
                so these genuinely replace the base rather than fighting it.

                📌 Its two siblings on this row ("Add a child", "Invite a co-guardian") take no override:
                their labels are fixed and short, so they cannot reproduce this. */}
            {renderTrigger ? renderTrigger(() => setOpen(true)) : (
            <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-w-0 shrink whitespace-normal py-1.5 text-left"
                onClick={() => setOpen(true)}
            >
                <KeyRound className="mr-1 h-4 w-4 shrink-0" aria-hidden="true" />
                Give {childName} their own login
            </Button>
            )}

            <Dialog open={open} onOpenChange={(next) => { if (!next) { opening.retire(); setSendingFor(null); } setOpen(next); }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Give {childName} their own login</DialogTitle>
                        <DialogDescription>
                            We will email them an invitation to sign in. Their existing record and history
                            carry over; nothing is lost or duplicated.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3">
                        {/*
                          * ⭐ This changes WHO CAN SEE WHAT, so it is stated plainly rather than left as a
                          * neutral convenience toggle. From 12 the child's own login shows their record
                          * unfiltered, while the parent's proxy view stays filtered for state-protected
                          * categories — and the parent's access is NOT removed here (that is the
                          * separate 18-transition, Slice 3).
                          */}
                        <div
                            role="note"
                            className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
                        >
                            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>
                                Once they can sign in, {childName} sees their own record in full. From age
                                12 some health information becomes private to them, so parts of it may no
                                longer appear in your view. Your access is not removed.
                            </span>
                        </div>

                        <div className="space-y-1">
                            <Label htmlFor="activate-email">Their email address</Label>
                            <Input id="activate-email" type="email" value={email}
                                onChange={(e) => setEmail(e.target.value)} />
                        </div>

                        {error && (
                            <p role="alert" className="text-sm text-destructive">{error}</p>
                        )}

                        <div className="flex justify-end">
                            <Button type="button" className="btn btn-green" onClick={submit} disabled={saving}>
                                {saving ? 'Sending…' : 'Send invitation'}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};

/**
 * - invite ANOTHER adult to be a guardian of this child.
 *
 * The third endpoint of the slice, and the last one the client could not reach: the server has been live
 * since the slice shipped while nothing in the UI called it.
 *
 * OFFERED ONLY FOR A MINOR, decided from the server's `subjectIsMinor` flag rather than guessed here.
 * The activate-login action shipped without such a gate and appeared beside an adult spouse; this is the
 * same class of action and must not repeat that.
 *
 * The invite creates a PENDING link the invitee has to accept - it grants nothing on its own. The copy
 * says so, because "invited" being read as "can now see everything" is exactly the misunderstanding that
 * matters when a second adult is added to a child's record.
 */
export const InviteCoGuardianDialog = ({
    childPatientId,
    childName,
    onInvited,
    renderTrigger,
    confirmEligible,
    onSettled,
}: {
    childPatientId: string;
    childName: string;
    onInvited: () => void;
    renderTrigger?: (open: () => void) => ReactNode;
} & GuardianOnlyScope) => {
    const { inviteCoGuardian } = useDependentService();
    const opening = useOwnedOpening(childPatientId);
    const [open, setOpen] = useState(false);
    const [firstname, setFirstname] = useState('');
    const [lastname, setLastname] = useState('');
    const [email, setEmail] = useState('');
    const [relationship, setRelationship] = useState<CoGuardianRelationship>('parent');
    const [error, setError] = useState<string | null>(null);
    // Busy only for the opening that sent: a retired send leaves no busy state and cannot clear a newer one.
    const [sendingFor, setSendingFor] = useState<OpeningOwner | null>(null);
    const saving = !!sendingFor?.isCurrent();

    const submit = async () => {
        setError(null);
        if (!firstname.trim() || !lastname.trim()) {
            setError('Their first and last name are required.');
            return;
        }
        if (!email.trim()) {
            setError('An email address is required so we can send the invitation.');
            return;
        }

        const sentTo = email.trim();
        const owner = opening.owner();
        setSendingFor(owner);
        const outcome = await ownedGuardianSend({ confirmEligible, onSettled }, childName, owner,
            (transport) => inviteCoGuardian(childPatientId, { email, firstname, lastname, relationship }, transport));
        // Only the opening that sent this settles it: a newer opening's busy state and messages are its own.
        setSendingFor((current) => (current === owner ? null : current));
        if (outcome.kind === 'retired' || !owner.isCurrent()) return;
        if (outcome.kind === 'sent') {
            // Deliberately "invited", never "added" - nothing is granted until they accept.
            toast.success('Invitation sent to ' + sentTo + '.');
            onInvited();
            setOpen(false);
            setFirstname('');
            setLastname('');
            setEmail('');
        } else if (outcome.kind === 'settled' || outcome.kind === 'expired' || outcome.kind === 'unknown') {
            setError(outcome.text);
        } else if (outcome.kind === 'failed') {
            setError(errorText(outcome.error, 'Could not send the invitation. Please try again.'));
        }
    };

    return (
        <>
            {renderTrigger ? renderTrigger(() => setOpen(true)) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                <Users className="mr-1 h-4 w-4" aria-hidden="true" />
                Invite a co-guardian
            </Button>
            )}

            <Dialog open={open} onOpenChange={(next) => { if (!next) { opening.retire(); setSendingFor(null); } setOpen(next); }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Invite a co-guardian for {childName}</DialogTitle>
                        <DialogDescription>
                            They will be emailed an invitation. Nothing is shared until they accept it,
                            and your own access is unchanged.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3">
                        {/* Said plainly BEFORE the act, not after: adding a second adult to a child's
                            record is consequential, and a parent should understand the scope of it. */}
                        <div
                            role="note"
                            className="flex items-start gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100"
                        >
                            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>
                                Once they accept, they can see and act on {childName}&apos;s record the
                                same way you can.
                            </span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <Label htmlFor="cg-firstname">First name</Label>
                                <Input
                                    id="cg-firstname"
                                    value={firstname}
                                    onChange={(e) => setFirstname(e.target.value)}
                                />
                            </div>
                            <div>
                                <Label htmlFor="cg-lastname">Last name</Label>
                                <Input
                                    id="cg-lastname"
                                    value={lastname}
                                    onChange={(e) => setLastname(e.target.value)}
                                />
                            </div>
                        </div>

                        <div>
                            <Label htmlFor="cg-email">Email address</Label>
                            <Input
                                id="cg-email"
                                type="email"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                            />
                        </div>

                        <div>
                            <Label htmlFor="cg-relationship">Their relationship to {childName}</Label>
                            {/* Exactly the three values the server accepts — anything else is a 400
                                there, so the UI cannot offer a fourth. */}
                            <Select
                                value={relationship}
                                onValueChange={(value) => setRelationship(value as CoGuardianRelationship)}
                            >
                                <SelectTrigger id="cg-relationship">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="parent">Parent</SelectItem>
                                    <SelectItem value="step-parent">Step-parent</SelectItem>
                                    <SelectItem value="guardian">Guardian</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {error && (
                            <p role="alert" className="text-sm text-destructive">{error}</p>
                        )}

                        <div className="flex justify-end">
                            <Button type="button" className="btn btn-green" onClick={() => void submit()} disabled={saving}>
                                {saving ? 'Sending…' : 'Send invitation'}
                            </Button>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    );
};
