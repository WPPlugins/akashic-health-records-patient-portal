// WHO CANNOT SIGN IN, on the staff directory. The authorizer counts a role only when its admission is proved, and
// the directory showed every role not switched off as current staff, so an admin could not see who cannot sign in.
// The infrastructure repo answers per person with the authorizer's own grant read (GET /R4/staff-role-standing,
// handlers/StaffRoleStanding/get.ts); this module reads that answer strictly and turns it into the row's words.
//
// IT CLAIMS NOTHING IT DID NOT READ. A failed read, an unknown standing, or a held role the answer does not name is
// "Sign-in not checked" - never "can" and never "cannot". The words are about the roles the person holds NOW
// (heldPractitionerRoles); a role already ended is the period rule's to state, not this one's.
import type { RowStatusTone } from '../../components/ui/row-meta';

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

const NOT_CHECKED = { text: 'Sign-in not checked', tone: 'plain' as RowStatusTone };

/** The row's words for the roles held now, or undefined while reading and when every held role counts. */
export const signInWords = (read: RoleStandingRead | undefined, heldRoleIds: readonly string[]): { text: string; tone: RowStatusTone } | undefined => {
    if (!read || read.state === 'loading') return undefined;
    if (read.state === 'failed') return NOT_CHECKED;
    const { account, roles } = read.answer;
    if (account === 'none') return { text: 'No sign-in account', tone: 'attention' };
    if (account === 'disabled') return { text: 'Sign-in turned off', tone: 'attention' };
    const byId = new Map(roles.map(role => [role.roleId, role.standing]));
    const held = heldRoleIds.map(id => byId.get(id));
    if (account === 'unknown' || held.some(standing => standing === undefined || standing === 'unknown')) {
        // A role refused while others are unread still says what is known.
        return held.some(standing => standing === 'not-counted') && held.some(standing => standing === 'counted')
            ? { text: 'A role is not in effect', tone: 'attention' } : NOT_CHECKED;
    }
    const refused = held.filter(standing => standing === 'not-counted').length;
    if (refused === 0) return undefined;
    return refused === held.length ? { text: 'Can’t sign in here', tone: 'attention' } : { text: 'A role is not in effect', tone: 'attention' };
};
