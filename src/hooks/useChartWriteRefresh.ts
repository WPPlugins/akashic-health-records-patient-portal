import { useEffect, useRef } from 'react';
import { hasNotedWrite, onWriteChange } from '../utils/writeThroughHold';

/** Keep a shown chart list current as accepted import items reach the chart. */
export const useChartWriteRefresh = (
    resourceType: string,
    enabled: boolean,
    reread: () => Promise<unknown>,
): void => {
    const latest = useRef(reread);
    latest.current = reread;

    useEffect(() => {
        if (!enabled) return;
        let active = true;
        let reading = false;
        let pending = false;
        const read = () => {
            pending = true;
            if (reading) return;
            reading = true;
            void (async () => {
                while (active && pending) {
                    pending = false;
                    try { await latest.current(); } catch { /* The list's own read reports failure. */ }
                }
                reading = false;
            })();
        };
        const stop = onWriteChange((kind) => { if (kind === resourceType) read(); });
        // A write may settle while this chart page is closed, but its cached list may remain.
        if (hasNotedWrite(resourceType)) read();
        return () => { active = false; stop(); };
    }, [resourceType, enabled]);
};
