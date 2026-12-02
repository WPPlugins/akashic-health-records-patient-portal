import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export const TodayQueueStartupContext = createContext({
    defer: false,
    release: () => {},
});

export const useTodayQueueStartup = () => useContext(TodayQueueStartupContext);

export function useTodayQueuePriority(priority: boolean, owner: string | undefined) {
    const [releasedFor, setReleasedFor] = useState<string>();
    const release = useCallback(() => {
        if (owner) setReleasedFor(owner);
    }, [owner]);

    useEffect(() => {
        if (!priority) release();
    }, [priority, release]);

    const defer = Boolean(priority && owner && releasedFor !== owner);
    return useMemo(() => ({ defer, release }), [defer, release]);
}

export function useReleaseTodayReadsAfterPaint(ready: boolean) {
    const { defer, release } = useTodayQueueStartup();
    useEffect(() => {
        if (!ready || !defer) return;
        let afterPaint = 0;
        const beforePaint = window.requestAnimationFrame(() => {
            afterPaint = window.requestAnimationFrame(release);
        });
        return () => {
            window.cancelAnimationFrame(beforePaint);
            window.cancelAnimationFrame(afterPaint);
        };
    }, [ready, defer, release]);
}
