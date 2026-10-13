import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';

// - bringing a practice's existing patients in.
//
// `environment.apiUrl`, NOT `fhirBaseApi`. Every `/R4/patient-import/*` route is an api-service route;
// the wrong base is a silent 404 rather than an error anyone can read.
//
// THE UPLOAD IS NOT THE IMPORT. Putting the file in S3 creates nothing. Nothing exists until a dry run
// has been reviewed and committed - the reconciliation IS the feature, because patient identity in
// Akashic is global and a naive import quietly creates duplicates of people who already exist.

const API_URL = environment.apiUrl;

export interface ImportUploadPolicy {
    batchId: string;
    url: string;
    fields: Record<string, string>;
    maxBytes: number;
}

export type ImportUploadOutcome = 'uploaded' | 'failed' | 'unconfirmed';

export type ImportFieldName = string;
export type ColumnMapping = Partial<Record<ImportFieldName, string>>;

export interface ColumnSuggestion {
    field: string;
    header: string;
    confidence: 'certain' | 'likely';
    reason: string;
}

export interface AmbiguousField {
    field: string;
    headers: string[];
    reason: string;
}

export interface InferredMapping {
    mapping: ColumnMapping;
    suggestions: ColumnSuggestion[];
    ambiguous: AmbiguousField[];
    unmapped: string[];
    needsReview: boolean;
}

export interface ImportCandidate {
    patientId: string;
    name?: string;
    birthDate?: string;
}

export interface PlannedImportRow {
    rowNumber: number;
    sourceId?: string;
    outcome: 'create' | 'match' | 'already-imported' | 'error';
    reason?: string;
    patientId?: string;
    candidates?: ImportCandidate[];
}

export interface ImportSummary {
    total: number;
    create: number;
    match: number;
    alreadyImported: number;
    error: number;
    withoutSourceId: number;
    reRunnable: boolean;
}

export interface DryRunResult {
    batchId: string;
    columns: string[];
    mapping: ColumnMapping;
    inferred?: InferredMapping;
    validation: { errors: string[]; warnings: string[] };
    rows: PlannedImportRow[];
    summary: ImportSummary;
    limitations: string[];
}

export interface ImportDecision {
    rowNumber: number;
    action: 'create' | 'link';
    patientId?: string;
}

export interface ImportQuestion {
    rowNumber: number;
    field: string;
    value: string;
    ambiguous?: boolean;
}

export interface CommitResult {
    batchId: string;
    created: Array<{ rowNumber: number; patientId: string }>;
    linked: Array<{ rowNumber: number; patientId: string }>;
    failed: Array<{ rowNumber: number; reason: string }>;
    undecided: number[];
    questions: ImportQuestion[];
}

export const usePatientImportService = () => {
    const { post } = useHttpService();

    const requestUploadPolicy = useCallback(
        async (): Promise<ImportUploadPolicy> => post<ImportUploadPolicy>(`${API_URL}/patient-import/upload`, {}),
        [post],
    );

    /**
 * THREE OUTCOMES, NOT TWO, and the third is the one that matters. A `fetch` POST carrying
 * `FormData` is a CORS-SIMPLE request, so a missing bucket CORS rule does not stop the send - S3
 * stores the object and withholds only the RESPONSE. A thrown promise therefore means "we do not
 * know", never "nothing was uploaded", and telling a practice their list failed when it is sitting
 * in the bucket sends them round the loop again.
 *
 * Plain `fetch`, never `fetchWithAuth`: this goes straight to S3 and must not carry our headers.
 */
    const uploadFile = useCallback(
        async (policy: ImportUploadPolicy, file: File): Promise<ImportUploadOutcome> => {
            const form = new FormData();
            // Policy fields BEFORE the file. S3 reads the form top to bottom and ignores anything
            // after `file`, so a field appended later is simply not part of the policy.
            for (const [key, value] of Object.entries(policy.fields)) form.append(key, value);
            form.append('file', file);

            try {
                const response = await fetch(policy.url, { method: 'POST', body: form });
                return response.ok ? 'uploaded' : 'failed';
            } catch {
                return 'unconfirmed';
            }
        },
        [],
    );

    /** Writes nothing. Run it as many times as it takes to get the mapping right. */
    const dryRun = useCallback(
        async (batchId: string, mapping?: ColumnMapping): Promise<DryRunResult> =>
            post<DryRunResult>(`${API_URL}/patient-import/${batchId}/dry-run`, mapping ? { mapping } : {}),
        [post],
    );

    const commit = useCallback(
        async (batchId: string, mapping: ColumnMapping, decisions: ImportDecision[]): Promise<CommitResult> =>
            post<CommitResult>(`${API_URL}/patient-import/${batchId}/commit`, { mapping, decisions }),
        [post],
    );

    return { requestUploadPolicy, uploadFile, dryRun, commit };
};
