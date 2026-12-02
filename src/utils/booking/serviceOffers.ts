import type { HealthcareService, Schedule } from 'fhir/r4';
import type { Combination } from './bookabilityScopes';
import { isPatientOnly, type BookabilityBlocker } from './bookabilityReasons';
import { resolveBookability, type BookabilityContext } from './resolveBookability';

export type ServiceOffers = {
    online: ReadonlySet<string>;
    staff: ReadonlySet<string>;
    unbookable: ReadonlySet<string>;
};

export type UnavailableServiceReason = 'no-schedule' | 'review-schedules' | BookabilityBlocker;

export function summarizeServiceOffers(
    catalogue: readonly HealthcareService[],
    combinations: readonly Pick<Combination, 'serviceId' | 'staffBookable' | 'bookable'>[],
): ServiceOffers {
    const active = new Set(catalogue.flatMap(service => service.id && service.active !== false ? [service.id] : []));
    const online = new Set<string>();
    const staff = new Set<string>();
    for (const { serviceId, staffBookable, bookable } of combinations) {
        if (!serviceId || !active.has(serviceId)) continue;
        if (staffBookable || bookable) staff.add(serviceId);
        if (bookable) online.add(serviceId);
    }
    return { online, staff, unbookable: new Set([...active].filter(id => !staff.has(id))) };
}

/** Called with the practice's complete schedule list and only the services that cannot be booked. */
export function unavailableServiceReasons(
    unbookable: ReadonlySet<string>,
    schedules: readonly Schedule[],
    context: BookabilityContext,
): ReadonlyMap<string, UnavailableServiceReason> {
    const assigned = new Map<string, Schedule[]>();
    for (const schedule of schedules) {
        const services = new Set((schedule.actor ?? []).flatMap(({ reference }) =>
            reference?.startsWith('HealthcareService/') ? [reference.slice('HealthcareService/'.length)] : []));
        for (const service of services) {
            if (!unbookable.has(service)) continue;
            const list = assigned.get(service);
            if (list) list.push(schedule);
            else assigned.set(service, [schedule]);
        }
    }

    const reasons = new Map<string, UnavailableServiceReason>();
    for (const service of unbookable) {
        const blocks = assigned.get(service);
        if (!blocks) {
            reasons.set(service, 'no-schedule');
            continue;
        }

        // Use a reason only when it explains every assigned schedule and location.
        const results = blocks.flatMap(schedule => {
            const locations = context.accessors.locationIds(schedule);
            return (locations.length ? locations : [undefined]).flatMap(location =>
                resolveBookability([schedule], { service, location }, context));
        });
        const shared = results[0]?.blockers.find(blocker =>
            !isPatientOnly(blocker) && results.every(result => result.blockers.includes(blocker)));
        reasons.set(service, shared ?? 'review-schedules');
    }
    return reasons;
}
