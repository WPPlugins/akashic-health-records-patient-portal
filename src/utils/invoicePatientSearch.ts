import type { Patient } from 'fhir/r4';

export const invoicePatientCandidatesPath = '/invoice-patient-candidates';

export interface InvoicePatientCandidate {
    id: string;
    name?: string;
    birthDate?: string;
}

export type InvoicePatientLookup = { id: string } | { name?: string; birthDate?: string };

export const invoiceCandidatePatient = (candidate: InvoicePatientCandidate): Patient => ({
    resourceType: 'Patient',
    id: candidate.id,
    ...(candidate.name ? { name: [{ text: candidate.name }] } : {}),
    ...(candidate.birthDate ? { birthDate: candidate.birthDate } : {}),
});

export const invoicePatientLookupOf = (query: string): InvoicePatientLookup => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(query)) return { birthDate: query };
    const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(query);
    if (us) return { birthDate: `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}` };
    return { name: query };
};
