// WHO CANNOT SIGN IN, on the staff directory. The authorizer counts a role only when its admission is proved, and
// the directory showed every role not switched off as current staff, so an admin could not see who cannot sign in.
// The infrastructure repo answers per person with the authorizer's own grant read (GET /R4/staff-role-standing,
// handlers/StaffRoleStanding/get.ts); this module reads that answer strictly and turns it into the row's words.
//
// IT CLAIMS NOTHING IT DID NOT READ. A failed read, an unknown standing, or a held role the answer does not name says
// nothing: "not checked" gave an admin nothing to act on, and history trails a role save, so it showed after every
// edit. A refused role that adds nothing to the counted ones costs the person nothing, so it is not flagged either:
// founded practices carry a leftover plain staff role beside the admin one. The words are about the roles held NOW
// (heldPractitionerRoles); a role already ended is the period rule's to state, not this one's.
import type { PractitionerRole } from 'fhir/r4';
import type { RowStatusTone } from '../../components/ui/row-meta';
import { getPractitionerRoleWorkspaces } from '../staffRoleCatalog';

export type RoleStanding =
    | { roleId: string; standing: 'counted' }
    | { roleId: string; standing: 'not-counted' | 'unknown'; reason: string };
export interface RoleStandingAnswer {
    practitionerId: string;
    account: 'found' | 'disabled' | 'none' | 'unknown';
    roles: RoleStanding[];
}
export type RoleStandingRead = { state: 'loading' } | { state: 'failed' } | { state: 'read'; answer: RoleStandingAnswer };

const ACCOUNTS = new Set(['found', 'disabled', 'none', 'unknown']);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The answer for this person, or undefined when it is not one. */
export const parseRoleStanding = (body: unknown, practitionerId: string): RoleStandingAnswer | undefined => {
    if (!body || typeof body !== 'object') return undefined;
    const { practitionerId: named, account, roles } = body as Record<string, unknown>;
    if (named !== practitionerId || !ACCOUNTS.has(account as string) || !Array.isArray(roles)) return undefined;
    const kept: RoleStanding[] = [];
    for (const entry of roles) {
        if (!entry || typeof entry !== 'object') return undefined;
        const { roleId, standing, reason } = entry as Record<string, unknown>;
        if (!text(roleId)) return undefined;
        if (standing === 'counted') kept.push({ roleId, standing });
        else if ((standing === 'not-counted' || standing === 'unknown') && text(reason)) kept.push({ roleId, standing, reason });
        else return undefined;
    }
    return { practitionerId, account: account as RoleStandingAnswer['account'], roles: kept };
};

const codesOf = (role: PractitionerRole): string[] =>
    (role.code ?? []).flatMap(concept => concept.coding ?? []).map(coding => [coding.system, coding.code].join(' '));

// Permissions key on role codes and workspaces open from the role, so a role with neither beyond the counted ones grants nothing.
const addsNothing = (role: PractitionerRole, counted: readonly PractitionerRole[]): boolean => {
    const codes = new Set(counted.flatMap(codesOf));
    const workspaces = new Set(counted.flatMap(held => getPractitionerRoleWorkspaces(held)));
    return codesOf(role).every(code => codes.has(code)) && getPractitionerRoleWorkspaces(role).every(name => workspaces.has(name));
};

/** The row's words for the roles held now, or undefined while reading, when unsettled, and when nothing is lost. */
export const signInWords = (read: RoleStandingRead | undefined, heldRoles: readonly PractitionerRole[]): { text: string; tone: RowStatusTone } | undefined => {
    if (read?.state !== 'read') return undefined;
    const { account, roles } = read.answer;
    if (account === 'none') return { text: 'No sign-in account', tone: 'attention' };
    if (account === 'disabled') return { text: 'Sign-in turned off', tone: 'attention' };
    const byId = new Map(roles.map(role => [role.roleId, role.standing]));
    const standingOf = (role: PractitionerRole) => byId.get(role.id as string);
    const counted = heldRoles.filter(role => standingOf(role) === 'counted');
    const refused = heldRoles.filter(role => standingOf(role) === 'not-counted');
    if (refused.length === 0) return undefined;
    if (counted.length === 0) {
        const unsettled = account === 'unknown' || heldRoles.some(role => standingOf(role) !== 'not-counted');
        if (unsettled) return undefined;
        // Say the next step: a role outside its dates is fixed on the role; anything else needs Akashic support.
        const reasons = new Map(roles.map(role => [role.roleId, role.standing === 'counted' ? undefined : role.reason]));
        const datesOnly = refused.every(role => reasons.get(role.id as string) === 'outside-period');
        return { text: datesOnly ? 'Can’t sign in · Their role dates don’t include today' : 'Can’t sign in here · Contact Akashic support', tone: 'attention' };
    }
    if (refused.every(role => addsNothing(role, counted))) return undefined;
    return { text: 'One role isn’t working · Contact Akashic support', tone: 'attention' };
};
