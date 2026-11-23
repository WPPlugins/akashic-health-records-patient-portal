/** Indexing may lag a saved answer; this exact response is a wait, not a failed submission. */
export const isAnswerHistoryPending = (error: unknown): boolean => {
    const failure = error as { status?: unknown; body?: { code?: unknown }; awsErrorType?: unknown } | null | undefined;
    return failure?.status === 503 && !failure.awsErrorType && failure.body?.code === 'ANSWER_HISTORY_PENDING';
};
