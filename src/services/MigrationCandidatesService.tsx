import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import type { ImportTransport } from './PatientImportService.tsx';
import type { CandidateDecision, ImportCandidate } from './RecordsService.tsx';

// One migrated patient's candidates and the decision on each. The answer is trusted only in the shape the server
// contract states: anything else is a failure, never a list that looks complete.

const API_URL = environment.apiUrl;
const UNREADABLE = 'The migrated candidates answer could not be read';

const KINDS = ['AllergyIntolerance', 'Condition', 'MedicationStatement', 'MedicationRequest', 'Immunization', 'Observation', 'Procedure'] as const;
export const MIGRATED_PATIENT_STATES = ['pending', 'retained', 'reviewing', 'filed', 'held-access', 'failed', 'foreign', 'excluded'] as const;
const MIGRATED_PATIENT_ACCESS = ['allowed', 'held', 'unknown'] as const;
export type MigratedPatientAccess = typeof MIGRATED_PATIENT_ACCESS[number];
export type MigratedPatientState = typeof MIGRATED_PATIENT_STATES[number];

export interface MigratedPatient { key: string; state: MigratedPatientState; patientId?: string; counts: Record<string, number> }
/** A candidate as the import review shows one, and the part of the patient's original it was read from. */
export type MigratedCandidate = ImportCandidate & { part: number };
export interface MigratedCandidatePage { patient: MigratedPatient; candidates: MigratedCandidate[]; next?: string }

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const oneOf = <T extends string>(list: readonly T[], value: unknown): value is T => list.includes(value as T);
const unreadable = (): never => { throw new Error(UNREADABLE); };

function candidateOf(value: unknown): MigratedCandidate {
    if (!record(value) || !whole(value.part) || !text(value.candidateId) || !oneOf(KINDS, value.kind)) return unreadable();
    if (!record(value.fields) || !text(value.fields.text) || !Array.isArray(value.uncertain) || typeof value.structured !== 'boolean') return unreadable();
    if (!record(value.source) || !oneOf(['pending', 'accepted', 'declined'] as const, value.decision) || !whole(value.version) || !text(value.digest)) return unreadable();
    if ((value.limits !== undefined && !Array.isArray(value.limits)) || (value.restrictions !== undefined && !Array.isArray(value.restrictions))) return unreadable();
    return value as unknown as MigratedCandidate;
}

/** One page for exactly this migration and patient; the continuation stays under this patient's parts. */
export function readMigrationCandidates(body: unknown, opId: string, patientKey: string): MigratedCandidatePage {
    if (!record(body) || body.opId !== opId || !record(body.patient) || !Array.isArray(body.candidates)) return unreadable();
    const { patient } = body;
    if (patient.key !== patientKey || !oneOf(MIGRATED_PATIENT_STATES, patient.state) || !record(patient.counts)) return unreadable();
    if (!Object.values(patient.counts).every(whole) || (patient.patientId !== undefined && !text(patient.patientId))) return unreadable();
    if (body.next !== undefined && !(text(body.next) && body.next.startsWith(`PATIENT#${patientKey}#PART#`))) return unreadable();
    return {
        patient: { key: patientKey, state: patient.state, ...(patient.patientId ? { patientId: patient.patientId as string } : {}),
            counts: { ...patient.counts } as Record<string, number> },
        candidates: body.candidates.map(candidateOf),
        ...(body.next ? { next: body.next as string } : {}),
    };
}

export const migrationCandidatesUrl = (apiUrl: string, opId: string, patientKey: string, after?: string): string =>
    `${apiUrl}/practice-migration/${encodeURIComponent(opId)}/patients/${encodeURIComponent(patientKey)}/candidates`
    + (after ? `?after=${encodeURIComponent(after)}` : '');

export const useMigrationCandidatesService = () => {
    const { get, post } = useHttpService();

    /** Reads only: one page of a migrated patient's candidates, continuing from where the page before stopped. */
    const listMigrationCandidates = useCallback(async (opId: string, patientKey: string, after?: string,
        transport?: ImportTransport): Promise<MigratedCandidatePage> => {
        const body = await get<unknown>(migrationCandidatesUrl(API_URL, opId, patientKey, after), transport ?? {});
        transport?.admit();
        return readMigrationCandidates(body, opId, patientKey);
    }, [get]);

    const checkMigrationPatientAccess = useCallback(async (opId: string, patientKey: string,
        transport: ImportTransport): Promise<MigratedPatientAccess> => {
        const body = await get<unknown>(migrationCandidatesUrl(API_URL, opId, patientKey) + '?access=only', transport);
        transport.admit();
        if (!record(body) || body.opId !== opId || body.patientKey !== patientKey || !oneOf(MIGRATED_PATIENT_ACCESS, body.access)) return unreadable();
        return body.access;
    }, [get]);

    /** Decides one candidate as the records import does; the answer is the candidate as it now stands. */
    const decideMigratedCandidate = useCallback(async (opId: string, patientKey: string, candidate: MigratedCandidate,
        decision: CandidateDecision): Promise<MigratedCandidate> => {
        const body = await post<unknown>(`${API_URL}/practice-migration/${encodeURIComponent(opId)}/candidates/${encodeURIComponent(candidate.candidateId)}/decision`,
            { ...decision, patientKey, part: candidate.part });
        return candidateOf(record(body) ? body.candidate : undefined);
    }, [post]);

    return { listMigrationCandidates, checkMigrationPatientAccess, decideMigratedCandidate };
};
