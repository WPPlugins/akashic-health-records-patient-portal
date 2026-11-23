/** Offer first publication, saved changes, or recovery from a failed attempt. */
export const publishIsOffered = (isPublic: boolean, published: boolean, hasUnpublishedChanges: boolean, retryNeeded = false): boolean =>
    isPublic && (!published || hasUnpublishedChanges || retryNeeded);

// Publishing used to live only under Form Settings; the header offers it on every tab.
export const PublishHeaderAction = ({ isPublic, published, hasUnpublishedChanges, publishing, saving = false, retryNeeded = false, onPublish, onReviewUpdate }: {
    isPublic: boolean;
    published: boolean;
    hasUnpublishedChanges: boolean;
    publishing: boolean;
    /** A save is under way; a first publish includes one, so Publish waits for it. */
    saving?: boolean;
    retryNeeded?: boolean;
    onPublish: () => void;
    onReviewUpdate: () => void;
}) => {
    if (!publishIsOffered(isPublic, published, hasUnpublishedChanges, retryNeeded)) return null;
    return (
        <button type="button"
                className={`btn btn-green${publishing ? ' btn-busy' : ''}`}
                onClick={published ? onReviewUpdate : onPublish}
                disabled={publishing || saving}>
            {publishing ? 'Publishing...' : published ? 'Update published form' : 'Publish'}
        </button>
    );
};
