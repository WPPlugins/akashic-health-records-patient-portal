export const AnswerHistoryNotice = ({ status, onRetry }: {
    status: 'loading' | 'ready' | 'pending' | 'failed';
    onRetry: () => void;
}) => status === 'pending' || status === 'failed' ? (
    <div className="mb-2 text-sm" role="status" data-testid={status === 'pending' ? 'answers-history-pending' : 'answers-history-failed'}>
        <p>{status === 'pending'
            ? 'Earlier versions are not ready yet. Your saved answers are shown below.'
            : 'We could not load earlier versions of these answers, so changes are not shown.'}</p>
        <button type="button" className="btn btn-blue-ghost" onClick={onRetry}>Try again</button>
    </div>
) : null;
