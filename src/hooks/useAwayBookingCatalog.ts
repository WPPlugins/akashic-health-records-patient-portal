import { useCallback, useEffect, useState } from "react";
import type { Appointment, Bundle, HealthcareService, Location, Organization, Patient, Schedule } from "fhir/r4";
import {
    useAppointmentServiceContext,
    useHealthcareServiceServiceContext,
    useLocationServiceContext,
    usePractitionerServiceContext,
    useScheduleServiceContext,
    type PractitionerWithRoles,
} from "../services";

export interface AwayBookingCatalog {
    schedules: Schedule[];
    practitioners: PractitionerWithRoles[];
    locations: Location[];
    healthcareServices: HealthcareService[];
    appointments: Appointment[];
    loading: boolean;
    refreshAppointments: () => Promise<Appointment[]>;
}

const NONE: never[] = [];

const resourcesOf = <T,>(bundle: Bundle<T> | undefined, type: string): T[] =>
    (bundle?.entry ?? []).flatMap((entry) => {
        const resource = entry.resource as (T & { resourceType?: string }) | undefined;
        return resource && (!resource.resourceType || resource.resourceType === type) ? [resource] : [];
    });

// Booking at a practice other than the portal's own reads that practice's catalog under its own
// organization, into this hook's state and never the portal's shared lists. For the portal's own
// practice it returns undefined and the shared lists are used as before.
export const useAwayBookingCatalog = (organization: Organization | undefined, patient: Patient | undefined): AwayBookingCatalog | undefined => {
    const { fetchSchedules } = useScheduleServiceContext();
    const { fetchPractitioners } = usePractitionerServiceContext();
    const { fetchLocations } = useLocationServiceContext();
    const { fetchHealthcareServices } = useHealthcareServiceServiceContext();
    const { fetchAppointments } = useAppointmentServiceContext();
    const organizationId = organization?.id;
    const patientId = patient?.id;
    const [catalog, setCatalog] = useState<Omit<AwayBookingCatalog, "refreshAppointments"> & { organizationId?: string }>();

    const refreshAppointments = useCallback(async (): Promise<Appointment[]> => {
        if (!organizationId || !patient) return [];
        const appointments = resourcesOf<Appointment>(await fetchAppointments(patient, undefined, undefined, organizationId), "Appointment");
        setCatalog((current) => (current?.organizationId === organizationId ? { ...current, appointments } : current));
        return appointments;
    }, [organizationId, patient, fetchAppointments]);

    useEffect(() => {
        if (!organization || !organizationId) {
            setCatalog(undefined);
            return;
        }
        let active = true;
        setCatalog({ organizationId, schedules: NONE, practitioners: NONE, locations: NONE, healthcareServices: NONE, appointments: NONE, loading: true });
        const settle = <T,>(read: Promise<T>, fallback: T) => read.catch((err) => {
            console.error(`Error loading booking data for practice ${organizationId}:`, err);
            return fallback;
        });
        void Promise.all([
            settle(fetchSchedules(undefined, organizationId), undefined),
            settle(fetchPractitioners(organizationId), undefined),
            settle(fetchLocations(organization), undefined),
            settle(fetchHealthcareServices(organization, true), undefined),
            patient ? settle(fetchAppointments(patient, undefined, undefined, organizationId), undefined) : Promise.resolve(undefined),
        ]).then(([schedules, practitioners, locations, services, appointments]) => {
            if (!active) return;
            setCatalog({
                organizationId,
                schedules: resourcesOf<Schedule>(schedules, "Schedule"),
                practitioners: resourcesOf<PractitionerWithRoles>(practitioners as Bundle<PractitionerWithRoles> | undefined, ""),
                locations: resourcesOf<Location>(locations, "Location"),
                healthcareServices: resourcesOf<HealthcareService>(services, "HealthcareService"),
                appointments: resourcesOf<Appointment>(appointments, "Appointment"),
                loading: false,
            });
        });
        return () => { active = false; };
        // The practice and the patient, by id, are what change these reads.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [organizationId, patientId, fetchSchedules, fetchPractitioners, fetchLocations, fetchHealthcareServices, fetchAppointments]);

    if (!organizationId || catalog?.organizationId !== organizationId) {
        return organizationId ? { schedules: NONE, practitioners: NONE, locations: NONE, healthcareServices: NONE, appointments: NONE, loading: true, refreshAppointments } : undefined;
    }
    return { ...catalog, refreshAppointments };
};
