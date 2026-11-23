import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { replaceSavedRoles, replacedSourceRoles } from '../../../../../../utils/replacedRoles';
import { rolesForOrganization } from '../../../../../../utils/practitionerRoleOrgScope';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../../../../../../components/ui/flex';
import { Text } from '../../../../../../components/ui/text';
import { Spacer } from '../../../../../../components/ui/spacer';
import { Modal } from '../../../../../../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { Coding, Practitioner, PractitionerRole, Reference } from 'fhir/r4';
import { Check, FileText, Trash2 } from 'lucide-react';
import {
    IValueSet,
    useAuthServiceContext,
    usePractitionerRoleServiceContext,
    usePractitionerServiceContext,
    useValueSetServiceContext
} from '../../../../../../services';
import { AppHeader, HistoryNavigator, ProfileLayoutContainer, ScrollableTab, FhirPractitionerRole, operationStatusToast } from '../../../../../../components';
import { useFhirPractitionerRoleTargetedBroadcast } from '../../../../../../hooks';
import { getOrganizationSetupMissingItems, isOrganizationSetupComplete } from '../../../../../../utils/organizationSetup';
import { useFhirLocations } from '../../../../../../hooks/useFhirLocations';
import { onlySites } from '../../../../../../utils/roomLocation';
import { defaultRoleLocationPatch } from '../../../../../../utils/locationAssignments';
import {
    STAFF_ORGANIZATION_ROLE_SYSTEM,
    STAFF_WORKSPACES,
    WORKSPACE_COUPLED_ORG_ROLE_CODES,
    type StaffWorkspace,
    getAuthenticationGroupForWorkspace,
    getOrgRoleByCode,
    getPractitionerRoleDefaultWorkspace,
    getPractitionerRoleOrganizationCodings,
    getPractitionerRoleWorkspaces,
    getRequiredWorkspacesForOrgRoleCodes,
    getWorkspaceFormValue,
    getWorkspaceFormValues,
    getWorkspaceFromFormValue,
    getWorkspaceLabel,
    reconcileCoupledAssignments,
    setPractitionerRoleWorkspaceAssignments,
} from '../../../../../../utils/staffRoleCatalog.ts';
import { describeWriteFailure } from '../../../../../../utils/fetchFailureMessage';
import { useClinicianSeatCreate } from '../../../../../../hooks/useClinicianSeatCreate';
import { SavedClinicianSeatActions } from '../../../../../../components/ClinicianSeat/SavedClinicianSeatActions';
import { isSaveRetired } from '../../../../../../utils/saveOperation';
import { useSeatAfterPayment } from '../../../../../../hooks/useSeatAfterPayment';
import { isBillingLimitRefusal } from '../../../../../../utils/billingLimitRefusal';
import { activeStaffRoles } from '../../../../../../utils/activeStaffRoles';
import { heldPractitionerRoles } from '../../../../../../utils/heldPractitionerRoles';
import { NO_OPEN_WORKSPACE_REASON, newlyOpensNothing, workspaceStandingOf } from '../../../../../../utils/staff/practitionerInvitationAccess';
import { SandboxRoleNote } from '../../../../../../components/SandboxMode/SandboxRoleNote';

// Thin adapter over the shared reconciler for the Roles & Specialties edit save path: diffs the
// submitted org-role codes against what the form loaded with (the additive coupling alone cannot
// tell "the code was never there" from "the code was just removed" - only an explicit
// removedOrgRoleCodes signal can), then converts workspace FORM keys to canonical and back. Mirrors
// reconcileRolesAndWorkspaces (NewUserPage.tsx) for the create path - all coupling logic still lives
// in reconcileCoupledAssignments; do not reimplement it here. Exported so the diff/reconcile
// behaviour can be unit-tested without mounting the page.
export const reconcileEditedRolesAndWorkspaces = (
    loadedCodings: Array<{ code?: string }>,
    submittedCodings: Array<{ code?: string; system?: string; display?: string }>,
    workspaceFormKeys: string[],
) => {
    const loadedCodes = new Set(
        loadedCodings.map((coding) => coding.code).filter((code): code is string => Boolean(code)),
    );
    const submittedCodes = submittedCodings
        .map((coding) => coding.code)
        .filter((code): code is string => Boolean(code));
    const removedOrgRoleCodes = Array.from(loadedCodes).filter(
        (code) => !submittedCodes.includes(code),
    );

    const canonicalWorkspaces = workspaceFormKeys
        .map((key) => getWorkspaceFromFormValue(key))
        .filter((workspace): workspace is StaffWorkspace => Boolean(workspace));

    const { workspaces } = reconcileCoupledAssignments({
        orgRoleCodes: submittedCodes,
        workspaces: canonicalWorkspaces,
        removedOrgRoleCodes,
    });

    // The coupled half of what the user removed, surfaced so the caller can (a) cascade the strip to
    // the staff member's OTHER roles and (b) refuse a save that would leave zero workspaces. Derived
    // from the same map as the reconcile itself, never hand-listed.
    const removedCoupledOrgRoleCodes = removedOrgRoleCodes.filter(
        (code) => WORKSPACE_COUPLED_ORG_ROLE_CODES.has(code),
    );
    const removedWorkspaces = getRequiredWorkspacesForOrgRoleCodes(removedCoupledOrgRoleCodes);

    return {
        // Workspaces never add roles: an admin holds every workspace, and each would save its job role here.
        codings: submittedCodings,
        workspaceFormKeys: workspaces.map(getWorkspaceFormValue),
        removedCoupledOrgRoleCodes,
        removedWorkspaces,
    };
};

// Create-path adapter. A create has no prior saved state, so there is no removal signal - the
// submitted org-role codes and the workspaces inherited from the practitioner's OTHER roles simply
// reconcile additively through the same shared reconciler. Routing the create through the SAME
// adapter is the whole point: the Roles tab reopens in create mode whenever the staff member holds no
// role yet (PractitionerRolesPage falls back to 'new'), and picking "Billing Specialist" there
// promises "Also assigns the Billing workspace" in the picker. Without this the role saved with a
// `billing:manage` permission floor and no Billing workspace to authorize it.
export const reconcileNewRoleAndWorkspaces = (
    submittedCodings: Array<{ code?: string; system?: string; display?: string }>,
    inheritedWorkspaceFormKeys: string[],
) => reconcileEditedRolesAndWorkspaces([], submittedCodings, inheritedWorkspaceFormKeys);

// IMPORTANT 1 fix: the confirm-time predicate behind evaluateCoupledRoleRemoval below (passed into
// StaffRoleAssignmentFields as evaluateCoupledRoleRemoval). Runs the SAME reconciler the save-time
// guard uses (reconcileEditedRolesAndWorkspaces), against the form's CURRENT values with `removedCode`
// pulled out of the submitted codings one step early - so the coupled-removal confirm dialog can know,
// BEFORE it offers "Remove both", whether completing the removal would leave zero workspaces. Exported
// so this can be unit-tested without mounting the page or the dialog.
export const wouldCoupledRoleRemovalEmptyWorkspaces = (
    loadedCodings: Coding[],
    currentCodings: Array<{ code?: string; system?: string; display?: string }>,
    currentWorkspaceFormKeys: string[],
    removedCode: string,
): { blocked: boolean; removedWorkspaces: StaffWorkspace[] } => {
    const codingsAfterRemoval = currentCodings.filter((entry) => entry.code !== removedCode);

    const { removedWorkspaces, workspaceFormKeys } = reconcileEditedRolesAndWorkspaces(
        loadedCodings,
        codingsAfterRemoval,
        currentWorkspaceFormKeys,
    );

    return {
        blocked: removedWorkspaces.length > 0 && workspaceFormKeys.length === 0,
        removedWorkspaces,
    };
};

// Removing a coupled pair has to clear it from EVERY role the staff member holds, not just the one
// this tab edits (roles[0]). The Workspaces tab reads the UNION across all roles and the server
// resolves the permission floor from ANY role's coding, so stripping only roles[0] leaves the floor
// standing and the union still reporting the workspace assigned - a revoke that was accepted and did
// nothing. Returns undefined when the role carries neither half (nothing to write).
export const stripCoupledAssignmentsFromRole = (
    role: PractitionerRole,
    removedOrgRoleCodes: string[],
    removedWorkspaces: StaffWorkspace[],
    fallbackGroup?: string,
): PractitionerRole | undefined => {
    const removedCodes = new Set(removedOrgRoleCodes);
    const removedWorkspaceSet = new Set(removedWorkspaces);
    const existingCode = role.code ?? [];

    const retainedCode = existingCode.filter((concept) => {
        const coding = concept.coding?.[0];
        const code = coding?.code;
        return !(
            coding?.system === STAFF_ORGANIZATION_ROLE_SYSTEM &&
            Boolean(code) &&
            removedCodes.has(code as string)
        );
    });
    const currentWorkspaces = getPractitionerRoleWorkspaces(role, fallbackGroup);
    const retainedWorkspaces = currentWorkspaces.filter(
        (workspace) => !removedWorkspaceSet.has(workspace),
    );

    const codeChanged = retainedCode.length !== existingCode.length;
    const workspacesChanged = retainedWorkspaces.length !== currentWorkspaces.length;

    if (!codeChanged && !workspacesChanged) return undefined;

    const currentDefault = getPractitionerRoleDefaultWorkspace(role, fallbackGroup);
    const nextDefault = currentDefault && retainedWorkspaces.includes(currentDefault)
        ? currentDefault
        : retainedWorkspaces[0];
    const withWorkspaces = workspacesChanged
        ? setPractitionerRoleWorkspaceAssignments(role, retainedWorkspaces, nextDefault)
        : role;

    return {
        ...withWorkspaces,
        code: retainedCode.length > 0 ? retainedCode : undefined,
    };
};

export const describeRoleDeleteFailure = (error: unknown): string =>
    describeWriteFailure(error, 'We could not delete this staff role');

const EditPractitionerRolePage = ({ roleId }: { roleId?: string } = {}) => {
    // Rendered both as a route (`/roles/:practitionerRoleId`) and inline in the Roles tab (roleId prop = the
    // practitioner's identity role). The prop wins when provided.
    const { practitionerRoleId: routeRoleId } = useParams<{ practitionerRoleId: string }>();
    const practitionerRoleId = roleId ?? routeRoleId;
    const navigate = useNavigate();
    const {
        wpOrganization,
        getCognitoGroup,
        upsertCurrentUserPractitionerRole,
        removeCurrentUserPractitionerRole
    } = useAuthServiceContext();
    const {
        transformToFhirPractitionerRole,
        transformFromFhirPractitionerRole,
        updatePractitionerRole,
        deletePractitionerRole,
    } = usePractitionerRoleServiceContext();
    const { practitionerState, setPractitionerState, setPractitionersList } = usePractitionerServiceContext();
    const onlyRoleHere = !rolesForOrganization(practitionerState?.roles, wpOrganization.current?.id)
        .some((role) => role.id !== practitionerRoleId);
    const { daysOfWeek } = useValueSetServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [practitionerRole, setPractitionerRole] = useState<PractitionerRole | undefined>();
    const [showDeleteModal, setShowDeleteModal] = useState(false);

    const [progress, setProgress] = useState<string>();
    const seatCreation = useClinicianSeatCreate({ active: true, practitionerId: practitionerState?.practitioner.id,
        roleId: practitionerRoleId, editor: 'role-page' });
    useEffect(() => {
        setProgress(undefined); setSuccess(undefined); setError(undefined); setSubmitting(false);
        setPractitionerRole(undefined);
    }, [practitionerRoleId, practitionerState?.practitioner.id, wpOrganization.current?.id]);
    const isNew = practitionerRoleId === 'new';
    const spacerMargin = '24px';
    const organizationSetupMissingItems = getOrganizationSetupMissingItems(wpOrganization.current);
    const organizationSetupComplete = isOrganizationSetupComplete(wpOrganization.current);
    // - only to DEFAULT a new role's location (see the create branch below). Deliberately NOT
    // used to gate this page: unlike Add Staff, this surface also EDITS existing roles, and blocking it
    // on org setup would lock an org out of maintaining staff it already has.
    const { locationsList } = useFhirLocations();
    const orgSites = onlySites(locationsList);

    const methods = useForm({
        defaultValues: {
            workspaces: [],
            defaultWorkspace: '',
            active: true,
            organization: null,
            code: [],
            primaryOrganizationRole: '',
            leadershipDesignations: [],
            trainingLevel: null,
            specialty: [],
            extension: [],
            location: [],
            allLocations: true,
            healthcareService: [],
            telecom: [],
            alwaysAvailable: true,
            availabilityExceptions: '',
            availableTime: daysOfWeek.map((dayOfWeek: IValueSet) => ({
                available: true,
                daysOfWeek: [dayOfWeek.code],
                allDay: true,
                availableStartTime: '00:00',
                availableEndTime: '23:59'
            })),
            notAvailable: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((practitionerRole: PractitionerRole) => {
        reset(transformFromFhirPractitionerRole(practitionerRole));
        setPractitionerRole(practitionerRole);
    }, [transformFromFhirPractitionerRole, reset]);

    useFhirPractitionerRoleTargetedBroadcast({
        practitionerRole,
        practitionerRoleId,
        onUpdate: (updatedPractitionerRole) => {
            init(updatedPractitionerRole);
            upsertCurrentUserPractitionerRole(updatedPractitionerRole);

            setPractitionerState((prev) =>
                prev ? {
                    practitioner: prev.practitioner,
                    roles: prev.roles.map(p => p.id === updatedPractitionerRole.id ? updatedPractitionerRole : p)
                } : prev
            );

            setPractitionersList(prev =>
                prev.map(item =>
                    item.practitioner.id === practitionerState?.practitioner.id
                        ? { ...item, roles: item.roles.map(p => p.id === updatedPractitionerRole.id ? updatedPractitionerRole : p) }
                        : item
                )
            );
        },
        onDelete: () => {
            if (practitionerRole) {
                removeCurrentUserPractitionerRole(practitionerRole);
            }
            navigate('..', { relative: 'path' });
        }
    });

    useEffect(() => {
        const loadPractitionerRole = async () => {
            if (isNew || practitionerRole || !practitionerState) return;

            const role: PractitionerRole = practitionerState?.roles.find(role => role.id === practitionerRoleId) as PractitionerRole;

            if (role) {
                init(role);
            }
        };

        loadPractitionerRole();
    }, [practitionerRole, practitionerState, practitionerRoleId, init]);

    // IMPORTANT 1 fix: evaluated by StaffRoleAssignmentFields BEFORE it offers the "Remove both" confirm
    // for a coupled role, so the dialog itself never promises a removal the submit-time guard below can
    // refuse. Simulates that same guard against the form's CURRENT (pre-removal) values - the identical
    // reconciler (reconcileEditedRolesAndWorkspaces), the identical inputs shape, just with `code` run
    // one removal ahead. Undefined on the create path (isNew): a brand-new role has no PractitionerRole
    // of its own yet, so its onSubmit branch never reads this tab's `workspaces` field at all - it
    // inherits from the practitioner's OTHER roles (falling back to Generic) - so "would leave zero
    // workspaces" cannot arise there, and StaffRoleAssignmentFields keeps its plain "Remove both" flow.
    const evaluateCoupledRoleRemoval = isNew ? undefined : (code: string) => {
        const currentCode = (methods.getValues('code') ?? []) as Array<{ code?: string; system?: string; display?: string }>;
        const currentWorkspaceKeys = (methods.getValues('workspaces') ?? []) as string[];

        const { blocked, removedWorkspaces } = wouldCoupledRoleRemovalEmptyWorkspaces(
            getPractitionerRoleOrganizationCodings(practitionerRole),
            currentCode,
            currentWorkspaceKeys,
            code,
        );

        if (!blocked) return { blocked: false };

        const removedWorkspaceLabels = removedWorkspaces
            .map((workspace) => getWorkspaceLabel(workspace))
            .join(', ');

        return {
            blocked: true,
            reason: `Removing this role would also remove the ${removedWorkspaceLabels} workspace, which would leave no workspace assigned. Assign another workspace on the Workspaces tab first, then remove this role.`,
        };
    };

    // A new role refused for checkout, whose seat is confirmed here once that checkout is paid.
    const heldForPayment = useRef(false);
    const onSubmit = async (data: { code?: Coding[]; workspaces?: string[]; location?: Reference[]; [key: string]: unknown },
        mode: 'check' | 'resume' = 'resume') => {
        if (!organizationSetupComplete) {
            setError(`Complete primary organization information before assigning staff roles. Missing: ${organizationSetupMissingItems.join(', ')}.`);
            return;
        }

        if (!wpOrganization.current) {
            setError('We could not find your practice. Try again.');
            return;
        }

        const organization = wpOrganization.current;
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        const operationToastId = operationStatusToast.saving();
        const owner = seatCreation.beginSave();
        let clearScheduled = false;
        try {
            owner.admit();
            setProgress(undefined);
            const roleFormData = { ...data };
            delete roleFormData.role;
            // A new role inherits workspaces from active roles only, never from a deactivated one.
            const existingRoles = activeStaffRoles(practitionerState?.roles);
            const inheritedWorkspaces = Array.from(new Set(
                existingRoles.flatMap((existingRole) =>
                    getPractitionerRoleWorkspaces(
                        existingRole,
                        getCognitoGroup(existingRole),
                    ),
                ),
            ));
            const inheritedDefaultWorkspace = existingRoles
                .map((existingRole) => getPractitionerRoleDefaultWorkspace(
                    existingRole,
                    getCognitoGroup(existingRole),
                ))
                .find(Boolean) ||
                inheritedWorkspaces[0] ||
                STAFF_WORKSPACES.GENERIC;
            const inheritedWorkspaceFormValues = getWorkspaceFormValues(
                inheritedWorkspaces.length > 0
                    ? inheritedWorkspaces
                    : [inheritedDefaultWorkspace],
            );
            const inheritedDefaultWorkspaceFormValue = getWorkspaceFormValue(
                inheritedDefaultWorkspace,
            );
            let result: PractitionerRole;

            if (isNew) {
                // The create path reconciles too. The Roles tab reopens in create mode whenever the
                // staff member holds no PractitionerRole yet, and the four workspace-coupled roles are
                // selectable in its picker - so a coupled coding chosen here must bring its workspace,
                // exactly as it does on the update path. The inherited workspaces (from the
                // practitioner's other roles) are the workspace input; a create has no removal signal.
                const {
                    codings: newRoleCodings,
                    workspaceFormKeys: newRoleWorkspaceFormKeys,
                } = reconcileNewRoleAndWorkspaces(
                    roleFormData.code ?? [],
                    inheritedWorkspaceFormValues,
                );

                const outcome = await owner.step(() => seatCreation.create({
                    practitioner: practitionerState?.practitioner as Practitioner,
                    practitionerRole: transformToFhirPractitionerRole({
                        ...roleFormData,
                        code: newRoleCodings,
                        workspaces: newRoleWorkspaceFormKeys,
                        defaultWorkspace: inheritedDefaultWorkspaceFormValue,
                        // - THE SECOND DOOR. This page renders no location control at all, and
                        // its form default is `location: []`, so every role created here was born with an
                        // empty location - which the product reads as "covers EVERY site". Add Staff was
                        // the door the card named; this one creates an ADDITIONAL role on an existing
                        // staff member and had exactly the same gap.
                        // Only fills a blank, never overrides: an existing role being EDITED keeps
                        // whatever it already had, because `init()` loads the real location into the form
                        // and this branch only runs on create.
                        ...defaultRoleLocationPatch(roleFormData.location, orgSites),
                    }, organization, practitionerState?.practitioner),
                    userGroup: getAuthenticationGroupForWorkspace(
                        inheritedDefaultWorkspaceFormValue,
                    )
                }, owner, mode), mode !== 'check');
                owner.admit();
                const saved = outcome.role;
                if (saved) {
                    const merge = (roles: PractitionerRole[]) => [...roles.filter(role => role.id !== saved.id), saved];
                    setPractitionerState(previous => owner.isCurrentScope() && previous?.practitioner.id === owner.clientScope.practitionerId
                        ? { ...previous, roles: merge(previous.roles) } : previous);
                    setPractitionersList(previous => owner.isCurrentScope() ? previous.map(item =>
                        item.practitioner.id === owner.clientScope.practitionerId ? { ...item, roles: merge(item.roles) } : item) : previous);
                    owner.admit(); upsertCurrentUserPractitionerRole(saved);
                }
                if (outcome.keyed && outcome.standing !== 'enabled' && outcome.standing !== 'created') {
                    setProgress(outcome.standing === 'checkout-required'
                        ? 'The staff role is saved without a clinician seat. Paying for the seat and turning it on are separate steps.'
                        : 'We could not check if this role was created. Check it, or finish creating it.');
                    return;
                }
                if (!saved) return;
                result = saved;
                owner.admit(); navigate('..', { relative: 'path' });
            } else {
                // Reconcile role <-> workspace coupling on save: a coupled org-role coding removed on
                // this tab must take its workspace with it (not just leave the workspace extension
                // standing), and a coupled coding added here must assign its workspace - mirroring the
                // Workspaces tab's own reconciliation so a revoked coupled role can never come back on
                // its own via a later unrelated save.
                const {
                    codings: reconciledCode,
                    workspaceFormKeys: reconciledWorkspaceFormKeys,
                    removedCoupledOrgRoleCodes,
                    removedWorkspaces,
                } = reconcileEditedRolesAndWorkspaces(
                    getPractitionerRoleOrganizationCodings(practitionerRole),
                    roleFormData.code ?? [],
                    roleFormData.workspaces ?? [],
                );

                // This tab writes the workspace extensions even though it shows no workspace UI, so a
                // coupled removal that empties the workspace set would silently drop the staff member to
                // the Generic fallback - bypassing StaffWorkspaceAssignment's "assign at least one
                // workspace" rule on a page where they cannot see or fix it. Refuse instead, naming what
                // would go. Scoped to saves that actually removed a coupled workspace so an unrelated
                // save can never be blocked by it.
                if (removedWorkspaces.length > 0 && reconciledWorkspaceFormKeys.length === 0) {
                    const removedRoleLabels = removedCoupledOrgRoleCodes
                        .map((code) => getOrgRoleByCode(code)?.display ?? code)
                        .join(', ');
                    const removedWorkspaceLabels = removedWorkspaces
                        .map((workspace) => getWorkspaceLabel(workspace))
                        .join(', ');

                    setError(
                        `Removing ${removedRoleLabels} also removes the ${removedWorkspaceLabels} workspace, which would leave no workspace assigned. Assign another workspace on the Workspaces tab first, then remove this role.`,
                    );
                    return;
                }

                // The union across their roles as this save will leave them: the others after the coupled strip the
                // cascade below writes, and this one as submitted: Active from the form, its period as stored.
                const others = workspaceStandingOf(organization, existingRoles
                    .filter((role) => role.id !== practitionerRole?.id)
                    .map((role) => (removedCoupledOrgRoleCodes.length > 0
                        ? stripCoupledAssignmentsFromRole(role, removedCoupledOrgRoleCodes, removedWorkspaces, getCognitoGroup(role))
                        : undefined) ?? role));
                const editedCounts = heldPractitionerRoles([{ ...(practitionerRole as PractitionerRole), active: roleFormData.active !== false }]).length > 0;
                if (newlyOpensNothing(workspaceStandingOf(organization, existingRoles), {
                    organization,
                    codings: [...others.codings, ...(editedCounts ? reconciledCode : [])],
                    workspaces: [...others.workspaces, ...(editedCounts ? reconciledWorkspaceFormKeys : [])],
                })) {
                    setError(NO_OPEN_WORKSPACE_REASON);
                    return;
                }

                if (!practitionerRole?.meta?.versionId
                    || practitionerRole.practitioner?.reference !== `Practitioner/${owner.clientScope.practitionerId}`
                    || practitionerRole.organization?.reference !== `Organization/${owner.clientScope.organizationId}`) {
                    throw new Error('Reload this staff role, then save.');
                }
                result = await owner.step(() => updatePractitionerRole({
                    id: practitionerRole?.id,
                    ...transformToFhirPractitionerRole(
                        {
                            ...roleFormData,
                            code: reconciledCode,
                            workspaces: reconciledWorkspaceFormKeys,
                        },
                        organization,
                        practitionerState?.practitioner,
                    )
                }, { transport: owner.transport, organizationId: owner.clientScope.organizationId,
                    expectedVersion: practitionerRole?.meta?.versionId }), true);
                owner.admit();

                // Cascade the removal across the staff member's OTHER roles. The permission floor
                // resolves from ANY role's coding and the Workspaces tab reads the union of every role's
                // workspaces, so a strip confined to this role would leave both standing.
                const cascadedRoles: Array<[PractitionerRole, PractitionerRole]> = [];
                if (removedCoupledOrgRoleCodes.length > 0) {
                    for (const existingRole of existingRoles) {
                        owner.admit();
                        if (!existingRole.id || existingRole.id === result.id) continue;
                        const stripped = stripCoupledAssignmentsFromRole(existingRole, removedCoupledOrgRoleCodes,
                            removedWorkspaces, getCognitoGroup(existingRole));
                        if (!stripped) continue;
                        if (!existingRole.meta?.versionId) throw new Error('Reload the other staff roles, then try again.');
                        const saved = await owner.step(() => updatePractitionerRole(stripped, {
                            transport: owner.transport, organizationId: owner.clientScope.organizationId,
                            expectedVersion: existingRole.meta?.versionId,
                        }), true);
                        owner.admit(); cascadedRoles.push([existingRole, saved]);
                    }
                }

                // Keyed by the role each was saved from: an authority edit can come back as a new role.
                const sources: Array<[PractitionerRole, PractitionerRole]> = [[practitionerRole, result], ...cascadedRoles];
                const savedRoles = sources.map(([, saved]) => saved);
                const savedRoleById = new Map(sources
                    .filter(([source]) => Boolean(source.id))
                    .map(([source, saved]) => [source.id as string, saved]));

                setPractitionerState((prev) =>
                    owner.isCurrentScope() && prev?.practitioner.id === owner.clientScope.practitionerId ? {
                        practitioner: prev.practitioner,
                        roles: replaceSavedRoles(prev.roles, savedRoleById)
                    } : prev
                );

                setPractitionersList(prev =>
                    owner.isCurrentScope() ? prev.map(item =>
                        item.practitioner.id === owner.clientScope.practitionerId
                            ? { ...item, roles: replaceSavedRoles(item.roles, savedRoleById) }
                            : item
                    ) : prev
                );

                replacedSourceRoles(sources.map(([source]) => source), savedRoleById)
                    .forEach(source => { owner.admit(); removeCurrentUserPractitionerRole(source); });
                savedRoles.forEach(role => { owner.admit(); upsertCurrentUserPractitionerRole(role); });
                // The editor follows a replaced role to its new id; inline, the Roles tab passes the id it shows.
                if (!roleId && result.id && result.id !== practitionerRole.id) {
                    owner.admit(); navigate(`../${result.id}`, { relative: 'path' });
                }
            }

            owner.admit(); setSuccess(`Staff role ${isNew ? 'created' : 'updated'} successfully.`);
            clearScheduled = true;
            setTimeout(() => {
                try { owner.admit(); setSuccess(undefined); }
                catch { /* A retired save cannot change another editor. */ }
                finally { owner.retire(); }
            }, 3_000);
        } catch (err: unknown) {
            if (!owner.belongs() || isSaveRetired(err)) return;
            if (isNew && isBillingLimitRefusal(err)) heldForPayment.current = true;
            setError(describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} staff role`));
        } finally {
            operationStatusToast.dismiss(operationToastId);
            if (owner.belongs()) setSubmitting(false);
            if (!clearScheduled) owner.retire();
        }
    };

    useSeatAfterPayment(() => heldForPayment.current, () => { heldForPayment.current = false; }, setProgress);

    const handleDeletePractitionerRole = async () => {
        if (!practitionerRole) return;

        const held = activeStaffRoles(practitionerState?.roles);
        if (newlyOpensNothing(workspaceStandingOf(wpOrganization.current, held),
            workspaceStandingOf(wpOrganization.current, held.filter((role) => role.id !== practitionerRole.id)))) {
            setShowDeleteModal(false);
            setError(NO_OPEN_WORKSPACE_REASON);
            return;
        }

        try {
            await deletePractitionerRole(practitionerRole);
            removeCurrentUserPractitionerRole(practitionerRole);

            setPractitionerState((prev) =>
                prev ? {
                    practitioner: prev.practitioner,
                    roles: prev.roles.filter(p => p.id !== practitionerRole.id)
                } : prev
            );

            setPractitionersList(prev =>
                prev.map(item =>
                    item.practitioner.id === practitionerState?.practitioner.id
                        ? { ...item, roles: item.roles.filter(p => p.id !== practitionerRole.id) }
                        : item
                )
            );

            navigate('..', { relative: 'path' });
        } catch (error) {
            console.error('Failed to delete staff role:', error);
            setError(describeRoleDeleteFailure(error));
        } finally {
            setShowDeleteModal(false);
        }
    };

    return (
        <HistoryNavigator<PractitionerRole> resourceType="PractitionerRole" resourceId={practitionerRoleId || ''}>
            {(showHistory) => (
                <FormProvider {...methods}>
                    <form onSubmit={handleSubmit(data => onSubmit(data))}>
                        {/* When embedded in the Roles & Specialties tab (roleId prop set), UserPage's header already
                            provides the back button — only show our own on the standalone /roles/:id route. */}
                        <AppHeader showBackButton={!roleId}>

                            {!isNew && (
                                <button
                                    type="button"
                                    className="btn btn-blue-ghost"
                                    disabled={submitting}
                                    onClick={showHistory}
                                >
                                    <FileText />
                                    History
                                </button>
                            )}

                            <button
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                disabled={submitting || seatCreation.discovering || !organizationSetupComplete}
                                type="submit"
                            >
                                <Check />
                                {isNew && seatCreation.retained ? 'Finish creating the role' : 'Save'}
                            </button>
                            {isNew && seatCreation.retained && <button type="button" className="btn" disabled={submitting}
                                onClick={handleSubmit(data => onSubmit(data, 'check'))}>Check the role</button>}

                            {!isNew && practitionerRoleId && (
                                <button
                                    type="button"
                                    className="btn btn-red"
                                    onClick={() => setShowDeleteModal(true)}
                                    disabled={submitting || onlyRoleHere}
                                    aria-describedby={onlyRoleHere ? 'only-role-note' : undefined}
                                >
                                    <Trash2 />
                                    Delete
                                </button>
                            )}
                            {/* The server refuses this delete too; without a role here the person could no longer be opened. */}
                            {!isNew && practitionerRoleId && onlyRoleHere && (
                                <span id="only-role-note" className="ak-field-help">This is their only role here. Change it, or deactivate them.</span>
                            )}
                        </AppHeader>

                        {!organizationSetupComplete && (
                            <>
                                <DismissibleAlert status="warning">
                                    Complete primary organization information before assigning staff roles. Missing: {organizationSetupMissingItems.join(', ')}.
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {(practitionerRole?.id || seatCreation.retained?.created && seatCreation.retained.roleId) &&
                            <SavedClinicianSeatActions role={practitionerRole} ownerKey={seatCreation.ownerKey} roleId={(practitionerRole?.id ?? seatCreation.retained?.roleId)!}
                                disabled={submitting} beginSave={seatCreation.beginSave} onRole={async (saved, owner) => {
                                    owner.admit(); await seatCreation.observeEnabledRole(saved, owner); owner.admit();
                                    const merge = (roles: PractitionerRole[]) => [...roles.filter(role => role.id !== saved.id), saved];
                                    setPractitionerState(previous => owner.isCurrentScope() && previous?.practitioner.id === owner.clientScope.practitionerId
                                        ? { ...previous, roles: merge(previous.roles) } : previous);
                                    setPractitionersList(previous => owner.isCurrentScope() ? previous.map(item =>
                                        item.practitioner.id === owner.clientScope.practitionerId ? { ...item, roles: merge(item.roles) } : item) : previous);
                                    owner.admit(); upsertCurrentUserPractitionerRole(saved);
                                }} />}
                        {progress && <DismissibleAlert status="info" onDismiss={() => setProgress(undefined)}>{progress}</DismissibleAlert>}
                        {seatCreation.needsReentry && <p>Enter the role details again to check it or finish creating it.</p>}
                        {success && (
                            <>
                                <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                                    {success}
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {error && (
                            <>
                                <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                                    <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
                                <SandboxRoleNote />

                                <FhirPractitionerRole isNew={isNew}
                                                      elevated={true}
                                                      disabled={submitting}
                                                      evaluateCoupledRoleRemoval={evaluateCoupledRoleRemoval}/>
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        {/* Delete Confirmation Modal */}
                        {showDeleteModal && (
                            <Modal title="Delete Staff Role"
                                   onRequestClose={() => setShowDeleteModal(false)}>
                                <Text>
                                    Are you sure you want to delete this staff role?
                                    This action cannot be undone.
                                </Text>

                                <Flex justify="end" className="mt-8">
                                    {/* Cancel removed: the Modal's own X calls the same
                                        setShowDeleteModal(false). The Cancel additionally carried
                                        disabled={submitting}, i.e. it was strictly MORE restrictive
                                        than the X, so removing it removes no capability. */}
                                    <FlexItem>
                                        <button
                                            type="button"
                                            className={`btn btn-red${submitting ? ' btn-busy' : ''}`}
                                            onClick={handleDeletePractitionerRole}
                                            disabled={submitting}
                                        >
                                            <Trash2 />
                                            Delete
                                        </button>
                                    </FlexItem>
                                </Flex>
                            </Modal>
                        )}
                    </form>
                </FormProvider>
            )}
        </HistoryNavigator>
    );
};

export default EditPractitionerRolePage;
