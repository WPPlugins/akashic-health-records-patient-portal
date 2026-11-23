import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Organization } from 'fhir/r4';
import { LockKeyhole } from 'lucide-react';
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
import {
    getOrgRoleByCode,
    getWorkspaceDisplay,
    SNOMED_CT_SYSTEM,
    STAFF_ORGANIZATION_ROLE_SYSTEM,
} from '../../../../utils/staffRoleCatalog.ts';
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
import { isRetryableFailure, refusalSentence } from '../../../../utils/fetchFailureMessage';
import './RolePermissionsPage.css';

type CellStatus = { state: 'saving' } | { state: 'saved' } | { state: 'failed'; retry: RolePermissionChange; reason?: string; retryable: boolean };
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
    diagnostics: { none: NO_ACCESS, view: 'See the lab and imaging queue. Who may order a test is not affected.', manage: 'Work the lab and imaging queue: collection, dispatch and results. Who may order a test is not affected.' },
};

const RANK: Record<StaffPermissionLevel, number> = { none: 0, view: 1, manage: 2 };
const LEVEL_LABEL: Record<StaffPermissionLevel, string> = { none: 'None', view: 'View', manage: 'Manage' };
const CAPABILITY_LABEL: Record<StaffPermissionLevel, string> = { none: 'No', view: 'No', manage: 'Yes' };
const SCOPE_LABEL: Record<StaffPermissionScope, string> = { own: 'only their own', all: "everyone's" };
const WORKSPACE_KEY = 'practitioner-workspace';
const isAdministrativeStaff = ({ coding }: Pick<RoleRow, 'coding'>): boolean =>
    coding.system === SNOMED_CT_SYSTEM && coding.code?.trim() === '224608005';

const roleName = ({ coding }: RoleRow): string => {
    const code = coding.code?.trim() ?? '';
    if (!coding.system || coding.system === STAFF_ORGANIZATION_ROLE_SYSTEM) {
        if (code === 'healthcare-administrator') return 'Practice administrator';
        const catalogName = getOrgRoleByCode(code)?.display;
        if (catalogName) return catalogName;
    }
    if (isAdministrativeStaff({ coding })) return 'Administrative staff';
    return coding.display?.trim() || (code ? `Role ${code}` : 'Organization-defined role');
};

type PermissionCellProps = {
    layout: 'cell' | 'line';
    label: string;
    title: string;
    description: string;
    ariaLabel: string;
    value: string;
    detail?: string;
    level: StaffPermissionLevel;
    required?: boolean;
    options: Option[];
    current: string;
    scope?: { current: StaffPermissionScope; onChoose: (scope: StaffPermissionScope) => void };
    note?: string;
    status?: CellStatus;
    onChoose: (value: string) => void;
};

const PermissionCell = ({ layout, label, title, description, ariaLabel, value, detail, level, required = false, options, current, scope, note, status, onChoose }: PermissionCellProps) => {
    const [open, setOpen] = useState(false);
    const pickerId = useId();
    // A locked level can still carry a scope to choose, as HR's required Manage does.
    const editable = options.filter((o) => !o.disabled).length > 1 || Boolean(scope);
    const saving = status?.state === 'saving';
    const accessibleLabel = required ? `${ariaLabel}, required minimum` : ariaLabel;
    // Ink goes on a span inside the control, never on the button: the root's `button { color }` rule
    // is an id selector and outranks any class on the button itself.
    const body = (
        <>
            {layout === 'line' && <span className="ak-row__name">{label}</span>}
            <span className={layout === 'cell' ? `role-permissions__level role-permissions__level--${level}` : `role-permissions__word role-permissions__word--${level}`}>
                <span className="role-permissions__value">
                    {value}
                    {required && <LockKeyhole size={12} className="shrink-0" aria-hidden="true" />}
                    {required && !editable && <span className="sr-only">, required minimum</span>}
                </span>
                {detail && <span className="role-permissions__scope">{detail}</span>}
                {saving && <span className="role-permissions__scope">Saving…</span>}
                {status?.state === 'saved' && <span className="role-permissions__scope">Saved</span>}
            </span>
        </>
    );
    const picker = editable && (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button type="button" className="role-permissions__control" aria-label={accessibleLabel} disabled={saving}>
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
                            aria-describedby={[
                                option.detail && `${pickerId}-${option.value}`,
                                option.disabled && `${pickerId}-${option.value}-minimum`,
                            ].filter(Boolean).join(' ') || undefined}
                            onClick={() => {
                                setOpen(false);
                                if (option.value !== current) onChoose(option.value);
                            }}
                        >
                            <span className="flex flex-col">
                                <span id={`${pickerId}-${option.value}-label`}>{option.label}</span>
                                {option.detail && <span id={`${pickerId}-${option.value}`} className="ak-field-help">{option.detail}</span>}
                                {option.disabled && <span id={`${pickerId}-${option.value}-minimum`} className="ak-field-help">Below the required minimum</span>}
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
                {picker || <div className="role-permissions__read-only">{body}</div>}
            </li>
        );
    }
    if (!picker) return <td aria-label={accessibleLabel}>{body}</td>;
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
                if (!base?.id) throw new Error('Your practice did not load. Try again.');
                const next = setOrganizationRolePermissionProfile(base, nextRoleProfile(base, row.coding, change));
                // Judged at its turn, on the last confirmed practice and a staff read begun now that holds everyone.
                if (change.kind === 'practitionerWorkspace' && !change.value) {
                    const roster = staffListUnread ? undefined : await readCurrentPractitioners().catch(() => undefined);
                    const stranded = roster?.complete ? peopleLeftWithNothingToOpen(roster.list, base, next) : [];
                    if (!roster?.complete || stranded.length > 0) {
                        setRefusal(roster?.complete
                            ? `${stranded.join(', ')} would have no workspace to open, because Practitioner is the only one they hold. Give them another workspace first. Nothing was changed.`
                            : 'We could not load the staff list, so we cannot turn this workspace off yet. Nothing was changed. Try again in a moment.');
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
                setStatus((current) => ({ ...current, [cellKey]: {
                    state: 'failed', retry: change, reason: refusalSentence(saveError), retryable: isRetryableFailure(saveError) } }));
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
                            level={level}
                            required={required}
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
                    level={workspaceOpen ? 'view' : 'none'}
                    options={[{ value: 'no', label: 'None' }, { value: 'yes', label: 'Access' }]}
                    current={workspaceOpen ? 'yes' : 'no'}
                    note="A user without a clinician seat can prepare patients, but cannot open the “seeing patients” section."
                    status={status[workspaceKey]}
                    onChoose={(next) => requestChange(row, workspaceKey, { kind: 'practitionerWorkspace', value: next === 'yes' })}
                />
            </>
        );
    };

    const who = (row: RoleRow) => [
        `${row.people} ${row.people === 1 ? 'person' : 'people'}`,
        row.workspace ? getWorkspaceDisplay(row.workspace) : undefined,
        isAdministrativeStaff(row) && row.workspace !== 'Receptionist' ? 'May include Receptionist' : undefined,
    ].filter(Boolean).join(' · ');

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
                        {failed?.state === 'failed' && failed.reason ? <>{failed.reason}{' '}</> : null}
                        {failed?.state === 'failed' && (failed.retryable || !failed.reason) ? (
                            <button
                                type="button"
                                className="btn btn-blue-ghost"
                                onClick={() => requestChange(row, cellKey, failed.retry)}
                            >
                                Try again
                            </button>
                        ) : null}
                    </DismissibleAlert>
                );
            })}

            <ul className="ak-legend role-permissions__legend" aria-label="Permission legend">
                <li className="flex items-center gap-2"><span aria-hidden="true" className="role-permissions__swatch role-permissions__level--manage" />Manage access allows changes</li>
                <li className="flex items-center gap-2"><span aria-hidden="true" className="role-permissions__swatch role-permissions__level--view" />View access allows reading</li>
                <li className="flex items-center gap-2"><span aria-hidden="true" className="role-permissions__swatch role-permissions__level--none" />None means no access</li>
                <li className="flex items-center gap-2"><LockKeyhole size={12} className="shrink-0" aria-hidden="true" />A lock marks the required minimum</li>
            </ul>
            <p className="ak-page-title__sub">These permissions do not grant access to patient records.</p>
            <p className="ak-page-title__sub">A staff assignment can include several roles. Each entry shows how many people hold that role.</p>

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

            </div>
        </div>
    );
};

export default RolePermissionsPage;
