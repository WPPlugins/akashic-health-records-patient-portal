import type { PractitionerRole } from 'fhir/r4';

/**
 * The roles a person actually HOLDS, as opposed to every role ever minted for them.
 *
 * `active: false` is this system's soft-delete for a PractitionerRole. Revoking an agency assignment
 * deactivates the role it minted rather than deleting it, deliberately, so the record can still answer
 * what access somebody had and when.
 *
 * THE DEFECT THIS IS NAMED FOR, measured on staging 2026-08-29. An agency staffer assigned to one
 * practice, holding one job function, read as "Dana Reyes - 4 roles" on that practice's own staff
 * directory, because every assign/unassign cycle had left a deactivated role behind. A practice reading
 * that row would reasonably conclude somebody had been granted more than they have, and on a permissions
 * screen that is the worst available thing to be wrong about.
 *
 * `active !== false` rather than `active === true`, matching every other reader of this field in the
 * product: a role with no `active` at all is live. Treating an absent flag as deactivated would hide
 * legitimate roles, which is the same defect pointing the other way.
 */
export const heldPractitionerRoles = (
    roles: readonly PractitionerRole[] | undefined | null,
    now: number = Date.now(),
): PractitionerRole[] => (roles ?? []).filter((role) => role.active !== false && periodStanding(role, now) === 'current');

/** Why a person holds no role here: the first role outside its period names it, else every role is off. */
export type NotHeldReason = 'deactivated' | 'ended' | 'not-started' | 'unreadable-period';
export const notHeldReason = (
    roles: readonly PractitionerRole[] | undefined | null,
    now: number = Date.now(),
): NotHeldReason | undefined => {
    if (heldPractitionerRoles(roles, now).length) return undefined;
    for (const role of roles ?? []) {
        const standing = role.active === false ? 'current' : periodStanding(role, now);
        if (standing !== 'current') return standing;
    }
    return 'deactivated';
};

/*
 * A ROLE GRANTS ONLY INSIDE ITS STORED PERIOD, and the directory must say the same as the server. This is the
 * server's own rule, `withinPeriod` in the infrastructure repo (utils/joinedRoleRead.ts): a FHIR date or dateTime
 * names the instants [from, until), an end includes the whole value it names, a timestamp must carry its zone,
 * and a period that cannot be read is not proof the role is current. Before this, a role whose period had ended
 * read as current staff, though its holder could not sign in to the practice.
 */
const FHIR_DATE_TIME = /^(\d{4})(?:-(\d{2})(?:-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|([+-])(\d{2}):(\d{2})))?)?)?$/;

const isCalendarDay = (year: number, month: number, day: number): boolean => {
    const at = new Date(Date.UTC(year, month - 1, day));
    return month >= 1 && month <= 12 && at.getUTCMonth() === month - 1 && at.getUTCDate() === day;
};

const instantsNamedBy = (value: string): { from: number; until: number } | undefined => {
    const match = FHIR_DATE_TIME.exec(value);
    if (!match) return undefined;
    const [, y, m, d, hh, mm, ss, fraction, zone, sign, zoneHours, zoneMinutes] = match;
    const year = Number(y);
    if (m === undefined) return { from: Date.UTC(year, 0, 1), until: Date.UTC(year + 1, 0, 1) };
    const month = Number(m);
    if (month < 1 || month > 12) return undefined;
    if (d === undefined) return { from: Date.UTC(year, month - 1, 1), until: Date.UTC(year, month, 1) };
    const day = Number(d);
    if (!isCalendarDay(year, month, day)) return undefined;
    if (hh === undefined) return { from: Date.UTC(year, month - 1, day), until: Date.UTC(year, month - 1, day + 1) };
    const [hour, minute, second] = [Number(hh), Number(mm), Number(ss)];
    if (hour > 23 || minute > 59 || second > 60) return undefined;
    let offsetMinutes = 0;
    if (zone !== 'Z') {
        const [oh, om] = [Number(zoneHours), Number(zoneMinutes)];
        if (om > 59 || oh > 14 || (oh === 14 && om !== 0)) return undefined;
        offsetMinutes = (sign === '-' ? -1 : 1) * (oh * 60 + om);
    }
    const millis = fraction ? Math.floor(Number(`0${fraction}`) * 1000) : 0;
    const at = Date.UTC(year, month - 1, day, hour, minute, second, millis) - offsetMinutes * 60_000;
    return { from: at, until: at + 1 };
};

export const periodStanding = (role: Pick<PractitionerRole, 'period'>, now: number): 'current' | Exclude<NotHeldReason, 'deactivated'> => {
    const { start, end } = role.period ?? {};
    if (start !== undefined) {
        const named = instantsNamedBy(start);
        if (!named) return 'unreadable-period';
        if (now < named.from) return 'not-started';
    }
    if (end !== undefined) {
        const named = instantsNamedBy(end);
        if (!named) return 'unreadable-period';
        if (now >= named.until) return 'ended';
    }
    return 'current';
};
