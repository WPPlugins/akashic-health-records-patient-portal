import { resourceLabel } from './history/resourceLabel';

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

export const accessLogResource = (type?: string): string => accessLogPatientText(resourceLabel(type));

export const accessLogOutcome = (outcome?: string): string => {
    if (outcome === '0') return 'Successful';
    if (outcome === '4' || outcome === '8' || outcome === '12') return 'Did not go through';
    return 'Outcome not known';
};
