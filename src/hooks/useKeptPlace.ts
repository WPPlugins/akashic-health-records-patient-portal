import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigationType } from "react-router-dom";

const readKept = (key: string): string | null => {
    try {
        return window.sessionStorage.getItem(key);
    } catch {
        return null;
    }
};
const keep = (key: string, value: string) => {
    try {
        window.sessionStorage.setItem(key, value);
    } catch {
        // Without the store, Back opens on the first tab at the top.
    }
};

/**
 * The tab a page was on when the patient left it, so Back returns to the same tab.
 * Arriving any other way opens the first tab.
 */
export const useKeptTab = <T extends string>(key: string, tabs: readonly T[]): [T, (tab: T) => void] => {
    const back = useNavigationType() === "POP";
    const first = tabs[0];
    const [tab, setTabState] = useState<T>(() => {
        const kept = back ? readKept(`${key}-tab`) : null;
        return tabs.find((each) => each === kept) ?? first;
    });
    useEffect(() => {
        if (!back) keep(`${key}-tab`, first);
    }, [back, key, first]);
    const setTab = useCallback((next: T) => {
        setTabState(next);
        keep(`${key}-tab`, next);
    }, [key]);
    return [tab, setTab];
};

/**
 * Where a page was scrolled when the patient left it, restored on Back once the page is drawn.
 * Kept at the click that leaves, since the page is already redrawn at the top by the time it unmounts.
 */
export const useKeptScroll = (key: string, ready: boolean) => {
    const back = useNavigationType() === "POP";
    const restored = useRef(false);
    useEffect(() => {
        const keepPlace = () => keep(`${key}-scroll`, String(window.scrollY));
        document.addEventListener("click", keepPlace, true);
        return () => document.removeEventListener("click", keepPlace, true);
    }, [key]);
    useEffect(() => {
        if (!ready || restored.current) return;
        restored.current = true;
        if (!back) return;
        const kept = Number(readKept(`${key}-scroll`));
        if (!Number.isFinite(kept) || kept <= 0) return;
        // The page grows as its rows draw, so the place is tried again until it can be reached.
        const tries = [0, 150, 500, 1200].map((ms) => window.setTimeout(() => {
            if (Math.abs(window.scrollY - kept) > 2) window.scrollTo(0, kept);
        }, ms));
        return () => tries.forEach((each) => window.clearTimeout(each));
    }, [ready, back, key]);
};
