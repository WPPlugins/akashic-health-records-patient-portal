import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Organization } from 'fhir/r4';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Popover, PopoverContent, PopoverTrigger } from '../../../../components/ui/popover';
import { Spinner } from '../../../../components/ui/spinner';
import { useFhirPractitioners, useRouteAuthorization } from '../../../../hooks';
import { useIsPhoneWidth } from '../../../../hooks/useIsPhoneWidth';
import { useAuthServiceContext, useOrganizationServiceContext } from '../../../../services';
import {
    STAFF_PERMISSION_DEFINITIONS,
    setOrganizationRolePermissionProfile,
    type StaffPermissionLevel,
    type StaffPermissionScope,
    type StaffPermissionSection,
} from '../../../../utils/staffAccess.ts';
import { getWorkspaceDisplay } from '../../../../utils/staffRoleCatalog.ts';
import { peopleLeftWithNothingToOpen } from '../../../../utils/staff/practitionerInvitationAccess';
import {
    MATRIX_SECTIONS,
    buildRoleRows,
    nextRoleProfile,
    rolePractitionerWorkspace,
    roleSchedulesScope,
    roleSchedulesScopeIsFixed,
    roleSectionFloor,
    roleSectionLevel,
    type RolePermissionChange,
    type RoleRow,
} from '../../../../utils/rolePermissionMatrix.ts';
import './RolePermissionsPage.css';

type CellStatus = { state: 'saving' } | { state: 'saved' } | { state: 'failed'; retry: RolePermissionChange };
type Option = { value: string; label: string; detail?: string; disabled?: boolean };

// admin-v2 "Edit a permission in place": one line under each choice, saying what that level grants
// on the server (staffAccess.ts and the route checks), with each Admin-only exception kept.
const NO_ACCESS = 'No access to this section.';
// Sections answered yes or no; stored as none or manage like every other section.
const isYesNo = (section: StaffPermissionSection): boolean => section === 'clinicians' || section === 'records-release';

const OPTION_DETAIL: Record<StaffPermissionSection, Partial<Record<StaffPermissionLevel, string>>> = {
    organization: { none: NO_ACCESS, view: 'See practice details, locations and services.', manage: 'Change practice details, locations and services.' },
    staff: { none: NO_ACCESS, view: 'See the staff directory.', manage: 'Add staff and change their profiles, roles and workspaces. Only an administrator can grant the Admin workspace or change this table.' },
    schedules: { none: NO_ACCESS, view: 'See working hours, locations and time off.', manage: 'Create and change working hours, locations and time off.' },
    billing: { none: NO_ACCESS, view: 'Read patient invoices.', manage: 'Create, issue, void and take payment on invoices. Configuring the payment processor stays Admin-only.' },
    campaigns: { none: NO_ACCESS, view: 'See campaigns and their reporting. Audiences are counts, never patients.', manage: 'Compose and send marketing campaigns. Audiences are counts, never patients.' },
    clinicians: { none: 'Cannot enable a clinician.', manage: 'May enable a clinician, which adds a paid seat to your subscription (your first clinician is free).' },
    messages: { none: NO_ACCESS, view: "Read the front desk's shared patient inbox. Their own conversations are not affected.", manage: "Reply to and claim conversations in the front desk's shared inbox. Their own conversations are not affected." },
    records: { none: NO_ACCESS, view: 'See records requests and their history.', manage: 'Log and work records requests, ask for outside records, and file what arrives.' },
    'records-release': { none: 'Cannot release records.', manage: 'May approve and send a records packet. Also needs Records requests: Manage.' },
    diagnostics: { none: NO_ACCESS, view: 'See the lab and imaging queue. Who may order a test is not affected.', manage: 'Work the lab and imaging queue: collection, despatch and results. Who may order a test is not affected.' },
};

const RANK: Record<StaffPermissionLevel, number> = { none: 0, view: 1, manage: 2 };
const LEVEL_LABEL: Record<StaffPermissionLevel, string> = { none: 'None', view: 'View', manage: 'Manage' };
const CAPABILITY_LABEL: Record<StaffPermissionLevel, string> = { none: 'No', view: 'No', manage: 'Yes' };
const SCOPE_LABEL: Record<StaffPermissionScope, string> = { own: 'only their own', all: "everyone's" };
const WORKSPACE_KEY = 'practitioner-workspace';

const roleName = (row: RoleRow) => row.coding.display || row.coding.code || 'Organization-defined role';

// The level a permission shows, drawn by RolePermissionsPage.css: a fill in the matrix, a coloured
// word on a phone card. Required access with nothing above it is its own tone, as the deck's locked
// cells are. Only the matrix fill marks it: on a phone card a granted level is a blue word, required or not.
type Tone = StaffPermissionLevel | 'required';

const cellTone = (level: StaffPermissionLevel, required: boolean, layout: 'cell' | 'line' = 'cell'): Tone =>
    (required && layout === 'cell' ? 'required' : level);

type PermissionCellProps = {
    layout: 'cell' | 'line';
    label: string;
    title: string;
    description: string;
    ariaLabel: string;
    value: string;
    detail?: string;
    tone: Tone;
    options: Option[];
    current: string;
    scope?: { current: StaffPermissionScope; onChoose: (scope: StaffPermissionScope) => void };
    note?: string;
    status?: CellStatus;
    onChoose: (value: string) => void;
};

// One permission: a matrix cell on a laptop, a line of a role card on a phone (admin-v2 "Role
// permissions on a phone"). Required access with nothing above it is plain text; anything editable
// opens a picker anchored to it, as admin-v2 "Edit a permission in place" shows.
const PermissionCell = ({ layout, label, title, description, ariaLabel, value, detail, tone, options, current, scope, note, status, onChoose }: PermissionCellProps) => {
    const [open, setOpen] = useState(false);
    const pickerId = useId();
    // A locked level can still carry a scope to choose, as HR's required Manage does.
    const editable = options.filter((o) => !o.disabled).length > 1 || Boolean(scope);
    const saving = status?.state === 'saving';
    // Ink goes on a span inside the control, never on the button: the root's `button { color }` rule
    // is an id selector and outranks any class on the button itself.
    const body = (
        <span className={layout === 'cell' ? `role-permissions__level role-permissions__level--${tone}` : `role-permissions__word role-permissions__word--${tone}`}>
            <span>{value}</span>
            {detail && <span className="role-permissions__scope">{detail}</span>}
            {saving && <span className="role-permissions__scope">Saving…</span>}
            {status?.state === 'saved' && <span className="role-permissions__scope">Saved</span>}
        </span>
    );
    const picker = editable && (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button type="button" className="role-permissions__control" aria-label={ariaLabel} disabled={saving}>
                    {body}
                </button>
            </PopoverTrigger>
            <PopoverContent align={layout === 'cell' ? 'start' : 'end'} className="ak-menu w-72">
                <div className="role-permissions__picker-head">
                    <p className="ak-caption">{title}</p>
                    {!options.every((o) => o.detail) && <p className="ak-field-help">{description}</p>}
                </div>
                <div role="radiogroup" aria-label={title}>
                    {options.map((option) => (
                        <button
                            key={option.value}
                            type="button"
                            role="radio"
                            disabled={option.disabled}
                            aria-checked={option.value === current}
                            className="ak-menu__item"
                            aria-labelledby={option.detail ? `${pickerId}-${option.value}-label` : undefined}
                            aria-describedby={option.detail ? `${pickerId}-${option.value}` : undefined}
                            onClick={() => {
                                setOpen(false);
                                if (option.value !== current) onChoose(option.value);
                            }}
                        >
                            <span className="flex flex-col">
                                <span id={`${pickerId}-${option.value}-label`}>{option.label}</span>
                                {option.detail && <span id={`${pickerId}-${option.value}`} className="ak-field-help">{option.detail}</span>}
                                {option.disabled && <span className="ak-field-help">Required for this role</span>}
                            </span>
                        </button>
                    ))}
                </div>
                {scope && (
                    <div role="radiogroup" aria-label="Whose schedules" className="role-permissions__picker-group">
                        <div className="role-permissions__picker-head"><p className="ak-caption">Whose schedules</p></div>
                        {(['own', 'all'] as StaffPermissionScope[]).map((value) => (
                            <button
                                key={value}
                                type="button"
                                role="radio"
                                aria-checked={value === scope.current}
                                className="ak-menu__item"
                                onClick={() => {
                                    setOpen(false);
                                    if (value !== scope.current) scope.onChoose(value);
                                }}
                            >
                                {value === 'own' ? 'Only their own' : "Everyone's at this practice"}
                            </button>
                        ))}
                    </div>
                )}
                {note && (
                    <div className="role-permissions__picker-group role-permissions__picker-head">
                        <p className="ak-field-help">{note}</p>
                    </div>
                )}
            </PopoverContent>
        </Popover>
    );
    if (layout === 'line') {
        return (
            <li className="ak-row role-permissions__line">
                <span className="ak-row__name">{label}</span>
                {picker || <span className="role-permissions__control" aria-label={ariaLabel}>{body}</span>}
            </li>
        );
    }
    if (!picker) return <td aria-label={ariaLabel}>{body}</td>;
    return <td>{picker}</td>;
};

// admin-v2 "Role permissions": every role in use against every section, saved the moment a
// permission is chosen (2026-09-18 ruling). Each write replaces the whole Organization, so writes
// run one at a time, each built from the last confirmed organization: a slow earlier save can never
// land after, and overwrite, a newer one. Cells always show the confirmed value; a failure leaves it
// as it was and offers to retry what was asked.
const RolePermissionsPage = () => {
    const { USER_ROLES, currentOrganization, setWpOrganization } = useAuthServiceContext();
    const { updateOrganization } = useOrganizationServiceContext();
    const { loading: loadingPractitioners, error: practitionersError, practitionersList, readCurrentPractitioners } = useFhirPractitioners();
    const phone = useIsPhoneWidth();

    useRouteAuthorization({
        allowedRoles: [USER_ROLES.ADMIN],
        redirectPath: '/dashboard/staff',
    });

    const rows = useMemo(() => buildRoleRows(practitionersList, currentOrganization), [practitionersList, currentOrganization]);
    // Retained rows are not a read: a refresh under way or a failed one holds a withdrawal.
    const staffListUnread = Boolean(practitionersError) || loadingPractitioners;

    const confirmedOrganization = useRef<Organization | null>(currentOrganization);
    const queue = useRef<Promise<void>>(Promise.resolve());
    const timers = useRef<number[]>([]);
    const [status, setStatus] = useState<Record<string, CellStatus>>({});
    const [refusal, setRefusal] = useState<string>();

    useEffect(() => {
        confirmedOrganization.current = currentOrganization;
    }, [currentOrganization]);

    useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

    const clearStatus = (cellKey: string) => setStatus((current) => {
        const next = { ...current };
        delete next[cellKey];
        return next;
    });

    const requestChange = (row: RoleRow, cellKey: string, change: RolePermissionChange) => {
        if (status[cellKey]?.state === 'saving') return;
        setStatus((current) => ({ ...current, [cellKey]: { state: 'saving' } }));
        queue.current = queue.current.then(async () => {
            const base = confirmedOrganization.current;
            try {
                if (!base?.id) throw new Error('The organization is not loaded.');
                const next = setOrganizationRolePermissionProfile(base, nextRoleProfile(base, row.coding, change));
                // Judged at its turn, on the last confirmed practice and a staff read begun now that holds everyone.
                if (change.kind === 'practitionerWorkspace' && !change.value) {
                    const roster = staffListUnread ? undefined : await readCurrentPractitioners().catch(() => undefined);
                    const stranded = roster?.complete ? peopleLeftWithNothingToOpen(roster.list, base, next) : [];
                    if (!roster?.complete || stranded.length > 0) {
                        setRefusal(roster?.complete
                            ? `${stranded.join(', ')} would have no workspace to open, because Practitioner is the only one they hold. Give them another workspace first. Nothing was changed.`
                            : 'The staff list could not be read, so nobody can be checked before this workspace is turned off. Try again in a moment. Nothing was changed.');
                        clearStatus(cellKey);
                        return;
                    }
                }
                const saved = await updateOrganization(next);
                confirmedOrganization.current = saved;
                setWpOrganization(saved);
                setStatus((current) => ({ ...current, [cellKey]: { state: 'saved' } }));
                timers.current.push(window.setTimeout(() => setStatus((current) => {
                    if (current[cellKey]?.state !== 'saved') return current;
                    const next = { ...current };
                    delete next[cellKey];
                    return next;
                }), 2500));
            } catch (saveError) {
                console.error('Failed to save a role permission:', saveError);
                setStatus((current) => ({ ...current, [cellKey]: { state: 'failed', retry: change } }));
            }
        });
    };

    const levelOptions = (section: StaffPermissionSection, floor: StaffPermissionLevel): Option[] => {
        const labels = isYesNo(section) ? CAPABILITY_LABEL : LEVEL_LABEL;
        const levels: StaffPermissionLevel[] = isYesNo(section) ? ['none', 'manage'] : ['none', 'view', 'manage'];
        return levels.map((level) => ({ value: level, label: labels[level], detail: OPTION_DETAIL[section]?.[level], disabled: RANK[level] < RANK[floor] }));
    };

    const describeCurrent = (row: RoleRow, cellKey: string): string => {
        if (cellKey.endsWith(`:${WORKSPACE_KEY}`)) {
            return rolePractitionerWorkspace(currentOrganization, row.coding) ? 'Access' : 'None';
        }
        const section = cellKey.slice(row.key.length + 1) as StaffPermissionSection;
        const level = roleSectionLevel(currentOrganization, row.coding, section);
        return isYesNo(section) ? CAPABILITY_LABEL[level] : LEVEL_LABEL[level];
    };

    const failures = rows.flatMap((row) => [...MATRIX_SECTIONS.map((s) => s.key as string), WORKSPACE_KEY]
        .map((part) => `${row.key}:${part}`)
        .filter((cellKey) => status[cellKey]?.state === 'failed')
        .map((cellKey) => ({ row, cellKey, part: cellKey.slice(row.key.length + 1) })));

    const partLabel = (part: string) =>
        part === WORKSPACE_KEY ? 'Practitioner workspace' : MATRIX_SECTIONS.find((s) => s.key === part)?.label ?? part;

    // Every permission of one role, as matrix cells or as the lines of a phone card.
    const permissionsOf = (row: RoleRow, layout: 'cell' | 'line') => {
        const name = roleName(row);
        const scope = roleSchedulesScope(currentOrganization, row.coding);
        const workspaceOpen = rolePractitionerWorkspace(currentOrganization, row.coding);
        const workspaceKey = `${row.key}:${WORKSPACE_KEY}`;
        return (
            <>
                {MATRIX_SECTIONS.map((section) => {
                    const definition = STAFF_PERMISSION_DEFINITIONS.find((d) => d.key === section.key);
                    const level = roleSectionLevel(currentOrganization, row.coding, section.key);
                    const floor = roleSectionFloor(row.coding, section.key);
                    const required = floor !== 'none' && level === floor;
                    const cellKey = `${row.key}:${section.key}`;
                    const text = isYesNo(section.key) ? CAPABILITY_LABEL[level] : LEVEL_LABEL[level];
                    const showScope = section.key === 'schedules' && level !== 'none';
                    return (
                        <PermissionCell
                            key={section.key}
                            layout={layout}
                            label={section.label}
                            title={`${section.label} · ${name}`}
                            description={definition?.description ?? ''}
                            ariaLabel={`${section.label} for ${name}: ${text}`}
                            value={text}
                            detail={showScope ? SCOPE_LABEL[scope] : undefined}
                            tone={cellTone(level, required, layout)}
                            options={levelOptions(section.key, floor)}
                            current={level}
                            scope={showScope && !roleSchedulesScopeIsFixed(row.coding) ? {
                                current: scope,
                                onChoose: (next) => requestChange(row, cellKey, { kind: 'scope', scope: next }),
                            } : undefined}
                            status={status[cellKey]}
                            onChoose={(next) => requestChange(row, cellKey, {
                                kind: 'level',
                                section: section.key,
                                level: next as StaffPermissionLevel,
                            })}
                        />
                    );
                })}
                <PermissionCell
                    layout={layout}
                    label="Practitioner workspace"
                    title={`Practitioner workspace · ${name}`}
                    description="Prepare patients, mark them ready, and open the day's schedule."
                    ariaLabel={`Practitioner workspace for ${name}: ${workspaceOpen ? 'Access' : 'None'}`}
                    value={workspaceOpen ? 'Access' : 'None'}
                    tone={cellTone(workspaceOpen ? 'view' : 'none', false)}
                    options={[{ value: 'no', label: 'None' }, { value: 'yes', label: 'Access' }]}
                    current={workspaceOpen ? 'yes' : 'no'}
                    note="A user without a clinician seat can prepare patients, but does not get the “seeing patients” section or its functionality."
                    status={status[workspaceKey]}
                    onChoose={(next) => requestChange(row, workspaceKey, { kind: 'practitionerWorkspace', value: next === 'yes' })}
                />
            </>
        );
    };

    const who = (row: RoleRow) =>
        `${row.people} ${row.people === 1 ? 'person' : 'people'}${row.workspace ? ` · ${getWorkspaceDisplay(row.workspace)}` : ''}`;

    return (
        <div className="role-permissions">
            <div className="role-permissions__head">
                <div>
                    <h1 className="ak-page-title">Role permissions</h1>
                    <p className="ak-page-title__sub">
                        {phone
                            ? 'Changes save automatically. Patient record access is managed separately.'
                            : 'Choose what each staff role can view or manage. Patient record access is managed separately.'}
                    </p>
                </div>
                {!phone && <p className="ak-status-line">Changes save automatically</p>}
            </div>

            <div className="ak-page-body">
            {practitionersError && (
                <DismissibleAlert status="warning">
                    Staff could not be loaded, so roles people hold may be missing below. Roles the practice has configured are shown.
                </DismissibleAlert>
            )}

            {refusal && <DismissibleAlert status="error" onDismiss={() => setRefusal(undefined)}>{refusal}</DismissibleAlert>}

            {failures.map(({ row, cellKey, part }) => {
                const failed = status[cellKey];
                return (
                    <DismissibleAlert key={cellKey} status="error" onDismiss={() => clearStatus(cellKey)}>
                        {roleName(row)} · {partLabel(part)}: Couldn&rsquo;t save. Permission is still {describeCurrent(row, cellKey)}.{' '}
                        <button
                            type="button"
                            className="btn btn-blue-ghost"
                            onClick={() => failed?.state === 'failed' && requestChange(row, cellKey, failed.retry)}
                        >
                            Try again
                        </button>
                    </DismissibleAlert>
                );
            })}

            {loadingPractitioners && rows.length === 0 ? (
                <div className="flex min-h-44 items-center justify-center">
                    <Spinner />
                </div>
            ) : phone ? (
                // admin-v2 "Role permissions on a phone": one card per role, a line per permission.
                <div className="ak-card-list">
                    {rows.map((row) => (
                        <section key={row.key} className="ak-card ak-card--panel" aria-label={roleName(row)}>
                            <h2 className="ak-card__title ak-card__title--lead">{roleName(row)}</h2>
                            <p className="ak-card__meta">{who(row)}</p>
                            <ul className="role-permissions__lines">{permissionsOf(row, 'line')}</ul>
                        </section>
                    ))}
                </div>
            ) : (
                <div className="ak-card ak-card--panel ak-table-wrap role-permissions__card">
                    <table className="role-permissions__matrix">
                        <thead>
                            <tr>
                                <th scope="col">Role</th>
                                {MATRIX_SECTIONS.map((section) => (
                                    <th key={section.key} scope="col">{section.label}</th>
                                ))}
                                <th scope="col">Practitioner workspace</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((row) => (
                                <tr key={row.key}>
                                    <th scope="row">
                                        <span className="block">{roleName(row)}</span>
                                        <span className="role-permissions__who">{who(row)}</span>
                                    </th>
                                    {permissionsOf(row, 'cell')}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {!phone && (
                <div className="ak-legend role-permissions__legend">
                    <span className="flex items-center gap-2"><span aria-hidden className="role-permissions__swatch role-permissions__level--manage" />Manage — may change it</span>
                    <span className="flex items-center gap-2"><span aria-hidden className="role-permissions__swatch role-permissions__level--view" />View — read only</span>
                    <span className="flex items-center gap-2"><span aria-hidden className="role-permissions__swatch role-permissions__level--none" />None — the section is not offered</span>
                    <span className="flex items-center gap-2"><span aria-hidden className="role-permissions__swatch role-permissions__level--required" />Required access — cannot be reduced</span>
                </div>
            )}
            <p className="ak-page-title__sub">These permissions do not grant access to patient records.</p>
            </div>
        </div>
    );
};

export default RolePermissionsPage;
