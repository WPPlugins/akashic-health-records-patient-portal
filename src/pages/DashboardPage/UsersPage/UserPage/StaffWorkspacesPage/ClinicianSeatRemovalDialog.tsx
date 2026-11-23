import { useEffect, useState } from 'react';
import type { Practitioner, PractitionerRole } from 'fhir/r4';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '../../../../../components/ui/dialog';
import {
    useAppointmentServiceContext,
    usePractitionerServiceContext,
    useScheduleServiceContext,
    useStaffPermissionServiceContext,
} from '../../../../../services';
import {
    actorReferencesForStaff,
    impactSummary,
    staffAppointmentImpact,
    type StaffAppointmentImpact,
} from '../../../../../utils/staffAppointmentImpact';
import { clinicianSeatRemovalIsReady, describeSeatRemovalBilling } from '../../../../../utils/clinicianSeatCharge';
import { useSeatStanding } from '../../../../../utils/seatStanding';
import { useReassignPlan } from '../../../../../hooks/useReassignPlan';
import { executeReassign } from '../../../../../utils/booking/executeReassign';
import { REASSIGN_BLOCKER_TEXT } from '../../../../../utils/booking/reassignFeasibility';
import { formatFhirHumanName } from '../../../../../utils/fhirHumanName.tsx';
import { describeWriteFailure } from '../../../../../utils/fetchFailureMessage';
import { isSaveRetired, isSaveTimedOut, useSaveScope } from '../../../../../utils/saveOperation';
import {
    appointmentsChangedMessage,
    cancelStaffAppointments,
    STAFF_APPOINTMENT_BATCH_DEADLINE_MS,
} from '../../../../../utils/booking/cancelStaffAppointments';
import { appointmentFollowUpLines } from '../../../../../utils/appointmentVersion';
import { holdsClinicalRole } from '../../../../../utils/staffRoleCatalog';
import { Checkbox } from '../../../../../components/ui/checkbox';
import { seatRemovalUnknownCalendarCopy } from '../../../../../utils/seatRemovalUnknownCalendarCopy';
import { Label } from '../../../../../components/ui/label';

/**
 * TAKING A CLINICIAN SEAT BACK OFF SOMEBODY.
 *
 * Granting a seat is a checkbox. Ungranting it was not built at all, so a practice that granted one by
 * mistake was billed $50/month for it indefinitely with no screen anywhere that could stop the charge.
 * The refusal that stood in its place was honest about why - removing a seat has to deal with that
 * clinician's booked patients first - but leaving the refusal as the permanent answer meant the practice
 * could never correct its own mistake. It happened to us: a seat sat on a RECEPTIONIST role at our own
 * practice until a booking picker offered them as a clinician.
 *
 * WHY THE APPOINTMENTS COME FIRST, AND WHY THERE IS NO "leave them" OPTION HERE.
 * Losing the seat drops the Practitioner workspace at the next token mint. The visits already on the
 * calendar do not move, so they would be left booked against somebody who can no longer open an
 * encounter - and for a clinician whose ONLY workspace here is Practitioner, somebody who can no longer
 * reach this practice at all. The staff deactivation dialog does offer "leave them on the calendar",
 * because a deactivated person is unambiguously gone and an admin may want to sweep up by hand. Here the
 * person stays on staff and the appointments stay reachable-looking, which is the shape that gets
 * forgotten. So the two answers are: cancel them, or move them.
 *
 * THE COUNT AND THE PLAN COME FROM THE SAME PLACE THE DEACTIVATION DIALOG USES. Both need "what does
 * this strand", both need "who could take it", and both need the same undercount protections - so this
 * shares `staffAppointmentImpact` and `useReassignPlan` rather than restating them. A second
 * implementation of "which appointments still matter" is how the two screens would come to disagree.
 */

type AppointmentPlan = 'cancel' | 'reassign';

interface ClinicianSeatRemovalDialogProps {
    open: boolean;
    practitioner: Practitioner;
    roles: PractitionerRole[];
    staffName: string;
    /*
     * `losesOrgAccess` USED TO BE HERE AND IS GONE, because the thing it warned about stopped being
     * true. The seat used to decide whether the practitioner workspace opened, so removing one from
     * somebody whose only workspace was Practitioner took away their access to the practice entirely -
     * a consequence far larger than the checkbox suggested, which is why the dialog said it in bold.
     *
     * Spencer reversed that on 2026-09-03: the ORGANIZATION's per-role grant opens the workspace and
     * the seat only gates the encounter. Removing a seat now costs the clinical side and nothing else.
     * Leaving the sentence would have told an admin removing a seat from a nurse who should keep
     * rooming patients that they were about to cut her off from the practice.
     */
    onOpenChange: (open: boolean) => void;
    /** Perform the actual save. Runs only after the appointments have been dealt with. */
    onConfirmed: () => Promise<void>;
    /** The practice's billing status as read; absent or null says nothing about money. */
    billingStatus?: string | null;
    enabledClinicians?: number;
    seatPriceCents?: number;
}

export const ClinicianSeatRemovalDialog = ({
    open,
    practitioner,
    roles,
    staffName,
    onOpenChange,
    onConfirmed,
    billingStatus,
    enabledClinicians,
    seatPriceCents,
}: ClinicianSeatRemovalDialogProps) => {
    const { fetchAppointmentsForActors, fetchAppointment, updateAppointment } = useAppointmentServiceContext();
    const { createSlot, releaseBookingHold } = useScheduleServiceContext();
    // The removal belongs to this clinician and the person signed in; another of either, or closing, retires it.
    const saveScope = useSaveScope(practitioner.id);
    const billingConsequence = describeSeatRemovalBilling(billingStatus, useSeatStanding(), {
        enabledClinicians,
        seatPriceCents,
    });
    const { practitionersList } = usePractitionerServiceContext();
    const { canView, schedulesScope } = useStaffPermissionServiceContext();

    const [impact, setImpact] = useState<StaffAppointmentImpact | undefined>();
    const [impactError, setImpactError] = useState<string | undefined>();
    const [calendarChecked, setCalendarChecked] = useState(false);
    const [plan, setPlan] = useState<AppointmentPlan | undefined>();
    const [targetId, setTargetId] = useState('');
    const [removing, setRemoving] = useState(false);
    const [error, setError] = useState<string | undefined>();
    // What the saved cancellations or moves left unfinished on the schedule; the dialog stays to say so.
    const [scheduleNotice, setScheduleNotice] = useState<string[]>([]);

    const { state: reassignState, assess, clear } = useReassignPlan(impact?.affected ?? []);

    // A MIRROR OF THE SERVER'S SCOPE, WHICH IS ALL IT MAY BE USED FOR. It authorizes nothing - the
    // server narrows the search either way - so a wrong answer here can only produce a wrong sentence,
    // never wider data. That is exactly what is wanted: it decides which question this dialog is
    // entitled to ask, and asking somebody to go and look is only honest if they can.
    //
    // BOTH HALVES, AND THE LEVEL FIRST. The scope answers WHOSE schedules, and it is meaningless until
    // the reader may see any at all - "scope: all, level: none" is a real stored shape, not a
    // hypothetical. Measured on Great River, whose HR profile carries exactly that: the dialog read the
    // scope alone, decided this reader could go and look, and told them to open a schedule the server
    // refuses them. That is an instruction that cannot succeed, which is the same defect as telling
    // somebody to try again after a permanent denial.
    const mayOpenTheirSchedule = canView('schedules') && schedulesScope === 'all';
    const unknownCalendar = seatRemovalUnknownCalendarCopy(staffName, mayOpenTheirSchedule);

    const reassignCandidates = practitionersList.filter((entry) =>
        entry.practitioner.id !== practitioner.id && holdsClinicalRole(entry.roles));

    // Look the calendar up when the dialog OPENS, not when the page mounts. This screen is opened to
    // change a workspace far more often than to take a seat away, and every open would otherwise page
    // through the practice's appointments to answer a question nobody asked.
    useEffect(() => {
        if (!open) return;

        let cancelled = false;
        setImpact(undefined);
        setImpactError(undefined);
        setCalendarChecked(false);
        setPlan(undefined);
        setTargetId('');
        setError(undefined);
        clear();

        void (async () => {
            try {
                const { appointments, truncated } = await fetchAppointmentsForActors(
                    actorReferencesForStaff(practitioner, roles),
                );
                if (cancelled) return;
                setImpact(staffAppointmentImpact(appointments, new Date(), { partial: truncated }));
            } catch (lookupError) {
                console.error('Failed to load this clinician\'s upcoming appointments:', lookupError);
                if (cancelled) return;
                // A FAILED LOOK IS NOT AN EMPTY CALENDAR. Leaving `impact` unset is what keeps the
                // confirm button disabled below - reporting "no upcoming appointments" here would be a
                // false statement about a real patient's booking, and it is the exact reassurance that
                // would make an unseat feel safe when it is not.
                setImpactError('We could not check this clinician\'s upcoming appointments.');
            }
        })();

        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, practitioner.id]);

    const handleConfirm = async () => {
        setRemoving(true);
        setError(undefined);
        setScheduleNotice([]);
        const operation = saveScope.start(STAFF_APPOINTMENT_BATCH_DEADLINE_MS);
        // A visit whose answer never came is read as stored now, under a recovery of its own.
        const readNow = (appointmentId: string) => {
            const recovery = saveScope.start();
            return recovery.step(() => fetchAppointment(appointmentId, true, recovery.transport));
        };
        // What each saved cancellation or move left unfinished, kept even when a later step fails.
        const unfinished: string[][] = [];

        try {
            /*
 DEAL WITH THE PATIENTS FIRST, AND STOP IF IT FAILS. The same ordering rule the deactivation
 path documents, for the same reason: unseat first and a failed cancel leaves booked visits
 standing against somebody who has lost the workspace - which is the defect this dialog exists
 to remove, reintroduced by its own fix. Doing it in this order means the worst case is a
 clinician who still holds their seat with some appointments already dealt with: visible,
 recoverable, and reported.
 */
            if (plan === 'cancel' && impact?.affected.length) {
                await cancelStaffAppointments(impact.affected, operation, updateAppointment, readNow, unfinished);
            }

            if (plan === 'reassign' && reassignState.status === 'ready') {
                const outcomes = await executeReassign(
                    reassignState.plan.movable,
                    reassignState.target,
                    {
                        createSlot: (slot) => operation.step(() => createSlot(slot, undefined, operation.transport)),
                        releaseBookingHold,
                        updateAppointment: (appointment, options) => operation.step(
                            () => updateAppointment(appointment, { ...options, transport: operation.transport }),
                            true,
                        ),
                        admit: operation.admit,
                        readNow,
                    },
                );
                unfinished.push(...outcomes.map((outcome) => outcome.followUps ?? []));
                const failures = outcomes.filter((outcome) => !outcome.moved);
                // A PARTIAL MOVE ABORTS THE REMOVAL. Moving nine of fourteen and unseating anyway would
                // strand the other five. The nine that moved are real and are reported; the admin
                // re-opens this and the count is smaller.
                if (failures.length > 0) {
                    throw new Error(
                        `${failures.length} of ${outcomes.length} appointments could not be moved, so the `
                        + `clinician seat was not removed. ${failures[0].error ?? ''}`,
                    );
                }
            }

            await operation.step(() => onConfirmed(), true);
            const lines = [...new Set(appointmentFollowUpLines(unfinished.flat()))];
            if (lines.length > 0) {
                setScheduleNotice(lines);
                return;
            }
            onOpenChange(false);
        } catch (removalError: unknown) {
            // Nothing more is shown for a removal that no longer belongs to what is on screen.
            if (isSaveRetired(removalError)) return;
            console.error('Failed to remove the clinician seat:', removalError);
            const changed = appointmentsChangedMessage(removalError, 'the clinician seat was not removed');
            // What the cancellations or moves already saved left unfinished is said with the failure, not lost to it.
            const scheduleLines = [...new Set(appointmentFollowUpLines(unfinished.flat()))];
            if (changed || isSaveTimedOut(removalError)) {
                setError([changed ?? (removalError as Error).message, ...scheduleLines].join(' '));
                return;
            }
            // The two sentences this path writes itself - a partial move, and a save that did not land -
            // both say what happened to the PATIENTS, which is the part an admin has to act on. Anything
            // else arriving here is a failed write, and a raw server string is not an instruction.
            setError([describeWriteFailure(removalError, 'The clinician seat was not removed'), ...scheduleLines].join(' '));
        } finally {
            setRemoving(false);
        }
    };

    // NOTHING HAPPENS BY DEFAULT. The rule itself lives in utils/clinicianSeatCharge so it can be
    // tested without mounting this. `impact` staying undefined on a failed look is still what keeps
    // this screen from ever claiming an empty calendar; what the failure no longer does is end the
    // removal, because whoever was allowed to add the charge has to be able to take it off. The read
    // is a courtesy, so when it cannot run it degrades into asking the reader to make it instead.
    const confirmDisabled = removing || !clinicianSeatRemovalIsReady({
        impactKnown: impact !== undefined,
        impactUnavailable: impactError !== undefined,
        acknowledgedUnknownCalendar: calendarChecked,
        affectedCount: impact?.count ?? 0,
        plan,
        reassignReady: reassignState.status === 'ready',
    });

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!removing) onOpenChange(next); }}>
            <DialogContent aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{`Remove ${staffName}'s clinician seat?`}</DialogTitle>
                </DialogHeader>

                <div className="space-y-3">
                    {/* WHAT A SEAT ACTUALLY COSTS, now that it is not the workspace. It names what
                        they KEEP as well as what they lose, because the previous wording was written when
                        the seat opened the workspace and an admin reading only the losses would leave a
                        seat on somebody who never needed one - which is fifty dollars a month. */}
                    <p>
                        {`${staffName} stops being bookable and loses the seeing-patients side of the `
                        + 'practitioner workspace at their next sign-in. They keep the workspace itself and '
                        + 'can still room patients.'}
                        {billingConsequence ? ` ${billingConsequence}` : ''}
                    </p>

                    {/* A DEAD CONTROL WITH NO WAY OUT IS NOT THE SAFE ONE. This was one red sentence
                        alone, above a Remove seat button that could never be pressed: it sent the reader
                        to check the calendar and then refused them whatever they found there. It still
                        will not guess - reporting no upcoming appointments when the look failed is the
                        false reassurance that would make an unseat feel safe when it is not - but the
                        answer to not knowing is to say so, not to leave a recurring charge with no way
                        off.

                        WHAT IT ASKS DEPENDS ON WHAT THE READER CAN SEE, and the copy module carries the
                        reasoning. The short of it: the read fails for HR precisely because their role
                        may not see appointments, so telling THEM to go and look produces a tick box on
                        a guess. */}
                    {impactError && (
                        <div className="ak-notice ak-notice--error flex-col">
                            <p role="alert" className="ak-notice__title">
                                {unknownCalendar.lead}
                            </p>
                            <p>{unknownCalendar.body}</p>
                            <div className="flex items-center gap-2">
                                <Checkbox
                                    id="clinician-seat-removal-calendar-checked"
                                    checked={calendarChecked}
                                    onCheckedChange={(checked) => setCalendarChecked(checked === true)}
                                />
                                <Label htmlFor="clinician-seat-removal-calendar-checked">
                                    {unknownCalendar.acknowledgement}
                                </Label>
                            </div>
                        </div>
                    )}

                    {!impactError && impact === undefined && (
                        <p className="ak-status-line">Checking their upcoming appointments…</p>
                    )}

                    {impact !== undefined && impact.count > 0 && (
                        <div className="ak-notice flex-col">
                            <p className="ak-notice__title">{impactSummary(staffName, impact)}</p>
                            <p>
                                {'Those patients would be left booked with somebody who can no longer open the '
                                + 'visit. Choose one:'}
                            </p>

                            <label className="flex items-start gap-2">
                                <input
                                    type="radio"
                                    name="seat-removal-plan"
                                    className="mt-1"
                                    checked={plan === 'cancel'}
                                    onChange={() => setPlan('cancel')}
                                />
                                <span>
                                    {`Cancel ${impact.count === 1 ? 'it' : 'all of them'} now. `}
                                    <span className="font-semibold">
                                        {impact.count === 1 ? 'The patient is emailed.' : 'The patients are emailed.'}
                                    </span>
                                </span>
                            </label>

                            <label className="flex items-start gap-2">
                                <input
                                    type="radio"
                                    name="seat-removal-plan"
                                    className="mt-1"
                                    checked={plan === 'reassign'}
                                    onChange={() => setPlan('reassign')}
                                />
                                <span>Move them to another clinician.</span>
                            </label>

                            {plan === 'reassign' && (
                                <div className="ml-6 space-y-2">
                                    <select
                                        className="w-full"
                                        aria-label="Move these appointments to"
                                        value={targetId}
                                        onChange={(event) => {
                                            setTargetId(event.target.value);
                                            if (event.target.value) void assess(event.target.value);
                                            else clear();
                                        }}
                                    >
                                        <option value="">Choose a clinician…</option>
                                        {reassignCandidates.map((entry) => (
                                            <option key={entry.practitioner.id} value={entry.practitioner.id}>
                                                {formatFhirHumanName(entry.practitioner.name) || 'Unnamed staff member'}
                                            </option>
                                        ))}
                                    </select>

                                    {reassignState.status === 'loading' && (
                                        <p className="ak-status-line">Checking their calendar…</p>
                                    )}

                                    {reassignState.status === 'error' && (
                                        <p role="alert" className="ak-status-line ak-status-line--error">
                                            {reassignState.message}
                                        </p>
                                    )}

                                    {reassignState.status === 'ready' && (
                                        <div className="space-y-1">
                                            <p className="font-semibold">
                                                {`${reassignState.plan.movable.length} of ${impact.count} can move.`}
                                            </p>
                                            {reassignState.plan.blocked.length > 0 && (
                                                <>
                                                    <ul className="list-disc pl-5">
                                                        {reassignState.plan.blocked.slice(0, 5).map((blocked) => (
                                                            <li key={blocked.appointment.id}>
                                                                {blocked.blockers.map((code) => REASSIGN_BLOCKER_TEXT[code]).join('; ')}
                                                            </li>
                                                        ))}
                                                    </ul>
                                                    <p>
                                                        {`The other ${reassignState.plan.blocked.length} stay on the `
                                                        + 'calendar. Cancel them here instead, or move them by hand '
                                                        + 'first and come back.'}
                                                    </p>
                                                </>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    <p>
                        {'You can restore the seat later. It is billed like any other clinician seat unless it is your '
                        + 'free first one. Cancelled appointments are not restored.'}
                    </p>

                    {scheduleNotice.length > 0 && (
                        <div role="status" className="ak-status-line" data-testid="seat-removal-schedule-notice">
                            <p>The clinician seat was removed and the appointments were dealt with.</p>
                            {scheduleNotice.map((line) => <p key={line}>{line}</p>)}
                        </div>
                    )}
                    {error && (
                        <p role="alert" className="ak-status-line ak-status-line--error">{error}</p>
                    )}
                </div>

                <DialogFooter>
                    <button
                        type="button"
                        className={`btn btn-red-ghost${removing ? ' btn-busy' : ''}`}
                        disabled={confirmDisabled}
                        onClick={() => { void handleConfirm(); }}
                    >
                        {plan === 'cancel' && impact && impact.count > 0
                            ? `Remove seat and cancel ${impact.count}`
                            : plan === 'reassign' && reassignState.status === 'ready'
                                ? `Remove seat and move ${reassignState.plan.movable.length}`
                                : 'Remove seat'}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};

export default ClinicianSeatRemovalDialog;
