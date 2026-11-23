import type { Appointment, CodeableConcept, Coding, Condition, Encounter, Location, Organization } from 'fhir/r4';
import type { IValueSet } from '../services/ValueSetService';
import { fhirCalendarDate, practiceTimeZoneOf, usableTimeZone, validLocationTimeZoneOf } from './practiceTimezone';
import { isSiteLocation, isVirtualLocation } from './roomLocation';
import { findPrimaryLocation } from './practiceSetupSteps';
import { appointmentOwningPracticeId } from './appointmentPractice';

export const VISIT_DIAGNOSIS_PROFILE = 'us-core-condition-encounter-diagnosis';
export const SNOMED_SYSTEM = 'http://snomed.info/sct';
export const ICD10_CM_SYSTEM = 'http://hl7.org/fhir/sid/icd-10-cm';
const CONDITION_CATEGORY = 'http://terminology.hl7.org/CodeSystem/condition-category';

export const isVisitDiagnosisCategory = (coding: Coding | undefined) =>
    coding?.system === CONDITION_CATEGORY && coding.code === 'encounter-diagnosis';

export function visitBillingEdition(start: string | undefined, organization: Organization | null, siteZone?: string): string | undefined {
    if (!start) return undefined;
    const zone = siteZone ?? usableTimeZone(practiceTimeZoneOf(organization));
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(start);
    const zonedInstant = /T.*(?:Z|[+-]\d\d:\d\d)$/.test(start) && Number.isFinite(Date.parse(start));
    const localDate = dateOnly ? start
        : zonedInstant && zone ? fhirCalendarDate(start, zone)
        : zonedInstant && /[+-]\d\d:\d\d$/.test(start) ? start.slice(0, 10) : undefined;
    if (!localDate) return undefined;
    return String(Number(localDate.slice(0, 4)) + (localDate.slice(5, 7) >= '10' ? 1 : 0));
}

function localReferenceId(reference: string | undefined, resourceType: 'Location' | 'Appointment'): string | undefined {
    const prefix = resourceType + '/';
    const id = reference?.startsWith(prefix) ? reference.slice(prefix.length) : undefined;
    return id && /^[A-Za-z0-9.-]{1,64}$/.test(id) && id !== '.' && id !== '..' ? id : undefined;
}

export async function resolveVisitBillingEdition(
    visit: Encounter, organization: Organization,
    getLocation: (id: string) => Promise<Location | undefined>,
    getAppointment: (id: string) => Promise<Appointment | undefined>,
    getPracticeLocations: () => Promise<Location[]>,
): Promise<string | undefined> {
    const start = visit.period?.start;
    if (!start || /^\d{4}-\d{2}-\d{2}$/.test(start)) return visitBillingEdition(start, organization);

    const findLocation = async (id: string) => {
        const location = await getLocation(id);
        if (location?.resourceType !== 'Location' || location.id !== id || isVirtualLocation(location)) return undefined;
        return location;
    };
    const seen = new Set<string>();
    const findZone = async (reference: string | undefined) => {
        const id = localReferenceId(reference, 'Location');
        if (!id || seen.has(id)) return undefined;
        seen.add(id);
        const location = await findLocation(id);
        const zone = validLocationTimeZoneOf(location);
        if (zone) return zone;
        const parentId = localReferenceId(location?.partOf?.reference, 'Location');
        const parent = parentId && parentId !== id ? await findLocation(parentId) : undefined;
        return validLocationTimeZoneOf(parent) ?? undefined;
    };

    for (const link of visit.location ?? []) {
        if (link.status === 'planned' || link.status === 'reserved') continue;
        const zone = await findZone(link.location?.reference);
        if (zone) return visitBillingEdition(start, organization, zone);
    }
    // A checked-in visit can carry its site only on the linked appointment.
    const subject = visit.subject?.reference;
    if (!subject) return visitBillingEdition(start, organization);
    for (const link of visit.appointment ?? []) {
        const id = localReferenceId(link.reference, 'Appointment');
        if (!id) continue;
        const appointment = await getAppointment(id);
        if (appointment?.resourceType !== 'Appointment' || appointment.id !== id
            || appointmentOwningPracticeId(appointment) !== organization.id
            || !appointment.participant?.some(participant => participant.actor?.reference === subject)) continue;
        for (const participant of appointment.participant) {
            const zone = await findZone(participant.actor?.reference);
            if (zone) return visitBillingEdition(start, organization, zone);
        }
    }
    const sites = (await getPracticeLocations()).filter(location => isSiteLocation(location)
        && location.status !== 'inactive' && location.managingOrganization?.reference === 'Organization/' + organization.id);
    const primary = findPrimaryLocation(organization, sites) ?? (sites.length === 1 ? sites[0] : undefined);
    return visitBillingEdition(start, organization, validLocationTimeZoneOf(primary) ?? undefined);
}

export interface SelectedVisitBillingCode {
    coding: Coding;
    diagnosisCode: string;
    encounter: string | undefined;
}

export function originalVisitBillingFields(condition: Condition) {
    const original = condition.code;
    const clinical = original?.coding?.find(coding => coding.system === SNOMED_SYSTEM && coding.code);
    if (!clinical?.code || !condition.category?.some(category => category.coding?.some(isVisitDiagnosisCategory))) {
        return {};
    }
    const billing = original?.coding?.filter(coding => coding.system === ICD10_CM_SYSTEM) ?? [];
    const visitBillingCode: SelectedVisitBillingCode | undefined = billing.length === 1 ? {
        coding: billing[0], diagnosisCode: clinical.code, encounter: condition.encounter?.reference,
    } : undefined;
    return { code: clinical, visitDiagnosisOriginal: original, visitDiagnosisOriginalEncounter: condition.encounter?.reference, visitBillingCode };
}

export function withVisitBillingCode(
    clinical: CodeableConcept, isVisit: boolean, encounter: string | undefined,
    original: CodeableConcept | undefined, originalEncounter: string | undefined, selected: SelectedVisitBillingCode | null | undefined,
): CodeableConcept {
    const primary = clinical.coding?.[0];
    if (!isVisit || primary?.system !== SNOMED_SYSTEM || !primary.code) return clinical;
    const originalCoding = original?.coding?.find(coding => coding.system === SNOMED_SYSTEM && coding.code);
    const sameDiagnosis = originalCoding?.code === primary.code;
    const originalCodings = sameDiagnosis ? original?.coding ?? [] : clinical.coding ?? [];
    const matchingSelection = selected && selected.diagnosisCode === primary.code && selected.encounter === encounter;
    const retained = originalCodings.filter(coding => coding.system !== ICD10_CM_SYSTEM);
    const previouslyRecorded = sameDiagnosis && originalEncounter === encounter
        ? originalCodings.filter(coding => coding.system === ICD10_CM_SYSTEM) : [];
    const billing = matchingSelection ? [selected.coding] : selected === undefined ? previouslyRecorded : [];
    return { ...clinical, ...(sameDiagnosis && original ? { text: original.text } : {}), coding: [...retained, ...billing] };
}

export function billingPickerValue(
    selected: SelectedVisitBillingCode | null | undefined, clinicalCode: string, encounter: string | undefined, edition?: string,
): IValueSet | null {
    const coding = selected?.coding;
    if (!coding?.code || selected?.diagnosisCode !== clinicalCode || selected.encounter !== encounter
        || (edition !== undefined && coding.version !== edition)) return null;
    return { system: ICD10_CM_SYSTEM, code: coding.code, display: coding.display ?? coding.code };
}
