/**
 * What an electronic records file leaves out, grouped for the person approving it. Each group says which records
 * it touches; the server's own path and reason stay with the omission for the Details view.
 */
export type StructuredOmissionCode =
    | 'linked-record-not-included' | 'patient-not-confirmed' | 'withheld-link-detail'
    | 'link-identifier' | 'akashic-detail' | 'akashic-tracking' | 'critical-finding-told' | 'narrative' | 'file-not-included';

export interface StructuredOmission { where: string; reason: string; code?: StructuredOmissionCode; record?: string; path?: string }

export interface OmissionGroup { key: string; heading: string; text: string }

const NOUNS: Record<string, [string, string]> = {
    AllergyIntolerance: ['allergy', 'allergies'], MedicationRequest: ['prescription', 'prescriptions'],
    MedicationStatement: ['medication', 'medications'], Encounter: ['visit', 'visits'], ClinicalImpression: ['visit note', 'visit notes'], Condition: ['condition', 'conditions'],
    Observation: ['result', 'results'], DiagnosticReport: ['report', 'reports'], Immunization: ['vaccination', 'vaccinations'],
    Procedure: ['procedure', 'procedures'], DocumentReference: ['document', 'documents'], CarePlan: ['care plan', 'care plans'],
    Goal: ['goal', 'goals'], Appointment: ['appointment', 'appointments'], ServiceRequest: ['order', 'orders'],
    FamilyMemberHistory: ['family history entry', 'family history entries'], Coverage: ['insurance record', 'insurance records'],
    QuestionnaireResponse: ['form answer', 'form answers'], Patient: ['patient details record', 'patient details records'],
};

/** "1 allergy, 2 prescriptions and 3 visits", counting each record once. */
const recordsWord = (records: string[]): string => {
    const byType = new Map<string, Set<string>>();
    for (const record of records) {
        const type = record.split('/')[0] ?? '';
        byType.set(type, (byType.get(type) ?? new Set<string>()).add(record));
    }
    const parts = [...byType].map(([type, ids]) => {
        const [one, many] = NOUNS[type] ?? ['other record', 'other records'];
        return `${ids.size} ${ids.size === 1 ? one : many}`;
    });
    return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '';
};

// Most decision-relevant first. A withheld link's own details leave with the link, so they add no group of their own.
const BEFORE_APPROVAL = 'Open Details and check them before you approve.';
const AFTER_APPROVAL = 'Open Details to see them.';
const GROUPS: Array<{ code: StructuredOmissionCode; heading: string; text: (on: string, check: string) => string }> = [
    { code: 'narrative', heading: 'Extra written text',
        text: (on) => `Left out on ${on}. Only the structured details of these records are in this file.` },
    { code: 'critical-finding-told', heading: 'Who was told about a critical result',
        text: (on) => `Left out on ${on}. The file does not show who was told, how or when. Pass this on separately if the recipient needs it.` },
    { code: 'file-not-included', heading: 'Attached files',
        text: (on) => `Files attached to ${on} are not inside this file. Document files, above, shows which are attached to the packet.` },
    { code: 'akashic-detail', heading: 'Other Akashic details',
        text: (on, check) => `Left out on ${on}. These may include clinical information. ${check}` },
    { code: 'patient-not-confirmed', heading: 'Links to a patient',
        text: (on) => `Left out on ${on}, because the linked patient could not be confirmed as this patient.` },
    { code: 'linked-record-not-included', heading: 'Links to other records',
        text: (on) => `Left out on ${on}, because the linked records (for example, who recorded or ordered it) are not in this file. The records themselves are included.` },
    { code: 'akashic-tracking', heading: 'Akashic record-keeping',
        text: (on) => `Left out on ${on}. These are markers Akashic keeps for its own scheduling and history, not part of the medical record.` },
    { code: 'link-identifier', heading: 'Extra ID numbers on links',
        text: (on) => `Left out on ${on}. The links still work inside this file.` },
];

export function summariseOmissions(omissions: readonly StructuredOmission[], beforeApproval = true): OmissionGroup[] {
    const check = beforeApproval ? BEFORE_APPROVAL : AFTER_APPROVAL;
    const groups: OmissionGroup[] = [];
    for (const group of GROUPS) {
        const records = omissions.filter((o) => o.code === group.code).map((o) => o.record ?? o.where.split(' ')[0]);
        if (records.length) groups.push({ key: group.code, heading: group.heading, text: group.text(recordsWord(records), check) });
    }
    const known = new Set<string>([...GROUPS.map((g) => g.code), 'withheld-link-detail']);
    // A reason this screen has no words for stays visibly unresolved; its exact text is in Details.
    const unknown = omissions.filter((o) => !o.code || !known.has(o.code)).map((o) => o.record ?? o.where.split(' ')[0]);
    if (unknown.length) {
        // Unexplained items go right after the clinical groups, not below the bookkeeping.
        const at = groups.findIndex((g) => !['narrative', 'critical-finding-told', 'file-not-included', 'akashic-detail'].includes(g.key));
        const group = { key: 'unexplained', heading: 'Other items', text: `Left out on ${recordsWord(unknown)}. This screen cannot describe them. ${check}` };
        groups.splice(at === -1 ? groups.length : at, 0, group);
    }
    return groups;
}
