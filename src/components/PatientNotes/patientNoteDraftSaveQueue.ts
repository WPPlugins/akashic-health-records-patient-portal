/**
 * The ordering rule behind the private note's autosave, with no React in it.
 *
 * WHY IT LIVES OUTSIDE THE HOOK. The defect this exists to prevent is a SEQUENCING one - two saves
 * overlapping and both sending the version the first is about to replace - and a sequencing defect
 * cannot be tested through a hook whose debounce, effect re-runs and promise settling all have to be
 * simulated at once. Three attempts measured the harness instead of the code. Here the sequence is the
 * only thing there is: call, do not resolve, call again, resolve, look at what went out.
 *
 * WHAT IT OWNS. The version the server last returned, whether saving has stopped for good, whether a
 * request is on the wire, and the one edit owed once it lands. The hook owns when to ask.
 */

export type DraftSaveOutcome =
    | { status: 'saved'; version: number }
    | { status: 'conflict' }
    | { status: 'failed' };

export type DraftSaveState = 'saving' | 'saved' | 'conflict' | 'failed';

export interface DraftSaveQueueOptions<TDraft> {
    /** Writes the draft against the version this client believes the server holds. */
    save: (draft: TDraft, version: number) => Promise<DraftSaveOutcome>;
    /** Told what to show. Called for every transition, including a re-save's own `saving`. */
    onState: (state: DraftSaveState) => void;
}

export interface DraftSaveQueue<TDraft> {
    /**
     * Save this draft when it is possible to do so.
     *
     * A SECOND CALL WHILE ONE IS IN FLIGHT DOES NOT SEND. It replaces whatever was owed, so the newest
     * text is what goes out when the wire clears - the last thing typed is exactly the thing most worth
     * keeping, and dropping it instead would be the same defect wearing a different hat.
     */
    save: (draft: TDraft) => void;
    /** Start again from a known version - a different patient, or a draft that has just been deleted. */
    reset: (version?: number) => void;
    /** What the server is believed to hold. */
    readonly version: number;
    /** True once a real conflict has been seen, after which nothing more is written. */
    readonly stopped: boolean;
}

export const createDraftSaveQueue = <TDraft>(
    options: DraftSaveQueueOptions<TDraft>,
): DraftSaveQueue<TDraft> => {
    let version = 0;
    let stopped = false;
    let inFlight = false;
    let owed: { draft: TDraft } | undefined;

    const run = (draft: TDraft): void => {
        // ANOTHER WINDOW IS AUTHORITATIVE ONCE A CONFLICT IS SEEN. Continuing to write would race it,
        // the loser's work would vanish, and neither screen would say so.
        if (stopped) return;

        if (inFlight) {
            owed = { draft };
            return;
        }

        inFlight = true;
        options.onState('saving');

        void options.save(draft, version)
            .then((outcome) => {
                if (outcome.status === 'saved') {
                    version = outcome.version;
                    options.onState('saved');
                    return;
                }

                if (outcome.status === 'conflict') {
                    stopped = true;
                    options.onState('conflict');
                    return;
                }

                options.onState('failed');
            })
            .catch(() => {
                // A rejected promise is a failed save, not a crash. Left unhandled it would release no
                // lock and the autosave would stop for the rest of the visit with nothing saying so.
                options.onState('failed');
            })
            .finally(() => {
                inFlight = false;

                // RELEASED IN `finally`, NOT ON SUCCESS. A failed save has to free the wire too, or one
                // unreachable moment ends the autosave for the whole visit.
                const next = owed;
                owed = undefined;
                // ...and the owed edit now goes out against the version the last reply returned, which
                // is the whole point: sending the old one is what the server correctly refused.
                if (next && !stopped) run(next.draft);
            });
    };

    return {
        save: run,
        reset: (nextVersion = 0) => {
            version = nextVersion;
            stopped = false;
            // An owed edit is dropped rather than carried. Carrying one across a patient switch would
            // write the previous patient's pending text against this patient's version - a note about
            // one person landing on another's record, which is the worst shape a private note can take.
            owed = undefined;
        },
        get version() { return version; },
        get stopped() { return stopped; },
    };
};
