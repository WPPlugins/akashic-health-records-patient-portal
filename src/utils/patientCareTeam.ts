import type { Appointment, CareTeam, Encounter } from 'fhir/r4';
import type { PractitionerWithRoles } from '../services/PractitionerService';
import { heldPractitionerRoles, periodStanding } from './heldPractitionerRoles';
import { isOutsideProvidersTeam } from './outsideProviders';
import { isPatientVisibleProvider } from './patientVisibleProviders';
import { appointmentInQuery } from './appointmentHoldScope';

const isClinicianReference = (ref: string | undefined): ref is string =>
    Boolean(ref && /^(Practitioner|PractitionerRole)\/[A-Za-z0-9.-]{1,64}$/.test(ref));

export const careTeamMemberReferences = (
    teams: readonly CareTeam[], patientId: string, organizationId: string, now = Date.now(),
): Set<string> => new Set(teams
    .filter(team => team.resourceType === 'CareTeam' && team.status === 'active'
        && team.subject?.reference === `Patient/${patientId}`
        && team.managingOrganization?.some(ref => ref.reference === `Organization/${organizationId}`)
        && periodStanding(team, now) === 'current' && !isOutsideProvidersTeam(team))
    .flatMap(team => team.participant ?? [])
    .filter(member => periodStanding(member, now) === 'current'
        && (!member.onBehalfOf?.reference || member.onBehalfOf.reference === `Organization/${organizationId}`))
    .map(member => member.member?.reference)
    .filter(isClinicianReference));

export const patientCareTeamStaff = (
    staff: readonly PractitionerWithRoles[], members: ReadonlySet<string>, organizationId: string, now = Date.now(),
): PractitionerWithRoles[] => {
    const found = new Map<string, PractitionerWithRoles>();
    for (const person of staff) {
        const id = person.practitioner.id;
        const roles = heldPractitionerRoles(person.roles, now)
            .filter(role => role.organization?.reference === `Organization/${organizationId}`);
        if (id && roles.length && isPatientVisibleProvider(roles)
            && (members.has(`Practitioner/${id}`) || roles.some(role => role.id && members.has(`PractitionerRole/${role.id}`)))) {
            found.set(id, { ...person, roles });
        }
    }
    return [...found.values()];
};

export const visitCarerReferences = (
    appointments: readonly Appointment[], encounters: readonly Encounter[], patientId: string, organizationId: string,
): Set<string> => {
    const booked = appointments
        .filter(appointment => appointmentInQuery(appointment, { patientId, organizationId })
            && ['booked', 'arrived', 'checked-in', 'fulfilled'].includes(appointment.status))
        .flatMap(appointment => appointment.participant ?? [])
        .filter(participant => participant.status !== 'declined')
        .map(participant => participant.actor?.reference);
    const seen = encounters
        .filter(encounter => encounter.subject?.reference === `Patient/${patientId}`
            && encounter.serviceProvider?.reference === `Organization/${organizationId}`
            && ['arrived', 'triaged', 'in-progress', 'onleave', 'finished'].includes(encounter.status))
        .flatMap(encounter => encounter.participant ?? [])
        .map(participant => participant.individual?.reference);
    return new Set([...booked, ...seen].filter(isClinicianReference));
};
