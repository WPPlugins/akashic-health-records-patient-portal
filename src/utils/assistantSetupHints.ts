import type { Bundle, PractitionerRole, Schedule } from 'fhir/r4';
import type { PractitionerWithRoles } from '../services/PractitionerService';
import { heldPractitionerRoles } from './heldPractitionerRoles';
import { rolesForOrganization } from './practitionerRoleOrgScope';
import { holdsClinicalRole } from './staffRoleCatalog';
import { isClinicianEnabled } from './clinicianEnabled';
import { missingProfileItems, staffProfileStatus } from './staffProfileCompleteness';
import { isSearchTruncated } from './fetchAllPagesAsBundle';
import { isAsOfIncomplete, isServedAtCutoff } from './searchTruncation';
import { mayMissRecentWrite } from './recentWritesUnresolved';

export type AssistantSetupState = 'present' | 'missing' | 'unknown' | 'not-needed';
export type AssistantSetupHintKey = 'staffProfile' | 'practitionerProfile' | 'services' | 'specialties' | 'schedule'
    | 'organizationContact' | 'organizationLogo' | 'organizationPortalPages' | 'organizationPracticeTypes';
export type AssistantSetupHints = Readonly<Partial<Record<AssistantSetupHintKey, AssistantSetupState>>>;

interface Input {
    practitionerId: string;
    organizationId?: string;
    practitioner?: PractitionerWithRoles;
    schedules?: Bundle<Schedule>;
    now?: Date;
}

function ownSchedules(
    bundle: Bundle<Schedule> | undefined,
    practitionerId: string,
    roles: PractitionerRole[],
): Schedule[] | undefined {
    // A partial or shared list cannot show that this person has no schedule.
    if (!bundle || bundle.resourceType !== 'Bundle' || bundle.type !== 'searchset'
        || (bundle.entry !== undefined && !Array.isArray(bundle.entry))
        || (bundle.link !== undefined && !Array.isArray(bundle.link))) return undefined;
    if ((bundle.link ?? []).some(link => !link || typeof link.relation !== 'string' || link.relation === 'next')
        || isSearchTruncated(bundle) || isAsOfIncomplete(bundle) || isServedAtCutoff(bundle)
        || mayMissRecentWrite(bundle)) return undefined;
    const entries = bundle.entry ?? [];
    if (bundle.total !== undefined && (!Number.isInteger(bundle.total) || bundle.total !== entries.length)) return undefined;
    const ownActors = new Set([`Practitioner/${practitionerId}`,
        ...roles.flatMap(role => role.id ? [`PractitionerRole/${role.id}`] : [])]);
    const schedules: Schedule[] = [];
    for (const entry of entries) {
        const schedule = entry?.resource;
        if (!schedule || schedule.resourceType !== 'Schedule' || !schedule.id || entry.search?.mode === 'outcome'
            || !Array.isArray(schedule.actor) || schedule.actor.some(actor => !actor || typeof actor.reference !== 'string'
                || !/^[A-Za-z][A-Za-z0-9]*\/[A-Za-z0-9.-]{1,64}$/.test(actor.reference))
            || !schedule.actor.some(actor => ownActors.has(actor.reference as string))) return undefined;
        schedules.push(schedule);
    }
    return schedules;
}

export function projectAssistantSetupHints(input: Input): AssistantSetupHints {
    const hints: Partial<Record<AssistantSetupHintKey, AssistantSetupState>> = {
        staffProfile: 'unknown', practitionerProfile: 'unknown', services: 'unknown', specialties: 'unknown',
        schedule: 'unknown',
    };

    const own = input.practitioner;
    if (!input.practitionerId || own?.practitioner?.resourceType !== 'Practitioner'
        || own.practitioner.id !== input.practitionerId) return hints;

    const completeness = own.profileCompleteness;
    const knownScope = completeness?.scope === 'summary' || completeness?.scope === 'full';
    if (knownScope && typeof completeness.hasHomeProfile === 'boolean'
        && (completeness.scope === 'summary' || completeness.hasHomeProfile === false
            || (typeof completeness.hasPersonalPhone === 'boolean' && typeof completeness.hasPersonalEmail === 'boolean'))) {
        const status = staffProfileStatus(completeness, { isProvider: false });
        const missing = missingProfileItems(completeness, { isProvider: false });
        hints.staffProfile = missing.length > 0 ? 'missing' : status === 'complete' ? 'present' : 'unknown';
    }

    const now = input.now?.getTime() ?? Date.now();
    if (!input.organizationId || !Array.isArray(own.roles) || !Number.isFinite(now)
        || own.roles.some(role => !role || role.resourceType !== 'PractitionerRole')) return hints;
    const roles = heldPractitionerRoles(rolesForOrganization(own.roles, input.organizationId), now)
        .filter(role => role.practitioner?.reference === `Practitioner/${input.practitionerId}`);
    const clinical = roles.filter(role => holdsClinicalRole([role]) || isClinicianEnabled(role));
    if (clinical.length === 0) {
        hints.practitionerProfile = 'not-needed';
        hints.specialties = 'not-needed';
        hints.services = 'not-needed';
    } else {
        if (knownScope && typeof completeness.hasNpi === 'boolean') {
            hints.practitionerProfile = completeness.hasNpi ? 'present' : 'missing';
        }
        hints.specialties = clinical.some(role => (role.specialty ?? []).length > 0) ? 'present' : 'missing';
        if (!roles.some(isClinicianEnabled)) hints.services = 'not-needed';
    }

    const schedules = ownSchedules(input.schedules, input.practitionerId, roles);
    if (schedules) {
        hints.schedule = schedules.length > 0 ? 'present' : 'missing';
        if (hints.services !== 'not-needed' && schedules.length > 0) {
            hints.services = schedules.some(schedule => schedule.actor.some(actor => actor.reference?.startsWith('HealthcareService/')))
                ? 'present' : 'missing';
        }
    }
    return hints;
}
