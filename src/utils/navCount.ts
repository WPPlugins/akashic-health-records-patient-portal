// What a nav count shows. An incomplete count (some reads failed) is a floor, never an exact number,
// and an incomplete zero is unknown rather than nothing. 'refused' means the only gap is reads the
// server denied, which gets its own words.
export const navCount = (
    count: number,
    incomplete: boolean | 'refused',
    kind: 'unread' | 'awaiting-reply' = 'unread',
): { text: string; label: string; visibleLabel?: string } | null => {
    const awaitingReply = kind === 'awaiting-reply';
    const amount = awaitingReply
        ? `${count} ${count === 1 ? 'conversation' : 'conversations'} awaiting your reply`
        : `${count} unread`;
    if (!incomplete) return count > 0 ? {
        text: String(count),
        label: amount,
        ...(awaitingReply ? { visibleLabel: `${count} awaiting reply` } : {}),
    } : null;

    const reason = incomplete === 'refused' ? 'Some team messages are not open to you' : 'Some messages could not be checked';
    if (awaitingReply) {
        const visibleLabel = count > 0 ? `At least ${count} awaiting reply` : 'Reply count unavailable';
        const label = count > 0 ? `At least ${amount}` : visibleLabel;
        return { text: count > 0 ? `${count}+` : '?', label: `${label}. ${reason}.`, visibleLabel };
    }
    return count > 0
        ? { text: `${count}+`, label: `At least ${amount}; ${reason.toLowerCase()}` }
        : { text: '?', label: reason };
};
