import { useCallback, useEffect, useRef, useState } from "react";
import { useRefreshSessionOrganization } from "./useRefreshSessionOrganization";
import { startSaveOperation, type SaveOperation } from "../utils/saveOperation";

/**
 * The practice can switch between direct booking, staff review and request only at any time, so a portal loaded
 * earlier holds an old answer. While `enabled`, the session practice is read again as the form opens and whenever the
 * patient comes back to the tab. The returned check reads it again on demand and answers whether a current copy came
 * in, so the review step can wait for it and keep Confirm off when the practice could not be read. Reads that overlap are one read. A read started afresh
 * retires the one before it, so that answer changes nothing. The server still decides the outcome when the booking is sent.
 */
export const useFreshBookingRules = (enabled: boolean): ((fresh?: boolean) => Promise<boolean>) => {
    const refreshSessionOrganization = useRefreshSessionOrganization();
    // Held in refs: the re-read replaces the session practice, and that must not restart the listeners.
    const refreshRef = useRef(refreshSessionOrganization);
    refreshRef.current = refreshSessionOrganization;
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;
    const reading = useRef<{ read: Promise<boolean>; operation: SaveOperation } | null>(null);
    // `fresh` starts a new read even while one is pending, for a caller that must not take an answer begun before it asked.
    const recheck = useCallback((fresh = false): Promise<boolean> => {
        if (!enabledRef.current) return Promise.resolve(true);
        if (reading.current && !fresh) return reading.current.read;
        // The earlier read is retired, so its answer installs nothing while this one waits.
        reading.current?.operation.retire();
        const operation = startSaveOperation(() => true);
        const read = refreshRef.current(operation.transport, true)
            .then((practice) => practice !== undefined, () => false)
            .finally(() => { if (reading.current?.read === read) reading.current = null; });
        reading.current = { read, operation };
        return read;
    }, []);
    useEffect(() => {
        if (!enabled) return;
        const onFocus = () => { void recheck(); };
        const onVisible = () => { if (document.visibilityState === "visible") void recheck(); };
        void recheck();
        window.addEventListener("focus", onFocus);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            window.removeEventListener("focus", onFocus);
            document.removeEventListener("visibilitychange", onVisible);
            // A closed form's read installs nothing: the next form must not take the practice copy it asked for.
            reading.current?.operation.retire();
            reading.current = null;
        };
    }, [enabled, recheck]);
    return recheck;
};

export type ReviewRules = "checking" | "current" | "unavailable";

/**
 * The review step's own answer: checked again each time the review opens and each time the patient returns to the tab
 * while it is open, `current` only when that read got through, and `unavailable` when it did not, so Confirm stays off
 * until `checkAgain` succeeds. An answer for a review since left is ignored.
 */
export const useReviewRules = (reviewing: boolean, recheck: (fresh?: boolean) => Promise<boolean>) => {
    const [state, setState] = useState<ReviewRules>("checking");
    const latest = useRef(0);
    const run = useCallback((fresh: boolean) => {
        const mine = ++latest.current;
        setState("checking");
        void recheck(fresh).then((current) => {
            if (latest.current === mine) setState(current ? "current" : "unavailable");
        });
    }, [recheck]);
    const checkAgain = useCallback(() => run(false), [run]);
    // Set once a review has closed, so the next opening cannot take a read still pending from that one.
    const reviewLeft = useRef(false);
    useEffect(() => {
        if (!reviewing) { latest.current++; setState("checking"); return; }
        // A reopened review reads for itself: a read still pending from the review the patient left cannot decide it.
        run(reviewLeft.current);
        // The form's own tab-return read is the same read (overlapping reads are one), and its answer decides Confirm.
        const onFocus = () => checkAgain();
        const onVisible = () => { if (document.visibilityState === "visible") checkAgain(); };
        window.addEventListener("focus", onFocus);
        document.addEventListener("visibilitychange", onVisible);
        return () => {
            reviewLeft.current = true;
            window.removeEventListener("focus", onFocus);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, [reviewing, run, checkAgain]);
    return { state, checkAgain };
};
