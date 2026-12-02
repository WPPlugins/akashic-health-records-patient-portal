import { Checkbox } from '../ui/checkbox';
import type { ReactNode } from 'react';
import { Heading } from '../ui/heading';
import { DismissibleAlert } from '../ui/dismissible-alert';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '../ui/alert-dialog';
import { CLINICIAN_SEAT_PERMITS, type ClinicianSeatCharge, type ClinicianSeatOffer } from '../../utils/clinicianSeatCharge';

/**
 * THE CLINICIAN SEAT CONTROL, AND THE CONFIRMATION THAT PRECEDES THE CHARGE.
 *
 * Extracted from `StaffWorkspacesPage` when the staff CREATION form gained the same control. It is
 * shared rather than copied for one reason: **this control is the last thing somebody reads before a
 * recurring charge starts.** Two copies of that sentence drift, and the copy that goes stale is the one
 * a practice reads immediately before being billed - which is the defect this exists for, on
 * the screen that had only one copy.
 *
 * THE PREREQUISITE IS THE PRACTITIONER WORKSPACE, and the dependency runs in that direction. A seat on
 * somebody who is not a practitioner is what made a receptionist bookable for a consultation
 * so the box is disabled until Practitioner is ticked and the refusal names the remedy in the same
 * breath.
 *
 * A DISABLED CONTROL IS A HINT, NOT A GATE. Every caller must apply the same test at save time; this
 * component renders the decision, it never enforces it.
 */
export interface ClinicianSeatFieldProps {
    className?: string;
    /** Is the box ticked in the draft? */
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    /** Has the Practitioner workspace been selected? The seat is meaningless without it. */
    practitionerWorkspaceSelected: boolean;
    /**
 * Already saved as a clinician.
 *
 * IT NO LONGER LOCKS THE BOX. Turning a seat off has to cancel or move that clinician's booked
 * patients first, and while no flow did that the off-switch was withheld and said to be withheld -
 * which left a practice that granted a seat by mistake billed for it indefinitely, with no screen
 * anywhere that could stop the charge. That flow exists now, so unticking is allowed and the CALLER
 * decides what happens next.
 *
 * Always false on a creation form, where nothing has been saved and there is nothing to remove.
 */
    savedEnabled?: boolean;
    offer?: ClinicianSeatOffer;
    disabled?: boolean;
    headingLevel?: 3 | 6;
}

export const ClinicianSeatField = ({
    className = 'mt-4 pt-4 border-t border-border',
    checked,
    onCheckedChange,
    practitionerWorkspaceSelected,
    savedEnabled = false,
    offer,
    disabled = false,
    headingLevel = 6,
}: ClinicianSeatFieldProps) => {
    // A SAVED seat is unlockable now: it is the only route a practice has to stop paying for one. The
    // Practitioner prerequisite still holds for GRANTING, which is the direction that made a
    // receptionist bookable for a consultation.
    const locked = disabled || (!savedEnabled && !practitionerWorkspaceSelected);
    const cost = offer?.included ? 'Uses your included seat (free).'
        : offer?.monthlyPrice ? `Adds one clinician seat at ${offer.monthlyPrice}.`
            : 'Check the seat cost before saving.';

    return (
        <div className={className}>
            <Heading level={headingLevel}>Clinician seat</Heading>
            <div className="flex items-start gap-2 mt-2">
                <Checkbox
                    id="clinician-seat"
                    checked={checked}
                    disabled={locked}
                    onCheckedChange={(next) => onCheckedChange(next === true)}
                />
                <label htmlFor="clinician-seat" className={locked ? 'cursor-default' : 'cursor-pointer'}>
                    <div>Enable as a clinician</div>
                    {/* WHAT IT DOES, THEN WHAT IT COSTS - in that order, because the consequence is the
                        part that was missing entirely. The dependency is stated the way the code
                        enforces it: Practitioner first, then the seat. Copy that inverts a prerequisite
                        teaches an admin the wrong model of the screen. */}
                    <div className="text-xs text-muted-foreground">
                        {CLINICIAN_SEAT_PERMITS}{!savedEnabled && ` ${cost}`}
                        {practitionerWorkspaceSelected ? '' : ' Needs the Practitioner workspace.'}
                    </div>
                </label>
            </div>

            {/* THE OFF-SWITCH EXISTS NOW, and the sentence that used to sit here said it did not.
                Withholding it was defensible while nothing dealt with the booked patients; leaving it
                withheld meant a practice that granted a seat by mistake was billed for it forever with
                no screen that could stop the charge. Unticking opens a dialog that reads the clinician's
                calendar first and will not save until those patients have somewhere to go. */}
            {savedEnabled && (
                <DismissibleAlert status="info">
                    Removing the seat makes them unbookable. Their booked patients have to be cancelled
                    or moved first; the next screen does that and explains any change to your bill.
                </DismissibleAlert>
            )}

        </div>
    );
};

/**
 * The money question, asked once, on the way ON.
 *
 * `open` is driven by the caller's pending-confirm state so the caller keeps control of what happens on
 * accept - a creation form submits, an edit form saves. The SENTENCE is what is shared, and it is the
 * whole point: it states the amount, or says plainly that we could not read it. Never an invented
 * figure immediately before a charge.
 */
export interface ClinicianSeatConfirmDialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    seatCharge: ClinicianSeatCharge;
    onConfirm: () => void;
    children?: ReactNode;
}

export const ClinicianSeatConfirmDialog = ({
    open,
    onOpenChange,
    seatCharge,
    onConfirm,
    children,
}: ClinicianSeatConfirmDialogProps) => (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
            <AlertDialogHeader>
                <AlertDialogTitle>Enable this clinician?</AlertDialogTitle>
                {/* TWO FACTS, AND THE PERMISSION ONE COMES FIRST. An admin reading only about a
                    subscription line is not being told who just became bookable. */}
                <AlertDialogDescription>
                    {CLINICIAN_SEAT_PERMITS}
                    {' '}
                    {seatCharge.headline}
                </AlertDialogDescription>
            </AlertDialogHeader>
            {children}
            <AlertDialogFooter>
                <AlertDialogCancel className="btn btn-amber">Don&apos;t enable</AlertDialogCancel>
                <AlertDialogAction onClick={onConfirm}>
                    {/* Three states, because there are three outcomes: nothing happens, a line
                        joins a bill, or a card is asked for. "Enable and add to my bill" in front
                        of a Stripe checkout says the money is settled when it is not. */}
                    {seatCharge.startsSubscription
                        ? 'Continue to payment'
                        : seatCharge.chargeCents === 0 ? 'Enable clinician' : 'Enable and add to my bill'}
                </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
    </AlertDialog>
);

/**
 * What somebody who may not add a clinician seat is told, where the seat control would have been.
 *
 * Spencer, 2026-09-16: when a person is not allowed to attach a paid clinician seat, say that only
 * administrators can add one and to contact them. Leaving the control out silently let a practitioner be
 * created without a seat and nobody know why. It says "paid" only when the seat is: the first clinician is
 * free, and this screen claims only what is true.
 */
/**
 * Why a seat cannot be added from this workspace. Someone who also holds Admin is told to switch. Someone who may not
 * manage clinicians is told who can. Someone who may, but whose seat would start the subscription, keeps the
 * administrator sentence, since only Admin starts one.
 */
export const seatWithheldWords = ({ free, holdsAdmin, managesClinicians }: { free: boolean; holdsAdmin: boolean; managesClinicians: boolean }): string => {
    if (holdsAdmin) return 'This workspace can’t add this seat. Switch to your Admin workspace to add it.';
    if (!managesClinicians) return 'You can’t add clinician seats from this workspace. Ask someone who manages clinicians to add one.';
    return `${free ? 'Only administrators can add a clinician seat.' : 'Only administrators can add a new paid clinician seat.'} Please contact an administrator to add one.`;
};

export const ClinicianSeatWithheldNote = ({
    practitionerWorkspaceSelected,
    free,
    seated = false,
    holdsAdmin = false,
    managesClinicians = false,
}: {
    practitionerWorkspaceSelected: boolean;
    free: boolean;
    /** The person already holds a seat, so the missing authority is the one that removes it. */
    seated?: boolean;
    holdsAdmin?: boolean;
    managesClinicians?: boolean;
}) =>
    seated ? (
        <DismissibleAlert status="info">
            {holdsAdmin
                ? 'This workspace can’t remove this seat. Switch to your Admin workspace to remove it.'
                : 'Only administrators can remove a clinician seat. Please contact an administrator to remove it.'}
        </DismissibleAlert>
    ) : practitionerWorkspaceSelected ? (
        <DismissibleAlert status="info">
            {seatWithheldWords({ free, holdsAdmin, managesClinicians })}
        </DismissibleAlert>
    ) : null;

export default ClinicianSeatField;
