import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Card } from '../../../../../components/ui/card';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../components/ui/spacer';
import { formatFhirHumanName } from '../../../../../utils/fhirHumanName.tsx';
import { notifyPractitionerRolesChanged } from '../../../../../utils/practitionerRolesChanged';
// Radix primitives - no new WordPress (see the standing WP->Radix rule).
import { describeWorkspaceSaveOutcome } from '../../../../../utils/staff/workspaceSaveOutcome';
import { NO_OPEN_WORKSPACE_REASON, newlyOpensNothing, workspaceStandingOf } from '../../../../../utils/staff/practitionerInvitationAccess';
import { hasRecordsInvitationAccess } from '../../../../../utils/staff/recordsInvitationAccess';
import { isClinicianEnabled, setClinicianEnabled } from '../../../../../utils/clinicianEnabled';
import { codingsReachDiagnostics, roleMayOpenPractitionerWorkspace } from '../../../../../utils/staffAccess';
import { activeStaffRoles } from '../../../../../utils/activeStaffRoles';
import { replaceSavedRoles, replacedSourceRoles } from '../../../../../utils/replacedRoles';
import { OwnerClinicianRoleNotice } from '../../../../../components/ClinicianSeat/OwnerClinicianRoleNotice';
import { workspacesForRole } from '../../../../../utils/staff/ownerClinicianRole';
import {
    describeClinicianSeatCharge,
    isSeatPriceChanged,
    mayOfferClinicianSeat,
    shouldConfirmClinicianSeatCharge,
    shouldConfirmClinicianSeatRemoval,
} from '../../../../../utils/clinicianSeatCharge';
import { ClinicianSeatField, ClinicianSeatConfirmDialog, ClinicianSeatWithheldNote, seatWithheldWords } from '../../../../../components/ClinicianSeat/ClinicianSeatField';
import FreeSeatKeeper from './FreeSeatKeeper.tsx';
import { ClinicianSeatRemovalDialog } from './ClinicianSeatRemovalDialog';
import { asksToGiveClinicianSeat } from '../../../../../components/ClinicianSeat/ClinicianSeatStatus';
import { holdBillingLimitPrompt, onBillingPaymentComplete, useBillingContext } from '../../../../../services/BillingContext.tsx';
import ClinicianSeatIncludes from './ClinicianSeatIncludes';
import { FormProvider, useForm } from 'react-hook-form';
import type { CodeableConcept, PractitionerRole } from 'fhir/r4';
import {
    AppHeader,
    StaffWorkspaceAssignment,
} from '../../../../../components';
import {
    useAuthServiceContext,
    usePractitionerRoleServiceContext,
    usePractitionerServiceContext,
    useStaffPermissionServiceContext,
} from '../../../../../services';
import {
    STAFF_ORGANIZATION_ROLE_SYSTEM,
    STAFF_WORKSPACES,
    type StaffWorkspace,
    WORKSPACE_COUPLED_ORG_ROLE_CODES,
    getWorkspacesAllowedByOrgRoles,
    getOrgRoleByCode,
    getPractitionerRoleDefaultWorkspace,
    getPractitionerRoleOrganizationCodings,
    getPractitionerRoleWorkspaces,
    getWorkspaceFormValue,
    getWorkspaceFormValues,
    getWorkspaceFromFormValue,
    reconcileCoupledAssignments,
    setPractitionerRoleWorkspaceAssignments,
    sortStaffWorkspaces,
    type StaffRoleOption,
} from '../../../../../utils/staffRoleCatalog.ts';

type WorkspaceFormValues = {
    workspaces: string[];
    defaultWorkspace: string;
};

// The seat save an admin confirmed: whose seat, on which roles, with which workspaces.
type SeatSaveTarget = { practitionerId: string; roleIds: string; workspaces: string };

const seatSaveTarget = (practitionerId: string | undefined, roles: PractitionerRole[], values: WorkspaceFormValues): SeatSaveTarget => ({
    practitionerId: practitionerId ?? '',
    roleIds: roles.map((role) => role.id ?? '').sort().join(','),
    workspaces: `${(values.workspaces ?? []).slice().sort().join(',')}|${values.defaultWorkspace ?? ''}`,
});

const sameSeatSaveTarget = (a: SeatSaveTarget, b: SeatSaveTarget): boolean =>
    Boolean(a.practitionerId) && a.practitionerId === b.practitionerId && a.roleIds === b.roleIds && a.workspaces === b.workspaces;

// Stripe has taken 65 s to reach our billing record; give it twice that before saying the seat is not assigned.
const SEAT_SETTLE_MS = 130_000;
const SEAT_SETTLE_POLL_MS = 5_000;

// NOT what the save uses any more: a Workspaces save changes workspaces only. Kept with its test until removed on purpose.
// Thin adapter over the shared reconciler for the Workspaces-tab save path: diffs the submitted
// (canonical) workspaces against the set the form was seeded with, so an unchecked workspace is an
// explicit removal rather than just "absent" - the additive coupling alone cannot tell the two
// apart. All coupling logic still lives in reconcileCoupledAssignments; do not reimplement it here.
// Exported so this diff/reconcile behaviour can be unit-tested without mounting the page.
export const reconcileWorkspacesTabSave = (
    currentOrgRoleCodes: string[],
    previouslyAssignedWorkspaces: StaffWorkspace[],
    submittedWorkspaces: StaffWorkspace[],
): { orgRoleCodes: string[]; workspaces: StaffWorkspace[] } => reconcileCoupledAssignments({
    orgRoleCodes: currentOrgRoleCodes,
    workspaces: submittedWorkspaces,
    removedWorkspaces: previouslyAssignedWorkspaces.filter(
        (workspace) => !submittedWorkspaces.includes(workspace),
    ),
});

// Applies the reconciled org-role codes to ONE role's `code` list: drop any coupled coding whose
// workspace is no longer assigned (so a coding-driven permission floor can never outlive its
// workspace), then add the coupled codings that are now required and missing.
//
// Only WORKSPACE_COUPLED_ORG_ROLE_CODES may EVER be added here. requiredOrgRoleCodes is seeded with
// the UNION of every role's codings (org roles are edited on the other tab, so they're read live),
// and this runs once per role - so an unfiltered add would copy one role's codings onto every other
// role. `physician` is the dangerous case: it flips isPatientFacingPractitionerRole, changes booking
// readiness, and auto-populates a SNOMED specialty on a role that was never clinical. The orphan
// strip above is already scoped to coupled codes; this mirrors it.
export const applyCoupledOrgRoleCodes = (
    existingConcepts: CodeableConcept[],
    requiredOrgRoleCodes: string[],
): CodeableConcept[] => {
    const requiredSet = new Set(requiredOrgRoleCodes);
    const retainedCode = existingConcepts.filter((concept) => {
        const coding = concept.coding?.[0];
        const code = coding?.code;
        const isOrphanedCoupledRole = coding?.system === STAFF_ORGANIZATION_ROLE_SYSTEM
            && Boolean(code)
            && WORKSPACE_COUPLED_ORG_ROLE_CODES.has(code as string)
            && !requiredSet.has(code as string);
        return !isOrphanedCoupledRole;
    });

    const existingCodes = new Set(
        retainedCode
            .map((concept) => concept.coding?.[0])
            .filter((coding) => coding?.system === STAFF_ORGANIZATION_ROLE_SYSTEM)
            .map((coding) => coding?.code),
    );
    const additions = requiredOrgRoleCodes
        .filter((code) => WORKSPACE_COUPLED_ORG_ROLE_CODES.has(code))
        .filter((code) => !existingCodes.has(code))
        .map((code) => getOrgRoleByCode(code))
        .filter((option): option is StaffRoleOption => Boolean(option))
        .map((option) => ({
            coding: [{
                system: option.system,
                code: option.code,
                display: option.display,
            }],
            text: option.display,
        }));

    return [...retainedCode, ...additions];
};

const StaffWorkspacesPage = () => {
    const { state } = useLocation() as {
        state?: { preselectWorkspace?: string };
    };
    const {
        USER_ROLES,
        availableWorkspaces,
        currentOrganization,
        getCognitoGroup,
        upsertCurrentUserPractitionerRole,
        removeCurrentUserPractitionerRole,
    } = useAuthServiceContext();
    const {
        practitionerState,
        setPractitionerState,
        setPractitionersList,
    } = usePractitionerServiceContext();
    const { updatePractitionerRole } = usePractitionerRoleServiceContext();
    const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
    const [saving, setSaving] = useState(false);
    const [success, setSuccess] = useState<string>();
    const [error, setError] = useState<string>();

    // Only true Cognito admins may grant or revoke the Admin workspace. A delegated staff:manage actor
    // (e.g. HR) manages every other workspace but cannot mint or remove admins.
    const isAdminActor = activeWorkspace === USER_ROLES.ADMIN;
    const holdsAdmin = !isAdminActor && (availableWorkspaces ?? []).some((workspace: string) => workspace === USER_ROLES.ADMIN);

    // - enabling a clinician SEAT is a separate authority from managing staff, because it commits
    // the practice to a recurring charge. `staff: manage` (which HR holds) is deliberately NOT enough.
    // The server enforces this independently in PractitionerRole put/post; this only decides whether the
    // control is offered, and a client-side gate is never the gate.

    // Active roles only: a deactivated role grants no workspace, and saving must not write onto it.
    const roles = useMemo(
        () => activeStaffRoles(practitionerState?.roles).filter(
            (role): role is PractitionerRole & { id: string } => Boolean(role.id),
        ),
        [practitionerState?.roles],
    );

    // Does this practice give the roles this person holds the practitioner workspace?
    //
    // FROM THE SAVED ROLES, because org roles are edited on the other tab - this one only assigns
    // workspaces, so the roles the token mint will read are exactly the ones already on the record.
    const practitionerWorkspaceGranted = useMemo(
        () => roleMayOpenPractitionerWorkspace({
            organization: currentOrganization,
            practitionerRoles: roles,
        }),
        [currentOrganization, roles],
    );
    const diagnosticsGranted = useMemo(
        () => codingsReachDiagnostics(currentOrganization, roles.flatMap((role) => getPractitionerRoleOrganizationCodings(role))),
        [currentOrganization, roles],
    );
    const recordsGranted = useMemo(
        () => hasRecordsInvitationAccess(currentOrganization, roles.flatMap((role) => getPractitionerRoleOrganizationCodings(role))),
        [currentOrganization, roles],
    );

    const assignedWorkspaces = useMemo(
        () => sortStaffWorkspaces(Array.from(new Set(
            roles.flatMap((role) => getPractitionerRoleWorkspaces(
                role,
                getCognitoGroup(role),
            )),
        ))),
        [getCognitoGroup, roles],
    );

    // The tab offers what this person's roles allow, across every role they hold here, and always what they
    // already hold, so nobody loses sight of a workspace they could not then take off.
    const allowedWorkspaces = useMemo(
        () => getWorkspacesAllowedByOrgRoles(roles.flatMap((role) => getPractitionerRoleOrganizationCodings(role))
            .map((coding) => coding.code)
            .filter((code): code is string => Boolean(code))),
        [roles],
    );
    const offeredWorkspaceKeys = useMemo(
        () => getWorkspaceFormValues(Array.from(new Set([...allowedWorkspaces, ...assignedWorkspaces]))),
        [allowedWorkspaces, assignedWorkspaces],
    );

    // The staff member's currently-saved Admin state - a non-admin actor may not change it.
    const originalHadAdmin = assignedWorkspaces.includes(STAFF_WORKSPACES.ADMIN);

    // - the saved clinician-seat state. ANY enabled role makes the person a clinician here:
    // the seat is per PERSON, and a human holding several roles in one org must not read as half-enabled.
    const savedClinicianEnabled = roles.some((role) => isClinicianEnabled(role));
    const [clinicianSeatOn, setClinicianSeatOn] = useState(savedClinicianEnabled);

    // Re-seed when the loaded staff member changes, or the toggle would show the previous person's state.
    useEffect(() => {
        setClinicianSeatOn(savedClinicianEnabled);
    }, [savedClinicianEnabled, practitionerState?.practitioner?.id]);


    const initialWorkspaceValues = useMemo<WorkspaceFormValues>(() => {
        const currentDefaultWorkspace = roles
            .map((role) => getPractitionerRoleDefaultWorkspace(
                role,
                getCognitoGroup(role),
            ))
            .find((workspace): workspace is StaffWorkspace => Boolean(workspace)) ||
            assignedWorkspaces[0];

        // Deep-link support: a preselected workspace (from the "fill a role" onboarding
        // launcher) is unioned into the assigned workspaces and used as the default only
        // when the staff member doesn't already have one. Absent nav state, this is a no-op.
        const baseWorkspaceFormKeys = getWorkspaceFormValues(assignedWorkspaces);
        const preselectFormKey = state?.preselectWorkspace && (allowedWorkspaces as string[]).includes(state.preselectWorkspace)
            ? getWorkspaceFormValue(state.preselectWorkspace)
            : '';
        const workspaceFormKeys = preselectFormKey && !baseWorkspaceFormKeys.includes(preselectFormKey)
            ? [...baseWorkspaceFormKeys, preselectFormKey]
            : baseWorkspaceFormKeys;
        const defaultWorkspaceFormKey = getWorkspaceFormValue(currentDefaultWorkspace) || preselectFormKey;

        return {
            workspaces: workspaceFormKeys,
            defaultWorkspace: defaultWorkspaceFormKey,
        };
    }, [allowedWorkspaces, assignedWorkspaces, getCognitoGroup, roles, state?.preselectWorkspace]);

    const methods = useForm<WorkspaceFormValues>({
        defaultValues: initialWorkspaceValues,
        mode: 'onChange',
    });
    const { handleSubmit, reset } = methods;

    /**
 * Is the Practitioner workspace ticked RIGHT NOW, in the form rather than in the saved record?
 *
 * A seat only ever belongs to a practitioner, so the checkbox below follows this live: untick
 * Practitioner and the seat option closes with it, in the same breath rather than at save time.
 * The save has its own version of this test and that one is the gate - a disabled control is a
 * hint, and this product does not trust hints.
 */
    const watchedWorkspaces = methods.watch('workspaces');
    const practitionerWorkspaceSelected = (watchedWorkspaces ?? [])
        .includes(getWorkspaceFormValue(STAFF_WORKSPACES.PRACTITIONER));

    const staffName = formatFhirHumanName(practitionerState?.practitioner?.name) || 'this staff member';

    // Drop a drafted seat the moment Practitioner is unticked, so the box cannot stay ticked-but-hidden
    // behind a workspace that is no longer selected and then be saved.
    //
    // A SAVED seat is deliberately left ticked here. Unticking Practitioner on somebody who HOLDS a seat
    // does remove it, but that is a removal and it goes through the confirmation like any other - if this
    // cleared the box, the screen would show the seat already gone before anybody had decided what
    // happens to that clinician's booked patients.
    useEffect(() => {
        if (!practitionerWorkspaceSelected && !savedClinicianEnabled) setClinicianSeatOn(false);
    }, [practitionerWorkspaceSelected, savedClinicianEnabled]);

    // §3 - "a confirmation that names the money. Never a silent charge on a toggle."
    //
    // The money already moves: the clinician-seat sweep reconciles the Stripe quantity hourly. So ticking
    // this box and pressing Save bills the practice $50/month within the hour, and the only warning was
    // the phrase "a paid seat" - it never said fifty dollars.
    // The confirm fires ONLY when the seat is being turned ON. Gating every save behind a money dialog
    // would train admins to dismiss it, which is how a confirmation stops protecting anything.
    const { addOnPricing, clinicianCount, clinicianCountSettling, refreshBilling, billingStatus, entitlements } = useBillingContext();
    const [pendingSeatConfirm, setPendingSeatConfirm] = useState<(() => void) | null>(null);
    const [seatRemovalOpen, setSeatRemovalOpen] = useState(false);
    // Whether the last save actually landed. The submit handler swallows its own failure so the form can
    // report it in place, which means an awaited `performSave()` resolves either way - and the removal
    // dialog must not close claiming success after cancelling a patient's appointment and then failing
    // to write the seat.
    const lastSaveSucceeded = useRef(false);
    // A seat save refused for want of a subscription, waiting for the checkout it opened. Paying is the
    // consent, so the seat is then written without asking again, but only for the same person, roles and
    // workspaces that were confirmed, and only once our own billing shows the subscription the server checks.
    const seatAwaitingPayment = useRef<SeatSaveTarget | null>(null);
    const [seatSettling, setSeatSettling] = useState<{ target: SeatSaveTarget; since: number; check: number } | null>(null);
    const [seatPaidUnassigned, setSeatPaidUnassigned] = useState<SeatSaveTarget | null>(null);
    const [resumeSeatSave, setResumeSeatSave] = useState(false);
    const currentSeatTarget = useRef<() => SeatSaveTarget>(() => seatSaveTarget(undefined, [], methods.getValues()));
    currentSeatTarget.current = () => seatSaveTarget(practitionerState?.practitioner?.id, roles, methods.getValues());
    const seatCharge = describeClinicianSeatCharge({
        enabledClinicians: clinicianCount,
        seatPriceCents: addOnPricing?.unitPriceCents?.clinicianSeats,
        // `free_basic` is a practice with no Stripe subscription, which is what decides whether this
        // save adds a line or opens a checkout. Null means the billing read has not answered, and
        // the sentence hedges rather than guessing at somebody's bill.
        hasSubscription: billingStatus === null ? undefined : billingStatus !== 'free_basic',
    });
    const canManageClinicianSeats = mayOfferClinicianSeat({
        canManageClinicians: canManage('clinicians'),
        isAdminActor,
        alreadySeated: savedClinicianEnabled,
        billingKnown: billingStatus !== null,
        seatCharge,
    });
    // Told, not silently absent - see NewUserPage. Somebody already holding a seat keeps the control instead.
    const clinicianSeatWithheld = !canManageClinicianSeats && !isAdminActor
        && (savedClinicianEnabled || billingStatus !== null || !canManage('clinicians'));

    useEffect(() => {
        reset(initialWorkspaceValues);
    }, [initialWorkspaceValues, reset]);

    const performSave = handleSubmit(async (values) => {
        lastSaveSucceeded.current = false;
        if (roles.length === 0) {
            setError('Add an organization role before assigning workspaces.');
            return;
        }

        let workspaces = values.workspaces
            .map((workspace) => getWorkspaceFromFormValue(workspace))
            .filter((workspace): workspace is StaffWorkspace => Boolean(workspace));

        // Admin guardrail: a non-admin actor may not grant OR revoke the Admin workspace. Regardless of what
        // the (locked) form submitted, pin Admin to the saved state.
        //
        // - THE SERVER NOW ENFORCES THIS TOO, and this comment used to say the opposite: "true
        // enforcement is a deferred server hardening item". It was accurate and it was the whole defect -
        // both layers were the browser, and neither survives a caller who does not use this form
        //. `utils/adminWorkspaceWriteGuard.ts` in the api
        // now restores the stored Admin assignment on both PUT and POST.
        //
        // THIS RE-PIN STAYS ANYWAY, and it is not redundant: it keeps the UI honest. Sending a value we
        // know the server will discard would make the screen claim a change it did not make - the same
        // reasoning the clinician flag records a few lines below.
        if (!isAdminActor) {
            workspaces = workspaces.filter((workspace) => workspace !== STAFF_WORKSPACES.ADMIN);
            if (originalHadAdmin) {
                workspaces.push(STAFF_WORKSPACES.ADMIN);
            }
        }

        const defaultWorkspace = getWorkspaceFromFormValue(values.defaultWorkspace);

        if (workspaces.length === 0 || !defaultWorkspace) {
            setError('Assign at least one workspace and choose a default workspace.');
            return;
        }

        const standing = workspaceStandingOf(currentOrganization, roles);
        if (newlyOpensNothing(standing, { ...standing, workspaces })) {
            setError(NO_OPEN_WORKSPACE_REASON);
            return;
        }

        setSaving(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            // allSettled, NOT all - AND THE DIFFERENCE IS A BILLING FACT.
            //
            // `Promise.all` rejects on the FIRST failure while every other write is already in flight, so
            // a person holding several roles here could end up with the seat flag changed on some and not
            // others. The screen then said "Failed ... Please try again" and nothing else, and the read
            // beside it (`roles.some(isClinicianEnabled)`) shows the person as SEATED if any one role kept
            // the flag. Half-seated, billed, and invisible on the screen that caused it.
            //
            // The comment on the seat write below already recognised this hazard - "every role this person
            // holds here is set together - clearing one while another still carries the flag would report
            // success on screen and leave them seated, billed and bookable" - and closed it by setting
            // them together. Setting them together is not the same as them all landing.
            //
            // So the failures are collected rather than raced: whatever DID land is kept, and the message
            // says which roles are wrong instead of inviting a blind retry.
            const settled = await Promise.allSettled(
                roles.map((role) => {
                    // Workspaces are hats, never access: this writes workspaces and leaves the role's
                    // codings exactly as stored, for every role. Org roles change on the Roles tab.
                    // The owner's Admin role cannot carry Practitioner once their clinician role does; writing it there is refused.
                    const roleWorkspaces = workspacesForRole(role, roles, workspaces);
                    let updatedRole = setPractitionerRoleWorkspaceAssignments(
                        role,
                        roleWorkspaces,
                        roleWorkspaces.includes(defaultWorkspace) ? defaultWorkspace : roleWorkspaces[0],
                    );

                    // - only send the flag when this actor may change it. An actor without the
                    // permission must leave it exactly as stored: the server would refuse the change
                    // anyway (applyClinicianFlagWriteGuard restores the stored value), but sending a
                    // value we know will be discarded makes the UI claim something it did not do.
                    // A SEAT ONLY EVER GOES ON A PRACTITIONER, and this is the gate rather than the
                    // checkbox below - a disabled control is a hint, not a rule.
                    //
                    // Spencer, 2026-08-27: "receptionist would never have a clinician seat. We should
                    // make it so they have to add a practitioner role before they can add a clinician
                    // seat to it." Found because a Receptionist role at Great River DID hold one, which
                    // is what made a receptionist bookable for a Consultation - the product was
                    // honouring a grant somebody made from this screen.
                    //
                    // Read off the submitted workspaces, so ticking the seat and then unticking
                    // Practitioner in the same save cannot slip through.
                    //
                    // IT NOW GOES BOTH WAYS. This used to pin an existing seat to its stored value and
                    // never revoke, because taking one away has to deal with that clinician's booked
                    // patients first and no flow did. That flow exists now, and it runs BEFORE this: by
                    // the time a removal reaches here the appointments have been cancelled or moved.
                    // The write is per ROLE and the seat is per PERSON, so every role this person holds
                    // here is set together - clearing one while another still carries the flag would
                    // report success on screen and leave them seated, billed and bookable.
                    if (canManageClinicianSeats) {
                        const isPractitioner = roleWorkspaces.includes(STAFF_WORKSPACES.PRACTITIONER);
                        updatedRole = setClinicianEnabled(updatedRole, clinicianSeatOn && isPractitioner);
                    }

                    // A seat the confirmation showed as the included, free one is sent as such, so the
                    // server stops rather than billing it if another seat took the included one meanwhile.
                    return updatePractitionerRole(updatedRole, {
                        expectIncludedSeat: isClinicianEnabled(updatedRole) && !savedClinicianEnabled
                            && seatCharge.chargeCents === 0,
                    });
                }),
            );

            const updatedRoles = settled
                .filter((outcome): outcome is PromiseFulfilledResult<PractitionerRole> => outcome.status === 'fulfilled')
                .map((outcome) => outcome.value);
            const failedRoleIds = roles
                .filter((_, index) => settled[index]?.status === 'rejected')
                .map((role) => role.id)
                .filter((id): id is string => Boolean(id));

            // Keyed by the role each was saved from: an authority edit can come back as a new role.
            const updatedRoleById = new Map<string, PractitionerRole>();
            settled.forEach((outcome, index) => {
                const sourceId = roles[index]?.id;
                if (outcome.status === 'fulfilled' && sourceId) updatedRoleById.set(sourceId, outcome.value);
            });

            setPractitionerState((current) => current
                ? { ...current, roles: replaceSavedRoles(current.roles, updatedRoleById) }
                : current,
            );
            setPractitionersList((current) => current.map((item) =>
                item.practitioner.id === practitionerState?.practitioner.id
                    ? { ...item, roles: replaceSavedRoles(item.roles, updatedRoleById) }
                    : item,
            ));
            replacedSourceRoles(roles, updatedRoleById).forEach((role) => removeCurrentUserPractitionerRole(role));
            updatedRoles.forEach((role) => {
                upsertCurrentUserPractitionerRole(role);
                notifyPractitionerRolesChanged(role);
            });

            // WAS SET UNCONDITIONALLY, AND `handleSeatRemovalConfirmed` READS IT to decide whether the
            // removal dialog may close. A save where every write was refused therefore closed the dialog
            // reporting success, having already cancelled that clinician's appointments - the patients
            // moved and the seat still billing.
            const seatWasChanging = canManageClinicianSeats
                && clinicianSeatOn !== roles.some((role) => isClinicianEnabled(role));
            const outcome = describeWorkspaceSaveOutcome({
                totalRoles: roles.length,
                failedRoles: failedRoleIds.length,
                seatWasChanging,
                failure: settled
                    .find((result): result is PromiseRejectedResult => result.status === 'rejected')
                    ?.reason,
            });

            lastSaveSucceeded.current = outcome.saved;

            // THE SEAT IS A BILLING FACT, so tell the billing read it has moved.
            //
            // A websocket handler now listens for practitionerrole writes and refreshes for anybody with
            // the app open, which is what covers a SECOND administrator watching this practice. This call
            // covers the person who made the change, deterministically, without depending on a socket
            // being connected or on the server echoing an event back to its own originator - and that
            // person is the one who walks straight to Subscription to check the charge stopped.
            //
            // Deliberately not awaited, and deliberately unconditional. On a refusal it is doing more
            // than a courtesy: the seat did NOT move, and this is what makes the count on screen agree
            // with what the server will say next time anybody asks. Failing it must never turn a
            // completed save into an error, nor a refusal into a second one.
            void refreshBilling({ seatChanged: true });

            // A PARTIAL SAVE IS NOT A SUCCESS AND IT IS NOT A PLAIN FAILURE EITHER, so it says which.
            //
            // Some roles were written and some were not. The dangerous half is the seat: if it was being
            // changed, this person may now be enabled on one role and not another, which bills and reads
            // as seated while being partly untrue. "Please try again" would hide exactly that, and a retry
            // re-sends the roles that already landed.
            // The included seat went to somebody else between the confirmation and the save. Nothing
            // was billed: read the price again and ask again.
            if (settled.some((result) => result.status === 'rejected' && isSeatPriceChanged(result.reason))) {
                await Promise.resolve(refreshBilling({ seatChanged: true })).catch(() => undefined);
                setError('Your included clinician seat is already in use, so this seat is paid. Review the price and confirm again.');
                setPendingSeatConfirm(() => () => { void performSave(); });
                return;
            }

            seatAwaitingPayment.current = seatWasChanging && clinicianSeatOn && settled.some(
                (result) => result.status === 'rejected' && (result.reason as { status?: number } | null)?.status === 402,
            ) ? seatSaveTarget(practitionerState?.practitioner?.id, roles, values) : null;

            if (!outcome.saved) {
                // THE SCREEN HAS TO AGREE WITH THE RECORD AGAIN. The toggle is draft state, so a refused
                // removal leaves it showing OFF while the person is still seated and still billed - the
                // same disagreement the refusal exists to end, now living in the browser instead of the
                // server. Only a TOTAL failure may be snapped back: after a partial some roles did move,
                // and the stored value is genuinely ambiguous until the reader looks.
                if (failedRoleIds.length >= roles.length) {
                    setClinicianSeatOn(savedClinicianEnabled);
                }

                // Refused only because the seat is not paid for yet: the checkout opens next, so say what it is for.
                const onlySeatUnpaid = seatAwaitingPayment.current !== null && failedRoleIds.length >= roles.length
                    && settled.every((result) => result.status === 'fulfilled' || (result.reason as { status?: number } | null)?.status === 402);
                setError(onlySeatUnpaid ? `Nothing was saved yet. Pay for the clinician seat to add ${staffName}.` : outcome.error);
                return;
            }

            // Stays until dismissed or the next save, so a save is never missed.
            setSuccess('Workspaces saved.');
        } catch (saveError) {
            console.error('Failed to update workspace assignments:', saveError);
            setError('We could not save the workspaces. Try again.');
        } finally {
            setSaving(false);
        }
    });

    // The confirmation gates the SAVE, not the checkbox. Ticking a box is a draft; the charge is
    // the consequence of committing it, and that is the moment an admin must be told the amount.
    // - `event.preventDefault()` IS THE WHOLE POINT OF THE PARAMETER. Without it this handler
    // ran and the browser ALSO performed its native submit: a GET to the current URL, i.e. a full reload of
    // the WordPress page this app is mounted in. The save was abandoned mid-flight, the form reset to its
    // saved values, and the screen came back looking untouched.
    // To the person clicking it that is indistinguishable from "the Save button does nothing" - which is
    // exactly how this screen was described when it was measured.
    // It was the ONLY `<form onSubmit>` in the app missing this; the other DOM form (CareTeamsPage)
    // takes the event and prevents it. `everyFormPreventsNativeSubmit.test.ts` now pins the class.
    const handleSave = (event?: React.FormEvent) => {
        event?.preventDefault();
        const turningOn = shouldConfirmClinicianSeatCharge({ draftEnabled: clinicianSeatOn, savedEnabled: savedClinicianEnabled, canManageSeats: canManageClinicianSeats });
        if (turningOn) {
            setPendingSeatConfirm(() => () => { void performSave(); });
            return;
        }

        // Taking a seat away is gated too, and by more than a sentence: the dialog reads that clinician's
        // calendar and will not let the save through until the booked patients have somewhere to go.
        const turningOff = shouldConfirmClinicianSeatRemoval({
            draftEnabled: clinicianSeatOn,
            practitionerWorkspaceSelected,
            savedEnabled: savedClinicianEnabled,
            canManageSeats: canManageClinicianSeats,
        });
        if (turningOff) {
            setSeatRemovalOpen(true);
            return;
        }

        void performSave();
    };

    // A waiting seat belongs to the person it was confirmed for; moving to another record drops it.
    useEffect(() => {
        seatAwaitingPayment.current = null;
        setSeatSettling(null);
        setSeatPaidUnassigned(null);
    }, [practitionerState?.practitioner?.id]);

    useEffect(() => onBillingPaymentComplete((upgradeTarget) => {
        const waiting = seatAwaitingPayment.current;
        if (upgradeTarget !== 'clinicianSeats' || !waiting) return;
        seatAwaitingPayment.current = null;
        setError(undefined);
        if (!sameSeatSaveTarget(waiting, currentSeatTarget.current())) return;
        setSeatPaidUnassigned(null);
        setSeatSettling({ target: waiting, since: Date.now(), check: 0 });
    }), []);

    // Stripe accepts the payment before its webhook gives the practice a subscription, and the server
    // refuses the seat until then. Writing it early would only open another checkout, so wait for our own
    // billing to show the subscription, and say so plainly if it does not arrive.
    useEffect(() => {
        if (!seatSettling) return;
        if (billingStatus && billingStatus !== 'free_basic') {
            setSeatSettling(null);
            if (!sameSeatSaveTarget(seatSettling.target, currentSeatTarget.current())) return;
            setClinicianSeatOn(true);
            setResumeSeatSave(true);
            return;
        }
        if (Date.now() - seatSettling.since >= SEAT_SETTLE_MS) {
            setSeatSettling(null);
            setSeatPaidUnassigned(seatSettling.target);
            return;
        }
        const timer = window.setTimeout(() => {
            void Promise.resolve(refreshBilling()).catch(() => undefined)
                .then(() => setSeatSettling((settling) => settling && { target: settling.target, since: settling.since, check: settling.check + 1 }));
        }, seatSettling.check === 0 ? 0 : SEAT_SETTLE_POLL_MS);
        return () => window.clearTimeout(timer);
    }, [seatSettling, billingStatus, refreshBilling]);

    useEffect(() => {
        if (!resumeSeatSave || !clinicianSeatOn) return;
        setResumeSeatSave(false);
        const target = currentSeatTarget.current();
        const release = holdBillingLimitPrompt('clinicianSeats');
        void performSave().finally(release).then(() => {
            if (lastSaveSucceeded.current) return;
            // Paid for, not written: offer the write again rather than another checkout.
            seatAwaitingPayment.current = null;
            setSeatPaidUnassigned(target);
        });
    }, [resumeSeatSave, clinicianSeatOn, performSave]);

    const retryPaidSeat = () => {
        if (!seatPaidUnassigned) return;
        setError(undefined);
        setSeatPaidUnassigned(null);
        setSeatSettling({ target: seatPaidUnassigned, since: Date.now(), check: 0 });
    };

    /**
 * Write the seat away, once the dialog has dealt with the booked patients.
 *
 * IT THROWS ON FAILURE, DELIBERATELY. The submit handler reports its own errors in place and
 * resolves either way, so an awaited call cannot tell a written seat from a failed one - and the
 * dialog would close on a green note having just cancelled somebody's appointment for nothing.
 */
    // "Give clinician seat" from the staff row or record header arrives here: tick the seat, then ask the
    // same price question Save would. Two steps because the confirm must capture a render where the seat
    // is already on. Waits for billing so the question states the real amount.
    const grantRequested = asksToGiveClinicianSeat(state);
    const grantHandled = useRef(false);
    const [grantPending, setGrantPending] = useState(false);
    const [grantRefused, setGrantRefused] = useState(false);
    useEffect(() => {
        if (!grantRequested || grantHandled.current || roles.length === 0) return;
        if (savedClinicianEnabled) {
            grantHandled.current = true;
            return;
        }
        // The press came from a workspace that cannot add this seat: say so at the top instead of doing nothing.
        if (!canManageClinicianSeats && billingStatus !== null) {
            grantHandled.current = true;
            setGrantRefused(true);
            return;
        }
        if (!canManageClinicianSeats || !practitionerWorkspaceSelected || billingStatus === null) return;
        grantHandled.current = true;
        setClinicianSeatOn(true);
        setGrantPending(true);
    }, [grantRequested, roles.length, savedClinicianEnabled, canManageClinicianSeats,
        practitionerWorkspaceSelected, billingStatus]);
    useEffect(() => {
        if (!grantPending || !clinicianSeatOn) return;
        setGrantPending(false);
        document.getElementById('clinician-seat')?.scrollIntoView?.({ block: 'center' });
        handleSave();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [grantPending, clinicianSeatOn]);

    const handleSeatRemovalConfirmed = async () => {
        await performSave();
        if (!lastSaveSucceeded.current) {
            throw new Error(
                'The appointments were dealt with, but the clinician seat could not be removed. Save again.',
            );
        }
    };

    return (
        <FormProvider {...methods}>
            {practitionerState?.practitioner && (
                <ClinicianSeatRemovalDialog
                    open={seatRemovalOpen}
                    practitioner={practitionerState.practitioner}
                    roles={roles}
                    staffName={staffName}
                    onOpenChange={setSeatRemovalOpen}
                    onConfirmed={handleSeatRemovalConfirmed}
                    billingStatus={billingStatus}
                    enabledClinicians={clinicianCountSettling ? undefined : clinicianCount}
                    seatPriceCents={addOnPricing?.unitPriceCents?.clinicianSeats}
                />
            )}
            <ClinicianSeatConfirmDialog
                open={pendingSeatConfirm !== null}
                onOpenChange={(open) => { if (!open) setPendingSeatConfirm(null); }}
                seatCharge={seatCharge}
                onConfirm={() => {
                    const run = pendingSeatConfirm;
                    setPendingSeatConfirm(null);
                    run?.();
                }}
            />
            <form onSubmit={handleSave}>
                <AppHeader showBackButton={false}>
                    <button
                        className={`btn btn-green${saving ? ' btn-busy' : ''}`}
                        type="submit"
                        disabled={saving || roles.length === 0}
                    >
                        Save
                    </button>
                </AppHeader>

                {success && (
                    <>
                        <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                            {success}
                        </DismissibleAlert>
                        <Spacer margin="4" />
                    </>
                )}

                {error && (
                    <>
                        <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                            {error}
                        </DismissibleAlert>
                        <Spacer margin="4" />
                    </>
                )}

                {grantRefused && (
                    <>
                        <DismissibleAlert status="warning" onDismiss={() => setGrantRefused(false)}>
                            {seatWithheldWords({ free: seatCharge.chargeCents === 0, holdsAdmin, managesClinicians: canManage('clinicians') })}
                        </DismissibleAlert>
                        <Spacer margin="4" />
                    </>
                )}

                <OwnerClinicianRoleNotice practitionerId={practitionerState?.practitioner?.id} roles={roles} onAdded={(role) => {
                    setPractitionerState((previous) => previous ? { ...previous, roles: [...previous.roles.filter((item) => item.id !== role.id), role] } : previous);
                    upsertCurrentUserPractitionerRole(role);
                }} />

                {seatSettling && (
                    <>
                        <DismissibleAlert status="info">
                            Payment received. The clinician seat for {staffName} is assigned as soon as your subscription is active.
                        </DismissibleAlert>
                        <Spacer margin="4" />
                    </>
                )}

                {seatPaidUnassigned && !seatSettling && (
                    <>
                        <DismissibleAlert status="warning">
                            Your payment went through, but the clinician seat for {staffName} is not assigned yet.{' '}
                            <button type="button" className="btn btn-blue-ghost" onClick={retryPaidSeat} disabled={saving}>
                                Assign the seat now
                            </button>
                        </DismissibleAlert>
                        <Spacer margin="4" />
                    </>
                )}

                {roles.length === 0 ? (
                    <DismissibleAlert status="info">
                        Add an organization role before assigning workspaces to this staff member.
                    </DismissibleAlert>
                ) : (
                    <Card>
                            {canManageClinicianSeats && (
                                <ClinicianSeatField
                                    className="mb-4 pb-4 border-b border-border"
                                    headingLevel={3}
                                    checked={clinicianSeatOn}
                                    onCheckedChange={setClinicianSeatOn}
                                    practitionerWorkspaceSelected={practitionerWorkspaceSelected}
                                    savedEnabled={savedClinicianEnabled}
                                    disabled={saving}
                                />
                            )}
                            {clinicianSeatWithheld && (
                                <ClinicianSeatField
                                    className="mb-4 pb-4 border-b border-border"
                                    headingLevel={3}
                                    checked={savedClinicianEnabled}
                                    onCheckedChange={() => undefined}
                                    practitionerWorkspaceSelected
                                    disabled
                                />
                            )}
                            {clinicianSeatWithheld && (
                                <ClinicianSeatWithheldNote
                                    holdsAdmin={holdsAdmin}
                                    managesClinicians={canManage('clinicians')}
                                    practitionerWorkspaceSelected={practitionerWorkspaceSelected}
                                    free={seatCharge.chargeCents === 0}
                                    seated={savedClinicianEnabled}
                                />
                            )}
                            <FreeSeatKeeper practitionerId={practitionerState?.practitioner?.id} staffName={staffName}
                                seated={savedClinicianEnabled} mayChoose={canManageClinicianSeats} />
                            <ClinicianSeatIncludes seated={savedClinicianEnabled} entitlements={entitlements} />

                            <p className="ak-status-line">
                                Access comes from roles. To change access, or to offer another workspace, use the Roles &amp; Specialties tab.
                            </p>
                            <StaffWorkspaceAssignment
                                headingLevel={3}
                                disabled={saving}
                                rolesFollowWorkspaces={false}
                                offeredWorkspaceKeys={offeredWorkspaceKeys}
                                lockedWorkspaceKeys={isAdminActor
                                    ? []
                                    : [getWorkspaceFormValue(STAFF_WORKSPACES.ADMIN)]}
                                practitionerWorkspaceGranted={practitionerWorkspaceGranted}
                                diagnosticsGranted={diagnosticsGranted}
                                recordsGranted={recordsGranted}
                            />
                    </Card>
                )}
            </form>
        </FormProvider>
    );
};

export default StaffWorkspacesPage;
