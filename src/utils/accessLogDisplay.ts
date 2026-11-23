import type { AuditEventRow } from './auditEventRow';
import { GENERIC_RESOURCE_LABEL, resourceLabel } from './history/resourceLabel';

export const accessLogName = (name?: string, reference?: string): string | undefined => {
    const value = name?.trim();
    if (!value || value === reference
        || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(value)
        || /^[0-9a-f]{32}$/i.test(value)
        || /^[A-Z][A-Za-z]+\//.test(value)) return undefined;
    return value;
};

export const accessLogPatientText = (text: string): string =>
    text.replace(/\byour\b/g, "the patient's").replace(/\byou use\b/g, 'the patient uses')
        .replace(/\byou\b/g, 'the patient');

const PRACTICE_RESOURCES = new Map([
    ['PracticeReport', 'Practice report'],
    ['SchedulingReport', 'Scheduling report'],
    ['Organization', 'Practice information'],
    ['PractitionerRole', 'Staff roles'],
    ['Location', 'Practice locations'],
    ['Schedule', 'Schedules'],
    ['Questionnaire', 'Forms'],
    ['Subscription', 'Subscription'],
]);

export const accessLogResource = (row: AuditEventRow, action?: string): string => {
    const { resourceType, what, entityName, subject } = row;
    const individual = what?.includes('/');

    if (resourceType === 'AuditEvent') return subject ? 'Patient access log' : 'Practice Access Log';
    if (resourceType === 'Organization' && entityName === 'Organization contractors') return 'Practice contractors';
    if (resourceType === 'Practitioner') return action === 'R' && !individual ? 'Staff list' : 'Staff profile';
    if (resourceType === 'HealthcareService') return action === 'R' && !individual ? 'Services' : 'Service';
    if (resourceType === 'Patient') return /^Patient\/[A-Za-z0-9.-]{1,64}$/.test(what ?? '') ? 'Patient profile' : 'Patient list';

    const practiceResource = resourceType && PRACTICE_RESOURCES.get(resourceType);
    if (practiceResource) return practiceResource;

    const label = resourceLabel(resourceType);
    if (label === GENERIC_RESOURCE_LABEL) return subject ? "the patient's record" : 'Item not identified';
    return accessLogPatientText(label);
};

export const accessLogOutcome = (outcome?: string): string => {
    if (outcome === '0') return 'Successful';
    if (outcome === '4' || outcome === '8' || outcome === '12') return 'Did not go through';
    return 'Outcome not known';
};
