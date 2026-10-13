import { useCallback, useRef } from 'react';
import { environment } from '../environments/environment.ts';
import { HttpError, useHttpService } from './HttpService.tsx';
import type { ReferralRequestScope } from '../utils/referralRequestScope';

// Records requests live on the org authorization API. The shapes mirror the server contract
// (infra utils/records/contract.ts); the server decides every transition and permission.
const API_URL = environment.orgAuthorizationApi;

// A read made for an opening: admitted before it is sent, cancelled when it retires, and sent under its practice.
const scopedRead = (scope?: ReferralRequestScope) =>
    (scope ? { admit: scope.admit, signal: scope.signal, organizationId: scope.organizationId } : {});

export type RecordsDirection = 'incoming' | 'outgoing';
export type RecordsRequestState =
    | 'received' | 'in-progress' | 'awaiting-approval' | 'approved' | 'delivering' | 'delivery-unconfirmed' | 'delivered'
    | 'draft' | 'awaiting-records' | 'records-received' | 'filed'
    | 'cancelled';
export type RecordsScope = 'practice' | 'all';

export interface RecordsBasis {
    kind: 'treatment' | 'patient-directed' | 'authorization' | 'other';
    note?: string;
    instrument?: { reference: string; versionId: string };
}

export interface RecordsParty {
    name: string;
    organization?: string;
    fax?: string;
    email?: string;
    address?: string;
}

export interface RecordsRecipient extends RecordsParty {
    verifiedBy: string;
    verifiedAt: string;
    method: 'fax' | 'download' | 'print';
}

export interface RecordsRequest {
    organizationId: string;
    requestId: string;
    direction: RecordsDirection;
    state: RecordsRequestState;
    version: number;
    createdAt: string;
    createdBy: string;
    updatedAt: string;
    updatedBy: string;
    patient?: { id: string; matchedBy: string; matchedAt: string };
    counterpart: RecordsParty;
    recipient?: RecordsRecipient;
    scope: RecordsScope;
    basis?: RecordsBasis;
    dueAt?: string;
    claim?: { by: string; until: string };
    manifest?: { manifestId: string; digest: string };
    approval?: { manifestDigest: string; approvedBy: string; approvedAt: string; policyVersion: string };
    intakeIds?: string[];
    lastOperationId: string;
}

export interface RecordsWriteResult {
    request: RecordsRequest;
    operation: { operationId: string; outcome: 'applied' | 'replayed' };
}

export interface RecordsHistoryEntry {
    version: number;
    action: string;
    state: RecordsRequestState;
    by: string;
    at: string;
}

export type RecordsRequestAction = 'claim' | 'release-claim' | 'start' | 'update-details' | 'send-request' | 'cancel';

export interface RecordsDetailsChange {
    counterpart?: RecordsParty;
    recipient?: Omit<RecordsRecipient, 'verifiedBy' | 'verifiedAt'>;
    scope?: RecordsScope;
    basis?: RecordsBasis;
    dueAt?: string;
}

export interface NewRecordsRequest {
    direction: RecordsDirection;
    counterpart: RecordsParty;
    scope?: RecordsScope;
    basis?: RecordsBasis;
    dueAt?: string;
}

/** A received original on an outgoing request (infra utils/records/intake.ts). */
export interface RecordsIntake {
    intakeId: string;
    requestId: string;
    channel: string;
    state: 'awaiting-upload' | 'received' | 'filed';
    createdAt: string;
    createdBy: string;
    receiptId?: string;
    source?: { versionId: string; sha256: string };
}

export type ImportKind = 'AllergyIntolerance' | 'Condition' | 'MedicationStatement' | 'Immunization' | 'Observation' | 'Procedure';
export type ImportAssertion = 'present' | 'absent' | 'uncertain';
export type UncertainMark = 'text' | 'date' | 'dosage' | 'value' | 'reaction' | 'recognition' | 'assertion';

export interface ImportCandidateFields {
    text: string;
    assertion: ImportAssertion;
    date?: string;
    dosage?: string;
    value?: string;
    reaction?: string;
}

/** One item read from an original, waiting for a person (infra utils/records/importContract.ts). */
export interface ImportCandidate {
    candidateId: string;
    kind: ImportKind;
    fields: ImportCandidateFields;
    uncertain: UncertainMark[];
    structured: boolean;
    source: { lines?: { page: number; line: number; text: string; confidence: number }[]; item?: string };
    decision: 'pending' | 'accepted' | 'declined';
    decidedBy?: string;
    decidedAt?: string;
    commit?: { resourceType: ImportKind; id: string; state: 'committing' | 'committed' | 'evidence-owed' | 'rejected'; reason?: string };
    version: number;
    /** What this proposal says, as offered; a decision names it so a changed proposal is never decided unseen. */
    digest: string;
    possibleDuplicates?: string[];
}

export interface RecordsImport {
    importId: string;
    intakeId: string;
    adapter: 'fhir-bundle' | 'ocr';
    state: 'recognizing' | 'ready' | 'failed';
    attempt: number;
    version: number;
    updatedAt: string;
    failure?: string;
    sourcePatient?: { name?: string; birthDate?: string };
    counts?: { candidates: number; skipped: Record<string, number>; droppedUngrounded: number; truncated: boolean };
}

export interface CandidateDecision {
    operationId: string;
    expectedVersion: number;
    digest: string;
    decision: 'accept' | 'decline';
    edits?: Partial<Omit<ImportCandidateFields, 'assertion'>> & { assertion?: ImportAssertion };
    confirmed?: UncertainMark[];
}

/** A write refused because someone wrote first, or the step does not apply; carries where it stands now. */
export const recordsConflict = (error: unknown): { code: string; message: string; current?: RecordsRequest } | null => {
    if (!(error instanceof HttpError) || error.status !== 409) return null;
    const body = error.body as { code?: string; message?: string; current?: RecordsRequest } | undefined;
    return body?.code ? { code: body.code, message: body.message ?? '', current: body.current } : null;
};

export const newOperationId = (): string => crypto.randomUUID();

/** The opening a call belongs to: admitted before it is sent and before its answer is used, cancelled when it retires, pinned to its practice. */
export interface RecordsCallScope {
    admit?: () => void;
    signal?: AbortSignal;
    organizationId?: string;
}

/** scopeOf: the opening every import call made now belongs to, read when the call is made. */
export const useRecordsService = (scopeOf?: () => RecordsCallScope | undefined) => {
    const { get, post } = useHttpService();
    const scopeRef = useRef(scopeOf);
    scopeRef.current = scopeOf;
    const scoped = (scope?: RecordsCallScope): RecordsCallScope => ({ ...scopeRef.current?.(), ...scope });

    const listRequests = useCallback(
        async (direction: RecordsDirection, states: RecordsRequestState[], scope?: ReferralRequestScope) =>
            get<{ requests: RecordsRequest[]; truncated: boolean; consistency: 'eventual' }>(
                `${API_URL}/records/requests?direction=${direction}&state=${states.join(',')}`, scopedRead(scope),
            ),
        [get],
    );

    const getRequest = useCallback(
        async (requestId: string, scope?: ReferralRequestScope) =>
            (await get<{ request: RecordsRequest }>(`${API_URL}/records/requests/${encodeURIComponent(requestId)}`, scopedRead(scope))).request,
        [get],
    );

    const getHistory = useCallback(
        async (requestId: string, scope?: ReferralRequestScope) =>
            get<{ history: RecordsHistoryEntry[]; truncated: boolean }>(`${API_URL}/records/requests/${encodeURIComponent(requestId)}/history`, scopedRead(scope)),
        [get],
    );

    /** The caller keeps operationId and sends the same one again on a retry, so only one request is made. */
    const createRequest = useCallback(
        async (operationId: string, input: NewRecordsRequest, scope?: ReferralRequestScope) =>
            post<RecordsWriteResult>(`${API_URL}/records/requests`, { operationId, ...input }, scopedRead(scope)),
        [post],
    );

    const writeRequest = useCallback(
        async (requestId: string, write: { operationId: string; expectedVersion: number; action: RecordsRequestAction } & RecordsDetailsChange, scope?: ReferralRequestScope) =>
            post<RecordsWriteResult>(`${API_URL}/records/requests/${encodeURIComponent(requestId)}/write`, write, scopedRead(scope)),
        [post],
    );

    const listIntakes = useCallback(
        async (requestId: string, scope?: ReferralRequestScope) =>
            (await get<{ intakes: RecordsIntake[] }>(`${API_URL}/records/requests/${encodeURIComponent(requestId)}/intakes`, scopedRead(scope))).intakes,
        [get],
    );

    const originalLink = useCallback(
        async (requestId: string, intakeId: string, scope?: ReferralRequestScope) =>
            get<{ url: string; expiresIn: number }>(
                `${API_URL}/records/requests/${encodeURIComponent(requestId)}/intakes/${encodeURIComponent(intakeId)}/original`,
                scopedRead(scope),
            ),
        [get],
    );

    const listImports = useCallback(
        async (requestId: string, scope?: RecordsCallScope) =>
            (await get<{ imports: RecordsImport[] }>(`${API_URL}/records/requests/${encodeURIComponent(requestId)}/imports`, scoped(scope))).imports,
        [get],
    );

    /** Opens the reading of one original, or returns the one already open; the same operation id is sent on a retry. */
    const startImport = useCallback(
        async (requestId: string, intakeId: string, operationId: string, scope?: RecordsCallScope) =>
            (await post<{ import: RecordsImport }>(
                `${API_URL}/records/requests/${encodeURIComponent(requestId)}/intakes/${encodeURIComponent(intakeId)}/imports`,
                { operationId }, scoped(scope),
            )).import,
        [post],
    );

    const getImport = useCallback(
        async (requestId: string, importId: string, scope?: RecordsCallScope) =>
            get<{ import: RecordsImport; candidates: ImportCandidate[] }>(
                `${API_URL}/records/requests/${encodeURIComponent(requestId)}/imports/${encodeURIComponent(importId)}`,
                scoped(scope),
            ),
        [get],
    );

    const decideCandidate = useCallback(
        async (requestId: string, importId: string, candidateId: string, decision: CandidateDecision, scope?: RecordsCallScope) =>
            post<{ candidate: ImportCandidate; outcome: 'applied' | 'replayed' | 'resumed' }>(
                `${API_URL}/records/requests/${encodeURIComponent(requestId)}/imports/${encodeURIComponent(importId)}/candidates/${encodeURIComponent(candidateId)}`,
                decision, scoped(scope),
            ),
        [post],
    );

    return {
        listRequests, getRequest, getHistory, createRequest, writeRequest,
        listIntakes, originalLink, listImports, startImport, getImport, decideCandidate,
    };
};
