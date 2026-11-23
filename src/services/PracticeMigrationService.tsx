import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import type { ImportTransport } from './PatientImportService.tsx';

// - bringing a practice's patients over from its EHR, beside the file import.
//
// The page reads which EHR sources a practice has and the status of one migration. Its writes start and stop one.
// Each answer is trusted only in the shape the server contract states: a source is ready only when it owes no step,
// and an answer that cannot be read is a failure, never a source that looks ready or a migration that looks finished.

const API_URL = environment.apiUrl;

export const MIGRATION_VENDORS = ['epic', 'athena'] as const;
export type MigrationVendor = typeof MIGRATION_VENDORS[number];

/** What an operator must finish before a source can export a population, in the order they are done. */
export const OPERATOR_STEPS = ['vendor-registration', 'customer-activation', 'group-built', 'signing-key', 'fee-disclosed'] as const;
export type OperatorStep = typeof OPERATOR_STEPS[number];

export const MIGRATION_STATES = ['registered', 'kickoff-unknown', 'exporting', 'downloading', 'roster-review', 'retrieving',
    'settled', 'cancelling', 'cancelled', 'expired', 'failed'] as const;
export type MigrationState = typeof MIGRATION_STATES[number];

/** A source, the steps it still owes, and the migration running from it, if one is. */
export interface EhrSourceStatus {
    sourceId: string; vendor: MigrationVendor; activated: boolean; missing: OperatorStep[];
    activeMigration?: { opId: string; state: MigrationState };
    /** The source's recent imports, newest first, finished ones included. */
    recentMigrations: RecentMigration[];
    /** The record types this source imports, as the server names them; a start asks for exactly these. */
    types: string[];
}
export interface RecentMigration { opId: string; state: MigrationState; startedAt: string }



const COUNT_NAMES = ['patients', 'fetched', 'retained', 'reviewed', 'filed', 'unsupported', 'foreign', 'failed', 'pending', 'heldForAccess'] as const;
export type MigrationCounts = Record<typeof COUNT_NAMES[number], number> & { excluded?: number };

/** One migration as the plugin shows it: where it stands and what it has done. */
export interface MigrationStatus {
    opId: string; sourceId: string; state: MigrationState; version: number; deadline: string; counts: MigrationCounts;
    lastError?: { code: string; at: string };
    /** The patient import batch the roster is reviewed in, once the export has been counted. */
    roster?: { batchId: string; reviewed?: boolean };
}

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value !== '';
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const oneOf = <T extends string>(values: readonly T[], value: unknown): value is T => typeof value === 'string' && (values as readonly string[]).includes(value);
const unreadable = (what: string): never => { throw new Error(`The ${what} answer could not be read.`); };

/** The practice's EHR sources, each with the steps it still owes. A source owing any step is not activated. */
export function readMigrationSources(body: unknown): EhrSourceStatus[] {
    if (!record(body) || !Array.isArray(body.sources)) return unreadable('EHR source');
    const seen = new Set<string>();
    return body.sources.map((source: unknown) => {
        if (!record(source) || !text(source.sourceId) || seen.has(source.sourceId) || !oneOf(MIGRATION_VENDORS, source.vendor)
            || typeof source.activated !== 'boolean' || !Array.isArray(source.missing)
            || !source.missing.every((step) => oneOf(OPERATOR_STEPS, step))) return unreadable('EHR source');
        const running = source.activeMigration;
        if (running !== undefined && running !== null && !(record(running) && text(running.opId) && oneOf(MIGRATION_STATES, running.state))) {
            return unreadable('EHR source');
        }
        const types = source.types ?? [];
        if (!Array.isArray(types) || !types.every(text) || new Set(types).size !== types.length) return unreadable('EHR source');
        const recent = source.recentMigrations ?? [];
        if (!Array.isArray(recent) || !recent.every((run: unknown) => record(run) && text(run.opId) && oneOf(MIGRATION_STATES, run.state)
            && text(run.startedAt))) return unreadable('EHR source');
        seen.add(source.sourceId);
        const missing = [...source.missing] as OperatorStep[];
        return { sourceId: source.sourceId, vendor: source.vendor, activated: source.activated && missing.length === 0, missing,
            recentMigrations: (recent as RecentMigration[]).map(({ opId, state, startedAt }) => ({ opId, state, startedAt })),
            types: [...types] as string[],
            ...(record(running) ? { activeMigration: { opId: running.opId as string, state: running.state as MigrationState } } : {}) };
    });
}

/** One migration's status, only as the migration that was asked for. */
export function readMigrationStatus(body: unknown, opId: string): MigrationStatus {
    if (!record(body) || body.opId !== opId || !text(body.sourceId) || !oneOf(MIGRATION_STATES, body.state) || !whole(body.version)
        || !text(body.deadline) || !record(body.counts)) return unreadable('migration status');
    const read = body.counts;
    if (!COUNT_NAMES.every((name) => whole(read[name])) || (read.excluded !== undefined && !whole(read.excluded))) return unreadable('migration status');
    const counts = Object.fromEntries(COUNT_NAMES.map((name) => [name, read[name]])) as MigrationCounts;
    if (read.excluded !== undefined) counts.excluded = read.excluded as number;
    let lastError: MigrationStatus['lastError'];
    if (body.lastError !== undefined) {
        if (!record(body.lastError) || !text(body.lastError.code) || !text(body.lastError.at)) return unreadable('migration status');
        lastError = { code: body.lastError.code, at: body.lastError.at };
    }
    let roster: MigrationStatus['roster'];
    if (body.roster !== undefined) {
        if (!record(body.roster) || !text(body.roster.batchId)
            || (body.roster.reviewed !== undefined && typeof body.roster.reviewed !== 'boolean')) return unreadable('migration status');
        roster = { batchId: body.roster.batchId, reviewed: body.roster.reviewed };
    }
    return { opId, sourceId: body.sourceId, state: body.state, version: body.version, deadline: body.deadline, counts,
        ...(lastError ? { lastError } : {}), ...(roster ? { roster } : {}) };
}

export const PATIENT_STATES = ['pending', 'retained', 'reviewing', 'filed', 'held-access', 'failed', 'foreign', 'excluded'] as const;
export type MigrationPatientState = typeof PATIENT_STATES[number];
/** The record kinds a migration counts per patient: the mapped import kinds, and everything else as `other`. */
export const PATIENT_COUNT_KINDS = ['AllergyIntolerance', 'Condition', 'MedicationStatement', 'MedicationRequest', 'Immunization',
    'Observation', 'Procedure', 'other'] as const;
export type PatientCountKind = typeof PATIENT_COUNT_KINDS[number];

/** One source patient of a migration and where it stands; its key names it to the candidates route. */
export interface MigrationPatient {
    key: string; sourcePatient: string; patientId?: string; state: MigrationPatientState;
    counts: Partial<Record<PatientCountKind, number>>; failure?: string;
}
export interface MigrationPatientPage { items: MigrationPatient[]; after?: string }

/** One page of a migration's patients. A cursor is the hash of the last row the server read, and nothing else. */
export function readMigrationPatients(body: unknown): MigrationPatientPage {
    if (!record(body) || !Array.isArray(body.items)) return unreadable('migration patients');
    if (body.after !== undefined && !(typeof body.after === 'string' && /^[0-9a-f]{64}$/.test(body.after))) return unreadable('migration patients');
    const items = body.items.map((item: unknown) => {
        if (!record(item) || !(typeof item.key === 'string' && /^[0-9a-f]{64}$/.test(item.key)) || !text(item.sourcePatient) || !oneOf(PATIENT_STATES, item.state) || !record(item.counts)
            || (item.patientId !== undefined && !text(item.patientId)) || (item.failure !== undefined && !text(item.failure))) return unreadable('migration patients');
        const counts = item.counts;
        if (!Object.entries(counts).every(([kind, count]) => oneOf(PATIENT_COUNT_KINDS, kind) && whole(count))) return unreadable('migration patients');
        return {
            key: item.key, sourcePatient: item.sourcePatient, state: item.state, counts: { ...counts } as MigrationPatient['counts'],
            ...(item.patientId ? { patientId: item.patientId as string } : {}), ...(item.failure ? { failure: item.failure as string } : {}),
        };
    });
    return { items, ...(body.after ? { after: body.after as string } : {}) };
}

/** Why the server refused a stop, when it said; anything else is a failed stop. */
export type CancelRefusal = 'final' | 'changed' | 'failed';
export function cancelRefusalOf(error: unknown): CancelRefusal {
    const { status, body } = (error ?? {}) as { status?: unknown; body?: unknown };
    const code = status === 409 && record(body) ? body.error : undefined;
    return code === 'MIGRATION_FINAL' ? 'final' : code === 'MIGRATION_CHANGED' ? 'changed' : 'failed';
}

/** Why the server refused a start, when it said; anything else is a failed start. */
export type StartRefusal = { kind: 'active'; opId: string } | { kind: 'not-ready'; missing: OperatorStep[] }
    | { kind: 'types-changed'; types: string[] } | { kind: 'failed' };
export function startRefusalOf(error: unknown): StartRefusal {
    const { status, body } = (error ?? {}) as { status?: unknown; body?: unknown };
    // The source's record types changed since they were read: the answer names the ones it offers now.
    if (status === 400 && record(body) && body.error === 'TYPE_NOT_OFFERED' && Array.isArray(body.types) && body.types.every(text)) {
        return { kind: 'types-changed', types: [...body.types] as string[] };
    }
    if (status !== 409 || !record(body)) return { kind: 'failed' };
    if (body.error === 'MIGRATION_ACTIVE' && text(body.opId)) return { kind: 'active', opId: body.opId };
    if (body.error === 'SOURCE_NOT_ACTIVATED' && Array.isArray(body.missing) && body.missing.every((step) => oneOf(OPERATOR_STEPS, step))) {
        return { kind: 'not-ready', missing: [...body.missing] as OperatorStep[] };
    }
    return { kind: 'failed' };
}

export const KEPT_REASONS = ['oversize', 'unreadable', 'foreign', 'excluded'] as const;
export type KeptReason = typeof KEPT_REASONS[number];
export interface KeptPage { counts: Partial<Record<KeptReason, number>>; next?: string }

/** One page of a migration's kept lines, counted by why each was kept. */
export function readKeptLines(body: unknown, opId: string): KeptPage {
    if (!record(body) || body.opId !== opId || !Array.isArray(body.kept) || (body.next !== undefined && !text(body.next))) return unreadable('kept lines');
    const counts: Partial<Record<KeptReason, number>> = {};
    for (const line of body.kept) {
        if (!record(line) || !oneOf(KEPT_REASONS, line.reason)) return unreadable('kept lines');
        counts[line.reason] = (counts[line.reason] ?? 0) + 1;
    }
    return { counts, ...(body.next ? { next: body.next as string } : {}) };
}

export const usePracticeMigrationService = () => {
    const { get, post } = useHttpService();

    /** Reads only. The answer is used only while the opening that asked still holds. */
    const listSources = useCallback(async (transport?: ImportTransport): Promise<EhrSourceStatus[]> => {
        const body = await get<unknown>(`${API_URL}/practice-migration/sources`, transport ?? {});
        transport?.admit();
        return readMigrationSources(body);
    }, [get]);

    /** Reads only. */
    const getMigrationStatus = useCallback(async (opId: string, transport?: ImportTransport): Promise<MigrationStatus> => {
        const body = await get<unknown>(`${API_URL}/practice-migration/${encodeURIComponent(opId)}`, transport ?? {});
        transport?.admit();
        return readMigrationStatus(body, opId);
    }, [get]);

    /** Stops one migration. The answer counts only as that migration; anything else is a failed stop. */
    const cancelMigration = useCallback(async (opId: string, transport?: ImportTransport): Promise<MigrationStatus> => {
        const body = await post<unknown>(`${API_URL}/practice-migration/${encodeURIComponent(opId)}/cancel`, {}, transport ?? {});
        transport?.admit();
        return readMigrationStatus(body, opId);
    }, [post]);

    /** Reads only: one page of a migration's patients, continuing from the cursor of the page before. */
    const listMigrationPatients = useCallback(async (opId: string, after?: string, transport?: ImportTransport): Promise<MigrationPatientPage> => {
        const query = after ? `?after=${encodeURIComponent(after)}` : '';
        const body = await get<unknown>(`${API_URL}/practice-migration/${encodeURIComponent(opId)}/patients${query}`, transport ?? {});
        transport?.admit();
        return readMigrationPatients(body);
    }, [get]);

    /** Starts a migration from one activated source with the record types the server says it imports. A refusal is read by startRefusalOf. */
    const startMigration = useCallback(async (source: EhrSourceStatus, transport?: ImportTransport): Promise<MigrationStatus> => {
        const body = await post<unknown>(`${API_URL}/practice-migration`, { sourceId: source.sourceId, types: source.types }, transport ?? {});
        transport?.admit();
        const opId = record(body) && text(body.opId) ? body.opId : unreadable('migration start');
        return readMigrationStatus(body, opId);
    }, [post]);

    /** Reads only: one page of the lines a migration kept as sent rather than filed. */
    const listKeptLines = useCallback(async (opId: string, after?: string, transport?: ImportTransport): Promise<KeptPage> => {
        const query = after ? `?after=${encodeURIComponent(after)}` : '';
        const body = await get<unknown>(`${API_URL}/practice-migration/${encodeURIComponent(opId)}/kept${query}`, transport ?? {});
        transport?.admit();
        return readKeptLines(body, opId);
    }, [get]);

    return { listSources, getMigrationStatus, startMigration, cancelMigration, listMigrationPatients, listKeptLines };
};
