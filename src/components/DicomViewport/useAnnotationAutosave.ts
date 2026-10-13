import { useCallback, useEffect, useRef, useState } from 'react';
import { eventTarget } from '@cornerstonejs/core';
import { Enums, annotation } from '@cornerstonejs/tools';
import { toStored } from './annotationKeying.ts';
import type { StoredAnnotation, StoredAnnotationState } from './annotationKeying.ts';
import type { WadoRsFrame } from './healthImagingToWadoRs.ts';

// A single drag on a measurement tool emits dozens of ANNOTATION_MODIFIED events; writing one save
// per event would be dozens of HealthLake writes for one measurement. 1s of quiet after the last
// edit is the signal that the practitioner has actually stopped adjusting it.
const DEBOUNCE_MS = 1000;

// A FAILED SAVE MUST NEVER LOSE WORK. This hook holds no buffer of its own - the measurement
// state lives in Cornerstone's own annotation manager the whole time, read fresh on every flush.
// A rejected save only moves `status` to 'error' and stops; it never clears anything, and the very
// next edit (or the next pagehide/visibilitychange) reads Cornerstone again and retries with
// whatever is current. Treat any change here that clears state on failure as a regression.
export const useAnnotationAutosave = (options: {
    // Not read by this hook: the caller's `save` closure already targets a specific study (e.g.
    // `(state) => saveAnnotations(studyId, state)`), so there is nothing for this hook to do with
    // the id itself. Kept in the options bag because callers naturally have it alongside the rest.
    studyId: string;
    frames: WadoRsFrame[];
    enabled: boolean;
    save: (state: StoredAnnotationState) => Promise<void>;
    // WHAT THE LOAD-TIME fromStored COULD NOT RESOLVE (SOPInstanceUID absent from the
    // current frames - a series that failed to import). Cornerstone never held these annotations,
    // so getAllAnnotations() can never reproduce them; every flush must merge them back into
    // `toStored`'s output or the first save after such a load silently erases them, even though
    // a load-time drop is meant to stay recoverable.
    unresolved: StoredAnnotation[];
    // RESOLVES FALSE RATHER THAN REJECTING, and that is not a style preference. Four callers fire
    // this hook's own flush as `void flush()` — the debounce timer, pagehide, visibilitychange and
    // the unmount cleanup — none of which has anywhere to put a rejection, so a throwing flush would
    // surface as an unhandled rejection on every ordinary failed save. A caller that needs to know
    // whether the save landed (promotion does: it reads the value out of the SAVED document) gets a
    // boolean it must actually look at.
}): { status: 'idle' | 'saving' | 'error'; flush: () => Promise<boolean> } => {
    const { frames, enabled, save, unresolved } = options;

    const [status, setStatus] = useState<'idle' | 'saving' | 'error'>('idle');

    // "Latest value" refs so the subscriptions set up once per enabled-lifetime (see the effect
    // below) never call back into a `frames`/`save` that were only current on the render that
    // mounted them - a debounced flush firing seconds later must read the CURRENT stack and save
    // through the CURRENT callback, not a stale closure.
    const framesRef = useRef(frames);
    framesRef.current = frames;
    const saveRef = useRef(save);
    saveRef.current = save;
    const unresolvedRef = useRef(unresolved);
    unresolvedRef.current = unresolved;

    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Tracks whether an edit has happened since the last flush attempt. Only unmount reads this -
    // pagehide/visibilitychange/the debounce timer all flush unconditionally, same as before - but
    // unmount is the flush path that actually gets used on an ordinary in-app route change (see the
    // effect's cleanup below), and firing a save on EVERY viewer close, including ones where the
    // practitioner touched nothing, would be a save on every close rather than a save of real work.
    const pendingRef = useRef(false);

    const clearTimer = useCallback(() => {
        if (timerRef.current !== null) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
    }, []);

    // The save that is currently reading Cornerstone and writing, and the one waiting behind it.
    // See `flush` below for why a second save is never allowed to run alongside the first.
    const runningRef = useRef<Promise<boolean> | null>(null);
    const queuedRef = useRef<Promise<boolean> | null>(null);

    // Reads Cornerstone's live annotation state directly - never a copy this hook keeps itself -
    // and saves it. Safe to call from more than one trigger (debounce timer, pagehide,
    // visibilitychange, unmount): a failure here leaves Cornerstone's state completely untouched,
    // so whichever trigger fires next simply tries again against whatever is current then.
    const runSave = useCallback(async (): Promise<boolean> => {
        setStatus('saving');

        // M1: getAllAnnotations()/toStored() MUST BE INSIDE THIS try. Both used to run before it
        // - a throw from either (e.g. a shape Cornerstone or toStored didn't expect) escaped
        // `void flush()` as an unhandled rejection: `status` was already left at 'saving' from
        // above in the old ordering, or 'idle' if this ran before that line moved, either way with
        // nothing catching it - autosave dies silently with no "Not saved" indicator ever shown.
        try {
            const liveAnnotations = annotation.state.getAllAnnotations() as unknown[];
            const { state } = toStored(liveAnnotations, framesRef.current, unresolvedRef.current);

            await saveRef.current(state);
            setStatus('idle');

            return true;
        } catch {
            setStatus('error');

            return false;
        }
    }, []);

    const start = useCallback((): Promise<boolean> => {
        const run = runSave();

        runningRef.current = run;
        // Registered before any queued starter chains onto the same promise, so by the time that
        // starter runs this slot is already clear for it to claim.
        void run.then(() => {
            if (runningRef.current === run) runningRef.current = null;
        });

        return run;
    }, [runSave]);

    // SINGLE-FLIGHT, AND NOT AS AN OPTIMISATION. Two saves in flight at once race to be the last
    // write to land, and the loser's contents are what survive: a debounced save that read a caliper
    // at one length can finish AFTER a later save that read it at another, leaving the stored
    // document holding the earlier figure while the screen shows the later one. Autosave alone could
    // absorb that - the next edit rewrites everything - but promoting a measurement reads its value
    // out of that stored document and charts it, so a stale document becomes a charted number that
    // is not the number that was measured, which is the one guarantee promotion exists to give.
    //
    // A caller therefore waits for the running save and then gets a FRESH read of Cornerstone, never
    // the running save's answer: only a read taken after that write completed can be guaranteed to
    // be at least as new as the moment the caller asked. Two callers arriving while one save is
    // already queued share that queued save, because it has not read anything yet either.
    const flush = useCallback((): Promise<boolean> => {
        clearTimer();
        pendingRef.current = false;

        if (queuedRef.current) return queuedRef.current;

        const running = runningRef.current;

        if (!running) return start();

        const queued = running.then(() => {
            // No longer standing in for a later caller: from here on it is reading live state, so
            // anyone arriving now needs their own read.
            if (queuedRef.current === queued) queuedRef.current = null;

            return start();
        });

        queuedRef.current = queued;

        return queued;
    }, [clearTimer, start]);

    const scheduleFlush = useCallback(() => {
        pendingRef.current = true;
        clearTimer();
        timerRef.current = setTimeout(() => { void flush(); }, DEBOUNCE_MS);
    }, [clearTimer, flush]);

    useEffect(() => {
        // A patient must never trigger a write. The endpoint refuses them anyway, but a viewer
        // that subscribes and fires doomed requests on every render is its own bug - so when
        // disabled, this subscribes to nothing at all, not even the flush-on-hide listeners.
        if (!enabled) return;

        const handleVisibilityChange = (): void => {
            if (document.visibilityState === 'hidden') void flush();
        };

        const handlePageHide = (): void => {
            void flush();
        };

        eventTarget.addEventListener(Enums.Events.ANNOTATION_COMPLETED, scheduleFlush);
        eventTarget.addEventListener(Enums.Events.ANNOTATION_MODIFIED, scheduleFlush);
        eventTarget.addEventListener(Enums.Events.ANNOTATION_REMOVED, scheduleFlush);

        // THE WINDOW BETWEEN FINISHING A MEASUREMENT AND CLOSING THE TAB IS EXACTLY WHEN WORK IS
        // LOST. These bypass the debounce entirely rather than waiting for it - pagehide can fire
        // with no further JS turns guaranteed afterward.
        window.addEventListener('pagehide', handlePageHide);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            clearTimer();

            eventTarget.removeEventListener(Enums.Events.ANNOTATION_COMPLETED, scheduleFlush);
            eventTarget.removeEventListener(Enums.Events.ANNOTATION_MODIFIED, scheduleFlush);
            eventTarget.removeEventListener(Enums.Events.ANNOTATION_REMOVED, scheduleFlush);
            window.removeEventListener('pagehide', handlePageHide);
            document.removeEventListener('visibilitychange', handleVisibilityChange);

            // THE FLUSH PATH THAT ACTUALLY GETS USED. `pagehide` does not fire on an in-app route
            // change - clicking back to the study list, the ordinary way to leave a viewer - so this
            // is the only trigger that covers the common case, not an edge case alongside the other
            // two. Gated on pendingRef: an unmount with no edit since the last flush must not fire a
            // save of unchanged state on every ordinary close.
            if (pendingRef.current) void flush();
        };
    }, [enabled, scheduleFlush, clearTimer, flush]);

    // `flush` is returned as well as used internally because saving is no longer only a background
    // concern. Anything that reads the SAVED annotation document - promoting a measurement into the
    // chart does - has to make the pending debounce land first, and has to be able to tell whether it
    // did. Note that it is deliberately NOT gated on `pendingRef`: that flag is cleared at the START
    // of every flush, including one that then fails, so a caller skipping the write because "nothing
    // is pending" could be skipping it against a document that is stale precisely because the last
    // save did not land.
    return { status, flush };
};
