import type { HealthcareService } from 'fhir/r4';
import type { Combination } from './bookabilityScopes';

export type ServiceOffers = {
    online: ReadonlySet<string>;
    staff: ReadonlySet<string>;
    withoutSchedule: ReadonlySet<string>;
};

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
    return { online, staff, withoutSchedule: new Set([...active].filter(id => !staff.has(id))) };
}
