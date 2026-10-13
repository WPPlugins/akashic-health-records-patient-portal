import type { Appointment, CodeableConcept, HealthcareService } from 'fhir/r4';

/** The catalogue service whose type shares a code with the visit's serviceType, or '' when none does. */
export const visitServiceIdFor = (appointment: Appointment | undefined, services: HealthcareService[]): string => {
    const codes = new Set(
        (appointment?.serviceType ?? [])
            .flatMap((concept) => (concept.coding ?? []).map((coding) => coding.code))
            .filter((code): code is string => Boolean(code)),
    );
    if (codes.size === 0) return '';
    return services.find((service) =>
        (service.type ?? []).some((t) => (t.coding ?? []).some((c) => c.code && codes.has(c.code))),
    )?.id ?? '';
};

/** What the visit says it was booked for, read from the visit itself. */
export const bookedServiceLabel = (appointment: Appointment | undefined): string | undefined => {
    const [concept] = appointment?.serviceType ?? [];
    return concept?.text || concept?.coding?.find((c) => c.display)?.display || undefined;
};

/**
 * The service fields an edit writes. A service nobody changed stays exactly as booked even when the
 * form could not match it to the catalogue: an edit to the time must not quietly erase the service.
 */
export const serviceFieldsToSave = (args: {
    selectedService: HealthcareService | undefined;
    appointment: Appointment | undefined;
    isEditMode: boolean;
    serviceTouched: boolean;
}): { serviceType: CodeableConcept[] | undefined; serviceCategory: CodeableConcept[] | undefined } => {
    if (args.selectedService) return { serviceType: args.selectedService.type, serviceCategory: args.selectedService.category };
    if (args.isEditMode && !args.serviceTouched) {
        return { serviceType: args.appointment?.serviceType, serviceCategory: args.appointment?.serviceCategory };
    }
    return { serviceType: undefined, serviceCategory: undefined };
};
