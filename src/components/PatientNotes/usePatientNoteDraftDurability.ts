import { useCallback, useEffect, useRef, useState } from 'react';
// From the MODULE rather than the services barrel, matching how `EncounterNotesContext` reaches its own
// draft service. A component test that stubs the barrel would otherwise have to know about a dependency
// it never uses, and the failure it produces names the mock rather than the component.
import { useOptionalPatientNoteDraftService } from '../../services/PatientNoteDraftService';
import type { PatientNoteDraft } from './patientNoteDraftStore';
import { EMPTY_DRAFT } from './patientNoteDraftStore';
import { createDraftSaveQueue, type DraftSaveQueue, type DraftSaveState } from './patientNoteDraftSaveQueue';

// What makes a private note survive a refresh, a crash and a different workstation.
//
// THE IN-MEMORY STORE STAYS AND IS NOT REPLACED. It is synchronous and it solves the remount case
// completely - the floating pane pops out, docks back and minimises mid-visit, and the text has to be
// there on the very next frame. This adds the DURABLE layer behind it; it does not become the source of
// truth for what is on screen.
//
// THREE HONEST OUTCOMES, matching the clinical note one tab across. An autosave makes somebody stop
// thinking about saving, so a failure they are not told about is worse than no autosave at all - they
// have been taught to trust it.

export type PrivateNoteDraftStatus =
    | 'idle'
    | 'loading'
    | 'draft-saving'
    | 'draft-saved'
    | 'draft-failed'
    | 'draft-conflict';

/** How long after the last keystroke the draft is written. */
const AUTOSAVE_DEBOUNCE_MS = 1_500;

/**
 * What the note SAYS, as one comparable string.
 *
 * The caller builds a fresh draft object on every render, and every save's own status change is a render,
 * so keying the autosave on the object re-armed it after each save: about fifteen identical PUTs in thirty
 * seconds on staging with nobody typing. Only a change in this string may send a save.
 */
const draftKey = (draft: PatientNoteDraft): string => JSON.stringify([
    draft.newBody,
    draft.newVisibility.mode,
    draft.newVisibility.categoryLabels,
    draft.editingId ?? null,
    draft.editBody,
    draft.editVisibility.mode,
    draft.editVisibility.categoryLabels,
]);

/** The queue reports what happened; this is what the panel calls it. */
const STATUS_FOR: Record<DraftSaveState, PrivateNoteDraftStatus> = {
    saving: 'draft-saving',
    saved: 'draft-saved',
    conflict: 'draft-conflict',
    failed: 'draft-failed',
};

export interface PatientNoteDraftDurability {
    status: PrivateNoteDraftStatus;
    /** The draft the server held when this patient was opened, if any. */
    restored?: PatientNoteDraft;
    /** Call once a note has been POSTED, so the draft stops existing. */
    discard: () => Promise<void>;
}

/**
 * Keep the server copy of this patient's private-note draft in step with what is being typed.
 *
 * DEGRADES TO EXACTLY THE OLD BEHAVIOUR WITHOUT A PROVIDER. `PatientNotes` mounts on surfaces that are
 * not always wrapped, and the alternative - throwing - would take note writing down entirely to add
 * durability to it.
 */
export const usePatientNoteDraftDurability = (
    patientId: string,
    draft: PatientNoteDraft,
): PatientNoteDraftDurability => {
    const service = useOptionalPatientNoteDraftService();

    const [status, setStatus] = useState<PrivateNoteDraftStatus>('idle');
    const [restored, setRestored] = useState<PatientNoteDraft | undefined>();

    // Read through refs by the queue, which outlives any one render. Reaching for the props directly
    // would freeze the queue on whichever service and patient existed when it was built.
    const serviceRef = useRef(service);
    const patientRef = useRef(patientId);
    serviceRef.current = service;
    patientRef.current = patientId;

    /**
     * THE ORDERING RULE LIVES OUTSIDE REACT, in `patientNoteDraftSaveQueue`.
     *
     * WITHOUT IT THE FEATURE STOPPED AFTER ITS FIRST SAVE, and it was found in the product rather than
     * in a test. Two debounces elapsing while the first request is still in flight both read the version
     * before either reply lands, so both send the SAME one. The server correctly refuses the second as a
     * conflict, the autosave stops, and the practitioner is told the note was changed in another window -
     * in a single window, with no other window in existence.
     *
     * Measured: two PUTs, both version 0, the second 409. Everything typed after that point was never
     * sent, and the one instruction on screen was to copy the text out. The version guard was doing its
     * job; what was racing it was us.
     *
     * A ref, and built once, because the timer reads it - rebuilding it per render would forget the
     * version mid-typing.
     */
    const queueRef = useRef<DraftSaveQueue<PatientNoteDraft>>();
    if (!queueRef.current) {
        queueRef.current = createDraftSaveQueue<PatientNoteDraft>({
            save: (draft, version) => serviceRef.current
                ? serviceRef.current.savePatientNoteDraft({ patientId: patientRef.current, draft, version })
                : Promise.resolve({ status: 'failed' as const }),
            onState: (state) => setStatus(STATUS_FOR[state]),
        });
    }
    const queue = queueRef.current;

    // The content last handed to the queue, or restored from the server. Equal content is not sent again.
    const sentKeyRef = useRef<string | undefined>();
    const draftRef = useRef(draft);
    draftRef.current = draft;
    const key = draftKey(draft);

    useEffect(() => {
        if (!service || !patientId) return;

        let live = true;
        // Switching patients clears an owed re-save with it - see the queue's own `reset`.
        queue.reset();
        sentKeyRef.current = undefined;
        setRestored(undefined);
        setStatus('loading');

        void service.getPatientNoteDraft(patientId)
            .then((found) => {
                if (!live) return;

                if (found) {
                    queue.reset(found.version);
                    sentKeyRef.current = draftKey(found.draft ?? EMPTY_DRAFT);
                    // Offered to the caller rather than applied here. Whether a stored draft should
                    // replace what is already on screen is the caller's decision - it may hold text this
                    // has never seen, typed since the mount.
                    setRestored(found.draft ?? EMPTY_DRAFT);
                }
                setStatus('idle');
            })
            .catch((error) => {
                if (!live) return;
                // Not `draft-failed`: nothing has failed to SAVE. The editor works, and the first
                // autosave will report honestly if the server is genuinely unreachable.
                console.error('Could not read the stored private note draft', error);
                setStatus('idle');
            });

        return () => { live = false; };
    }, [service, patientId, queue]);

    const isEmpty = draft.newBody.trim() === '' && draft.editBody.trim() === '';

    useEffect(() => {
        if (!service || !patientId || queue.stopped) return;
        // NOTHING IS WRITTEN FOR AN EMPTY DRAFT. Otherwise merely opening a chart would create a row for
        // every patient a practitioner looks at, and the unfinished-note reminder would then chase notes
        // nobody ever wrote.
        if (isEmpty && queue.version === 0) return;

        // THE HOOK DECIDES WHEN TO ASK; THE QUEUE DECIDES WHEN TO SEND. An edit made while a save is on
        // the wire is held by the queue and goes out against the version that save returns, so there is
        // no re-trigger to arrange from here.
        const timer = setTimeout(() => {
            if (key === sentKeyRef.current) return;
            sentKeyRef.current = key;
            queue.save(draftRef.current);
        }, AUTOSAVE_DEBOUNCE_MS);

        return () => clearTimeout(timer);
    }, [service, patientId, key, isEmpty, queue]);

    /**
     * Remove the stored draft, once the note has actually been posted.
     *
     * THE VERSION IS RESET TOO. Without that the next thing typed would autosave against a version the
     * server no longer has, which its guard correctly reads as a conflict - and the practitioner would be
     * told another window had got there first immediately after successfully posting.
     */
    const discard = useCallback(async () => {
        if (!service || !patientId) return;

        try {
            await service.deletePatientNoteDraft(patientId);
        } catch (error) {
            // The note IS posted; this is cleanup. A failure here leaves a stale draft to be overwritten
            // rather than losing anything, so it must not surface as an error over a successful post.
            console.error('Could not clear the stored private note draft', error);
        }

        // A re-save owed against the draft that was just posted and deleted must not fire - it would
        // recreate the row for a note already in the record, which the unfinished-note reminder would
        // then chase forever. `reset` drops it along with the version.
        queue.reset();
        sentKeyRef.current = undefined;
        setStatus('idle');
    }, [service, patientId, queue]);

    return { status, ...(restored ? { restored } : {}), discard };
};
