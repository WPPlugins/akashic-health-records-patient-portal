import { environment } from '../../environments/environment';

export type OperationKind = 'populate' | 'repopulate' | 'restore';

export interface SandboxLifecycle {
    sample: { state: 'none' | 'ready' | 'partial'; counts?: { patients: number; appointments: number; encounters: number; thisWeek: number }; populatedAt?: string };
    operation?: { id: string; kind: OperationKind; phase: string; done: number; total: number; startedAt: string; startedBy: string; stale: boolean };
    lastError?: { kind: OperationKind; message: string; at: string };
    setup?: { state: string; exportedAt?: string; reasons?: string[] };
    /** The next scheduled datastore recreation, present only when the server has one recorded. */
    recreation?: { scheduledAt: string };
}

type Get = (url: string) => Promise<unknown>;
type Post = (url: string, body: unknown) => Promise<unknown>;

export const lifecycleUrl = () => `${environment.sandboxFhirFoundationApi}/sandbox-lifecycle`;

export const readLifecycle = async (get: Get): Promise<SandboxLifecycle> => (await get(lifecycleUrl())) as SandboxLifecycle;

export const startSampleData = (post: Post, action: 'populate' | 'repopulate') =>
    post(`${lifecycleUrl()}/sample-data`, { action });

// Restore is asked of the live practice, which exports its setup with the restore intent; the sandbox
// applies it under the same lock as sample data.
export const restoreFromLive = async (post: Post): Promise<string> => {
    const receipt = (await post(`${environment.liveFhirFoundationApi}/sandbox-export`, { restore: true })) as { exportedAt?: string };
    return receipt.exportedAt ?? '';
};

// A restore is still landing while the sandbox has not yet answered for its export.
export const restoreLanding = (lifecycle: SandboxLifecycle, exportedAt: string | undefined): boolean =>
    !!exportedAt && (lifecycle.setup?.exportedAt ?? '') < exportedAt;

// Finished means the sandbox applied this export and its sample clearing is done, so the setup can be re-read.
export const restoreFinished = (lifecycle: SandboxLifecycle, exportedAt: string | undefined): boolean =>
    !!exportedAt && !restoreLanding(lifecycle, exportedAt) && lifecycle.setup?.state === 'applied' && !lifecycle.operation;

export const restoreRefusedBusy = (lifecycle: SandboxLifecycle, exportedAt: string | undefined): boolean =>
    !!exportedAt && lifecycle.setup?.exportedAt === exportedAt && lifecycle.setup.state === 'rejected' && (lifecycle.setup.reasons ?? []).includes('BUSY');

const statusOf = (error: unknown): number | undefined =>
    typeof error === 'object' && error !== null && 'status' in error ? (error as { status?: number }).status : undefined;
const codeOf = (error: unknown): string | undefined => {
    const body = typeof error === 'object' && error !== null && 'body' in error ? (error as { body?: unknown }).body : undefined;
    return typeof body === 'object' && body !== null && 'code' in body ? String((body as { code?: unknown }).code) : undefined;
};

export const BUSY_COPY = 'Another sample data or restore operation is running for this sandbox. Try again when it finishes.';
export const NO_SETUP_COPY = 'Sample data needs a practitioner with a schedule at a location that has a time zone. Add one in this sandbox first.';
export const DENIED_COPY = 'Only an administrator can change the sample data or restore the setup.';
export const FAILED_COPY = 'Sample data could not be finished. Populate sample data to try again.';
export const RESTORE_APPLY_FAILED_COPY = 'The restore from live did not finish, so part of the setup may already be replaced. Restore setup from live again to finish it.';
export const RESTORE_CLEAR_FAILED_COPY = 'The setup was restored from live, but the old sample data was not all cleared. Restore setup from live again to finish it.';
export const REQUEST_FAILED_COPY = 'That could not be started. Nothing has changed; try again.';

export const refusalCopy = (error: unknown): string => {
    const code = codeOf(error);
    if (code === 'SANDBOX_BUSY') return BUSY_COPY;
    if (code === 'SANDBOX_NO_SETUP') return NO_SETUP_COPY;
    if (statusOf(error) === 403) return DENIED_COPY;
    return REQUEST_FAILED_COPY;
};

export const lastErrorCopy = (lastError: SandboxLifecycle['lastError']): string | null => {
    if (!lastError) return null;
    if (lastError.kind === 'restore') return lastError.message === 'CLEAR_FAILED' ? RESTORE_CLEAR_FAILED_COPY : RESTORE_APPLY_FAILED_COPY;
    return lastError.message === 'NO_SETUP' ? NO_SETUP_COPY : FAILED_COPY;
};

export const operationLabel = (operation: NonNullable<SandboxLifecycle['operation']>): string => {
    if (operation.kind === 'restore') return operation.phase === 'clear' ? 'Clearing sample data after the restore' : 'Restoring setup from live';
    if (operation.phase === 'clear') return 'Clearing the previous sample data';
    if (operation.phase === 'generate') return `Adding sample patients: ${operation.done} of ${operation.total}`;
    return operation.kind === 'repopulate' ? 'Repopulating sample data' : 'Populating sample data';
};
