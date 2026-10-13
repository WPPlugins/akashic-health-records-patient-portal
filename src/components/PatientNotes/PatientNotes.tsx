import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, Pencil, StickyNote, TriangleAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuthServiceContext, useOrgNoteServiceContext } from "../../services";
import type { OrgNote, NoteVisibility } from "../../services/OrgNoteService.tsx";
import { useFhirPractitioners } from "../../hooks";
import { useKeyedRead } from "../../hooks/useKeyedRead.ts";
import { formatFhirHumanName } from "../../utils/fhirHumanName.tsx";
import { formatDate } from "../../utils/dateUtils.ts";
import { formatTimeForDisplay } from "../../lib/utils.ts";
import { Textarea } from "../ui/textarea.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import { newNoteRequirements, describeRequirements } from "./newNoteRequirements";
import NoteVisibilitySelect, { type NoteVisibilityValue } from "./NoteVisibilitySelect.tsx";
import { readDraft, writeDraft, EMPTY_DRAFT } from "./patientNoteDraftStore.ts";
import {
    usePatientNoteDraftDurability,
    type PrivateNoteDraftStatus,
} from "./usePatientNoteDraftDurability.ts";
import "./PatientNotes.css";

/**
 * What the autosave says about itself, in the CLINICAL NOTE'S OWN WORDS.
 *
 * The defect this feature answers is that the two tabs behaved oppositely, so saying the same three
 * things differently would leave half of it in place. `draft-failed` and `draft-conflict` must never be
 * quiet: an autosave makes a practitioner stop thinking about saving, and a failure they are not told
 * about is worse than no autosave at all - they have been taught to trust it, and they will close the tab.
 *
 * "Another window", never "someone else". The draft is keyed per author, so this can only ever be the
 * same practitioner in two places; blaming a colleague would send them chasing a person who is not there.
 */
const DRAFT_LABEL: Record<PrivateNoteDraftStatus, React.ReactNode> = {
    idle: null,
    loading: null,
    "draft-saving": <span className="inline-flex items-center gap-1 text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" />Saving draft…</span>,
    "draft-saved": <span className="inline-flex items-center gap-1 text-muted-foreground"><Check className="w-3 h-3" />Draft saved · not posted yet</span>,
    "draft-failed": <span className="inline-flex items-center gap-1 text-red-600 font-medium"><TriangleAlert className="w-3 h-3" />Draft NOT saved — this note only exists in this browser. Use Save before leaving.</span>,
    "draft-conflict": <span className="inline-flex items-center gap-1 text-red-600 font-medium"><TriangleAlert className="w-3 h-3" />This note was changed in another window. Autosave is off — copy your text before leaving.</span>,
};

interface PatientNotesProps {
    patientId: string;
    /** The front desk's Quick View draws the composer, its outcome and the list as its deck does. */
    /** The staff Record's opened event draws each note as the deck's tinted note, under its own heading. */
    /** In a call the private band above says who sees the notes, so they carry no disclaimer of their own. */
    variant?: "desk" | "record" | "meeting";
}

const EMPTY_VISIBILITY: NoteVisibilityValue = { mode: "", categoryLabels: [] };

// The picker only ever emits { mode, categoryLabels }; the service owns the label -> roleCode
// expansion (Approach 3 in the design doc - the server never sees categories, only expanded codes).
const toWireVisibility = (
    value: NoteVisibilityValue,
    expandCategoriesToRoleCodes: (categoryLabels: string[]) => string[],
): NoteVisibility => {
    // Save is gated on a real choice, so "" never actually reaches the server; default it defensively.
    const mode = value.mode === "" ? "me-only" : value.mode;
    return {
        mode,
        roleCodes: mode === "roles" ? expandCategoriesToRoleCodes(value.categoryLabels) : [],
    };
};

const visibilityLabel = (
    note: OrgNote,
    getVisibilityCategoriesForNote: (note: OrgNote) => string[],
): string => {
    if (note.visibility.mode === "me-only") return "Me only";
    if (note.visibility.mode === "all-staff") return "All staff";
    const labels = getVisibilityCategoriesForNote(note);
    return labels.length > 0 ? labels.join(", ") : "Specific role categories";
};

const formatNoteTimestamp = (value?: string): string => {
    if (!value) return "";
    return [formatDate(value), formatTimeForDisplay(value)].filter(Boolean).join(" · ");
};

// Org-internal patient notes: add + list + expand-in-place + author edit/delete. Shared by the
// receptionist workspace modal and the practitioner chart (Task 11 wires it in - this component
// is deliberately standalone, not wired into either surface yet). Mirrors the in-place expand
// pattern used elsewhere in the receptionist workspace (WorkspaceAppointments/WorkspaceTaskDetail)
// - no nested Sheet/Dialog for the detail view, only the delete confirm uses an overlay
// (AlertDialog), same as the established delete-confirm pattern (DeviceUseStatements.tsx).
const PatientNotes = ({ patientId, variant }: PatientNotesProps) => {
    const desk = variant === "desk";
    const {
        fetchNotes,
        createNote,
        updateNote,
        deleteNote,
        expandCategoriesToRoleCodes,
        getVisibilityCategoriesForNote,
    } = useOrgNoteServiceContext();
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const { practitionersList } = useFhirPractitioners();

    // - AN ORG-LESS AUTHOR HAS NO VISIBILITY CONTROL AT ALL, and that is stronger than
    // "a picker with two entries filtered out". Spencer, 2026-08-07: *"Hide the 'all staff' and 'by
    // role' options... Shouldn't even be a select option for that at all for orgless practitioners
    // since it's always just 'me only'."* A filtered picker would still imply those modes exist for
    // them; the control is ABSENT, and `me-only` is not a default they could change.
    //
    // An invited outside collaborator has no organization by construction. `all-staff` and `roles`
    // both expand to ORGANIZATION role codes, so they are meaningless - not merely unavailable - for
    // an author with no org, and the server REFUSES them (403) rather than coercing. This is the UI
    // half of that rule, not the enforcement: hiding a control is never a security boundary.
    // infra `utils/orgNote.ts` isVisibilityModeAllowedForScope.
    const hasOrg = Boolean(currentOrganization?.id);
    const ORG_LESS_VISIBILITY: NoteVisibilityValue = { mode: "me-only", categoryLabels: [] };

    const currentUserPractitionerId =
        currentUser?.fhir?.resourceType === "Practitioner" ? currentUser.fhir.id : undefined;

    // Notes are read for the patient on screen; an answer or failure for anyone else never shows.
    const read = useKeyedRead(patientId || undefined, fetchNotes);
    // Saves, edits and deletes since that read, stamped with the patient they were made for.
    const [changes, setChanges] = useState<{ owner: string; apply: ((list: OrgNote[]) => OrgNote[])[] }>();
    const changeNotes = (owner: string, apply: (list: OrgNote[]) => OrgNote[]) =>
        setChanges((prev) => ({ owner, apply: [...(prev?.owner === owner ? prev.apply : []), apply] }));
    const loading = read.status === "idle" || read.status === "pending";
    const error = read.status === "failed" ? "Unable to load notes. Please try again." : undefined;
    const notes = useMemo(() => {
        if (read.status !== "ready") return [];
        const mine = changes?.owner === patientId ? changes.apply : [];
        return mine.reduce((list, apply) => apply(list), read.value);
    }, [read, changes, patientId]);
    useEffect(() => {
        if (read.status === "failed") console.error("Failed to load patient notes:", read.error);
    }, [read]);

    // - everything the user has TYPED is seeded from, and mirrored back to, an in-memory draft
    // store keyed by patient, so it survives this component being remounted. floating notes pane
    // remounts it three ways mid-visit (pop out, dock back, minimise), and before this each one silently
    // discarded the text. In memory only - note text is PHI and there is none at rest.
    const [seed] = useState(() => readDraft(patientId) ?? EMPTY_DRAFT);

    // Add area (top).
    const [newBody, setNewBody] = useState(seed.newBody);
    const [newVisibility, setNewVisibility] = useState<NoteVisibilityValue>(seed.newVisibility);
    const [creating, setCreating] = useState(false);
    // The desk says a save's outcome beside the composer rather than in a toast.
    const [saveFailed, setSaveFailed] = useState(false);
    const [savedIds, setSavedIds] = useState<string[]>([]);
    // A save answered after the Quick View moved to another patient belongs to nobody on screen.
    const shownPatient = useRef(patientId);
    shownPatient.current = patientId;

    // Add note is collapsed until asked for; collapsing keeps the draft and audience. A recovered
    // draft opens it, so text somebody wrote is never hidden behind a closed control.
    const [composerOpen, setComposerOpen] = useState(() => Boolean(seed.newBody.trim()));

    // Expand-in-place + inline author edit.
    const [expandedId, setExpandedId] = useState<string>("");
    const [editingId, setEditingId] = useState<string | undefined>(seed.editingId);
    const [editBody, setEditBody] = useState(seed.editBody);
    const [editVisibility, setEditVisibility] = useState<NoteVisibilityValue>(seed.editVisibility);
    const [savingEdit, setSavingEdit] = useState(false);

    // SWAP THE DRAFT DURING RENDER WHEN THE PATIENT CHANGES, NOT IN AN EFFECT.
    // This component is reused across patients without unmounting (the chart route swaps the prop), and an
    // effect runs AFTER the commit - so for one painted frame the previous patient's note text would sit in
    // the editor under the new patient's heading. That is the same defect class as Critical,
    // where stale state outlived a prop change. Adjusting state during render is React's sanctioned pattern
    // for exactly this: it re-renders before committing, so the wrong frame is never shown.
    const [draftOwner, setDraftOwner] = useState(patientId);
    if (draftOwner !== patientId) {
        const next = readDraft(patientId) ?? EMPTY_DRAFT;
        setDraftOwner(patientId);
        setNewBody(next.newBody);
        setNewVisibility(next.newVisibility);
        setComposerOpen(Boolean(next.newBody.trim()));
        setEditingId(next.editingId);
        setEditBody(next.editBody);
        setEditVisibility(next.editVisibility);
        setCreating(false);
        setSaveFailed(false);
        setSavedIds([]);
        setChanges(undefined);
    }

    useEffect(() => {
        // No owner guard here, deliberately. The render-time swap above runs BEFORE this commits, so
        // `patientId` and the five values below always belong to the same patient by the time this fires -
        // which is precisely what makes a cross-patient write impossible. A guard was tried and removed:
        // mutation testing showed no test could reach it, because the swap makes it unreachable by
        // construction. If anyone ever moves that swap into an effect, this write becomes unsafe and no
        // guard here would save it - the swap is the invariant, not a check on top of it.
        writeDraft(patientId, { newBody, newVisibility, editingId, editBody, editVisibility });
    }, [patientId, newBody, newVisibility, editingId, editBody, editVisibility]);

    // AND THE SAME DRAFT, DURABLY. The in-memory mirror above solves the remount; this survives a
    // refresh, a crash and a different workstation - which is what the clinical note one tab across has
    // always done, and the reason a practitioner who learned that tab lost work in this one.
    const durability = usePatientNoteDraftDurability(
        patientId,
        { newBody, newVisibility, editingId, editBody, editVisibility },
    );

    /*
     * A STORED DRAFT IS ADOPTED ONLY OVER AN EMPTY EDITOR, and this is the rule that keeps the feature
     * from causing the loss it prevents. Something typed since the mount is newer than anything the
     * server held, and overwriting it would be this component destroying work by restoring work.
     *
     * The visibility comes back WITH the body. A resumed draft that restored the text and defaulted the
     * visibility would bring a note set to `me only` back as `all staff`, and nobody re-checks a field
     * they already answered.
     */
    const [adoptedFor, setAdoptedFor] = useState<string | undefined>();
    useEffect(() => {
        if (!durability.restored || adoptedFor === patientId) return;
        setAdoptedFor(patientId);

        if (newBody.trim() !== "" || editBody.trim() !== "") return;

        setNewBody(durability.restored.newBody);
        setNewVisibility(durability.restored.newVisibility);
        if (durability.restored.newBody.trim()) setComposerOpen(true);
        setEditingId(durability.restored.editingId);
        setEditBody(durability.restored.editBody);
        setEditVisibility(durability.restored.editVisibility);
    }, [durability.restored, patientId, adoptedFor, newBody, editBody]);

    // Confirm-before-delete (house rule: never delete on first click).
    const [deleteTarget, setDeleteTarget] = useState<OrgNote | null>(null);
    const [deleting, setDeleting] = useState(false);

    const sortedNotes = useMemo(
        () =>
            [...notes].sort((a, b) => {
                const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                return bTime - aTime;
            }),
        [notes],
    );

    // Practitioner id -> display name. Staff names are not PHI, so this is fine even in the
    // receptionist (PHI-limited) view. Falls back to a neutral label when the author can't be
    // resolved (directory miss, or a note with no author on record).
    const resolveAuthorName = useCallback(
        (authorId?: string): string => {
            if (!authorId) return "Staff member";
            const match = practitionersList.find((entry) => entry.practitioner.id === authorId);
            if (!match) return "Staff member";
            return formatFhirHumanName(match.practitioner.name) || "Staff member";
        },
        [practitionersList],
    );

    // ONE LIST DRIVES THE BUTTON AND THE SENTENCE BENEATH IT. Walking C9 on 2026-09-07 found Save
    // disabled with no title, no message and no marker on the control it was waiting for: an author
    // could type a note, look at a greyed button, and have nothing on screen say that choosing an
    // audience was the missing step. The rule was right and only its statement was missing.
    // Deriving `canSaveNewNote` from the list rather than restating it is what keeps the two from
    // drifting - a second copy of the rule is how the message and the button start disagreeing.
    const newNoteMissing = newNoteRequirements(newBody, newVisibility, hasOrg);
    const canSaveNewNote = newNoteMissing.length === 0;

    const handleCreateNote = async () => {
        if (!canSaveNewNote || creating) return;
        const owner = patientId;
        setCreating(true);
        setSaveFailed(false);
        try {
            const created = await createNote({
                patientId,
                body: newBody.trim(),
                // Sent explicitly rather than left to `toWireVisibility`'s defensive default, so the
                // request says what it means: for this author the mode is a fact, not a fallback.
                visibility: toWireVisibility(
                    hasOrg ? newVisibility : ORG_LESS_VISIBILITY,
                    expandCategoriesToRoleCodes,
                ),
            });
            // Optimistic add: the create response is the authoritative note. Refetching here would
            // hit HealthLake's eventually-consistent search index (which lags the write) and drop
            // the new note until a later refresh.
            if (shownPatient.current !== owner) return;
            changeNotes(owner, (list) => [created, ...list]);
            setSavedIds((prev) => [created.id, ...prev]);
            setNewBody("");
            setNewVisibility(EMPTY_VISIBILITY);
            setComposerOpen(false);
            // ONLY AFTER A CONFIRMED POST. The note is in `created`, so the draft has nothing left to
            // protect - and deleting it before this point would destroy the only copy.
            void durability.discard();
        } catch (err) {
            console.error("Failed to create note:", err);
            if (shownPatient.current !== owner) return;
            if (desk) setSaveFailed(true);
            else toast.error("Could not save the note. Please try again.");
        } finally {
            if (shownPatient.current === owner) setCreating(false);
        }
    };

    const toggleShown = (noteId: string) => {
        setExpandedId((current) => (current === noteId ? "" : noteId));
    };

    const startEdit = (note: OrgNote) => {
        setEditingId(note.id);
        setEditBody(note.body);
        setEditVisibility({
            mode: note.visibility.mode,
            categoryLabels: getVisibilityCategoriesForNote(note),
        });
    };

    // The same list as the composer above, for the same reason. An existing note already has a mode,
    // so the audience arm never fires here - but "Specific role categories" with none named does, and
    // it is the more confusing of the two: the author changes the audience to a narrower one, names
    // nobody, and the button dies without a word.
    const editMissing = newNoteRequirements(editBody, editVisibility, hasOrg);
    const canSaveEdit = editMissing.length === 0;

    const handleSaveEdit = async (note: OrgNote) => {
        if (!canSaveEdit || savingEdit) return;
        const owner = patientId;
        setSavingEdit(true);
        try {
            const updated = await updateNote({
                ...note,
                body: editBody.trim(),
                // - the same rule on EDIT. The server enforces it on PUT too, because a rule
                // applied only at creation is one edit away from being escaped.
                visibility: toWireVisibility(
                    hasOrg ? editVisibility : ORG_LESS_VISIBILITY,
                    expandCategoriesToRoleCodes,
                ),
            });
            // Optimistic replace (see create) - avoid the eventually-consistent refetch.
            changeNotes(owner, (list) => list.map((existing) => (existing.id === updated.id ? updated : existing)));
            setEditingId(undefined);
        } catch (err) {
            console.error("Failed to update note:", err);
            toast.error("Could not update the note. Please try again.");
        } finally {
            setSavingEdit(false);
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteTarget || deleting) return;
        const owner = patientId;
        setDeleting(true);
        try {
            await deleteNote(deleteTarget);
            const deletedId = deleteTarget.id;
            // Optimistic remove (see create) - avoid the eventually-consistent refetch.
            changeNotes(owner, (list) => list.filter((existing) => existing.id !== deletedId));
            setDeleteTarget(null);
            if (expandedId === deletedId) setExpandedId("");
            if (editingId === deletedId) setEditingId(undefined);
        } catch (err) {
            console.error("Failed to delete note:", err);
            toast.error("Could not delete the note. Please try again.");
        } finally {
            setDeleting(false);
        }
    };

    // The desk shows the latest note and those saved this visit; the rest sit behind View all notes.
    const visibleNotes = desk ? sortedNotes.slice(0, 1 + savedIds.length) : sortedNotes;
    const olderNotes = desk ? sortedNotes.slice(1 + savedIds.length) : [];

    const audienceSummary = (value: NoteVisibilityValue): string => {
        const practice = currentOrganization?.name ? ` in ${currentOrganization.name}` : "";
        if (value.mode === "all-staff") return `All staff${practice}`;
        if (value.mode === "me-only") return "Only you";
        if (value.mode === "roles") return `${value.categoryLabels.join(", ")}${practice}`;
        return "";
    };

    const noteItem = (note: OrgNote) => {
        const isAuthor =
            Boolean(currentUserPractitionerId) &&
            note.authorId === currentUserPractitionerId;
        const isEditing = editingId === note.id;
        const isShown = expandedId === note.id;
        const itemClass = desk ? "ahr-patient-notes__item ahr-list-card" : "ahr-patient-notes__item";

        if (isEditing) {
            return (
                <div key={note.id} className={itemClass}>
                    <div className="ahr-patient-notes__edit">
                        <Textarea
                            className="ahr-patient-notes__textarea"
                            value={editBody}
                            onChange={(event) => setEditBody(event.target.value)}
                            disabled={savingEdit}
                            rows={3}
                        />
                        {/* Card 192 — same rule on edit as on create. */}
                        {hasOrg && (
                            <NoteVisibilitySelect
                                value={editVisibility}
                                onChange={setEditVisibility}
                                disabled={savingEdit}
                            />
                        )}
                        <div className="ahr-patient-notes__edit-actions">
                            <button
                                type="button"
                                className="btn btn-red-ghost-sm"
                                onClick={() => setEditingId(undefined)}
                                disabled={savingEdit}
                            >
                                Cancel
                            </button>
                            {editMissing.length > 0 && !savingEdit && (
                                <span className="ahr-patient-notes__still-needed">
                                    {`Still needed: ${describeRequirements(editMissing)}`}
                                </span>
                            )}
                            <button
                                type="button"
                                className="btn btn-green-ghost-sm"
                                onClick={() => handleSaveEdit(note)}
                                disabled={!canSaveEdit || savingEdit}
                            >
                                {savingEdit ? "Saving…" : "Save"}
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return (
            <div key={note.id} className={itemClass}>
                <div
                    className="ahr-patient-notes__row"
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleShown(note.id)}
                    onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            toggleShown(note.id);
                        }
                    }}
                >
                    <p
                        className={`ahr-patient-notes__body ${
                            isShown || desk
                                ? "ahr-patient-notes__body--full"
                                : "ahr-patient-notes__body--clamped"
                        }`}
                    >
                        {note.body}
                    </p>
                    {desk ? (
                        <div className="ahr-patient-notes__meta">
                            {[
                                resolveAuthorName(note.authorId),
                                formatNoteTimestamp(note.createdAt),
                                visibilityLabel(note, getVisibilityCategoriesForNote),
                            ].filter(Boolean).join(" · ")}
                        </div>
                    ) : (
                        <>
                            <div className="ahr-patient-notes__meta">
                                {resolveAuthorName(note.authorId)} ·{" "}
                                {formatNoteTimestamp(note.createdAt)}
                            </div>
                            <div className="ahr-patient-notes__visibility">
                                Visible to:{" "}
                                {visibilityLabel(note, getVisibilityCategoriesForNote)}
                            </div>
                        </>
                    )}
                </div>

                {isShown && isAuthor && (
                    <div className="ahr-patient-notes__author-actions">
                        <button
                            type="button"
                            className="ahr-patient-notes__icon-btn"
                            onClick={() => startEdit(note)}
                            aria-label="Edit note"
                            title="Edit"
                        >
                            <Pencil size={16} />
                        </button>
                        <button
                            type="button"
                            className="ahr-patient-notes__icon-btn ahr-patient-notes__icon-btn--danger"
                            onClick={() => setDeleteTarget(note)}
                            aria-label="Delete note"
                            title="Delete"
                        >
                            <Trash2 size={16} />
                        </button>
                    </div>
                )}
            </div>
        );
    };

    return (
        <div className={desk ? "ahr-patient-notes ahr-patient-notes--desk" : variant === "record" ? "ahr-patient-notes ahr-patient-notes--record" : "ahr-patient-notes"}>
            {variant !== "record" && variant !== "meeting" && (
                <p className="ahr-patient-notes__disclaimer">
                    Internal use only — not viewable by the patient or other organizations.
                </p>
            )}
            {variant === "meeting" ? (
                // Board 12: in a call the composer opens from a plain disclosure, not a field-like toggle.
                <button
                    type="button"
                    className="ak-disclosure__trigger"
                    aria-expanded={composerOpen}
                    onClick={() => setComposerOpen((open) => !open)}
                >
                    <ChevronRight className={composerOpen ? "h-3.5 w-3.5 rotate-90" : "h-3.5 w-3.5"} aria-hidden="true" />
                    Add a note
                </button>
            ) : (
                <button
                    type="button"
                    className="btn btn-blue-ghost-sm ahr-patient-notes__toggle"
                    aria-expanded={composerOpen}
                    onClick={() => setComposerOpen((open) => !open)}
                >
                    Add note
                    <ChevronDown className="ak-chev" aria-hidden="true" />
                </button>
            )}
            {desk && !composerOpen && savedIds.length > 0 && (
                <p className="ahr-patient-notes__saved ak-notice ak-notice--success" role="status">Note saved</p>
            )}
            {composerOpen && (
            <div className="ahr-patient-notes__add">
                {desk && saveFailed && (
                    <div className="ahr-patient-notes__alert ak-notice ak-notice--error" role="alert">
                        <TriangleAlert size={18} aria-hidden="true" />
                        <div>
                            <p className="ahr-patient-notes__alert-title">Note not saved</p>
                            <p>Your text and audience selection are retained. Try again.</p>
                        </div>
                    </div>
                )}
                <label className="ahr-patient-notes__field">
                    {desk && <span className="ahr-patient-notes__label ak-label">New internal note</span>}
                    <Textarea
                        aria-label={desk ? undefined : "New internal note"}
                        className="ahr-patient-notes__textarea"
                        placeholder="Add a note about this patient…"
                        value={newBody}
                        onChange={(event) => setNewBody(event.target.value)}
                        disabled={creating}
                        rows={3}
                    />
                </label>
                {/* Card 192 — ABSENT for an org-less author, not disabled and not filtered. */}
                {hasOrg && (
                    <div className="ahr-patient-notes__field">
                        {desk && <span className="ahr-patient-notes__label ak-label" aria-hidden="true">Who can view this note?</span>}
                        <NoteVisibilitySelect
                            value={newVisibility}
                            onChange={setNewVisibility}
                            disabled={creating}
                            placeholder={desk ? "Choose who can view this note…" : undefined}
                        />
                    </div>
                )}
                <div className="ahr-patient-notes__add-actions">
                    {/* THE SAME THREE THINGS THE CLINICAL NOTE SAYS, in the same words. The defect this
                        answers is the DIFFERENCE between the two tabs, so a second vocabulary for the
                        same three states would leave half of it in place. A failure and a conflict must
                        never be quiet: an autosave makes somebody stop thinking about saving, and a
                        failure they are not told about is worse than no autosave at all. */}
                    {desk ? (
                        <span className="ahr-patient-notes__draft-status">
                            {durability.status === "draft-failed" || durability.status === "draft-conflict"
                                ? DRAFT_LABEL[durability.status]
                                : creating
                                ? "Saving…"
                                : newNoteMissing.length === 0 && audienceSummary(newVisibility)}
                        </span>
                    ) : (
                    <span className="ahr-patient-notes__draft-status">{DRAFT_LABEL[durability.status]}</span>
                    )}
                    {/* A refusal names what it wants. The draft status beside this one says what
                        HAPPENED; this says what is MISSING, and they are different questions. */}
                    {newNoteMissing.length > 0 && !creating && (
                        <span className="ahr-patient-notes__still-needed">
                            {`Still needed: ${describeRequirements(newNoteMissing)}`}
                        </span>
                    )}
                    <button
                        type="button"
                        className={desk ? "btn btn-green-sm" : "btn btn-green-ghost"}
                        onClick={handleCreateNote}
                        disabled={!canSaveNewNote || creating}
                    >
                        {creating ? "Saving…" : desk ? (saveFailed ? "Retry save" : "Save note") : "Save"}
                    </button>
                </div>
            </div>
            )}

            <div className="ahr-patient-notes__list">
                {loading ? (
                    <div className="ahr-patient-notes__loading">
                        <Skeleton className="h-16 w-full" />
                        <Skeleton className="h-16 w-full" />
                    </div>
                ) : error ? (
                    <div className="ahr-patient-notes__error">{error}</div>
                ) : sortedNotes.length === 0 && variant === "meeting" ? (
                    <p className="ak-field-help m-0">No private notes</p>
                ) : sortedNotes.length === 0 ? (
                    <div className="ahr-patient-notes__empty">
                        <StickyNote size={24} />
                        No notes yet
                    </div>
                ) : (
                    <div className={desk ? "ahr-patient-notes__items ahr-list-stack" : "ahr-patient-notes__items"}>
                        {visibleNotes.map(noteItem)}
                        {olderNotes.length > 0 && (
                            <details className="ahr-patient-notes__history">
                                <summary className={desk ? "ak-link" : undefined}>View all notes</summary>
                                <div className={desk ? "ahr-list-stack" : undefined}>{olderNotes.map(noteItem)}</div>
                            </details>
                        )}
                    </div>
                )}
            </div>

            <AlertDialog
                open={Boolean(deleteTarget)}
                onOpenChange={(open) => {
                    if (!open) setDeleteTarget(null);
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete this note?</AlertDialogTitle>
                        <AlertDialogDescription>
                            This action cannot be undone. This will permanently delete the note.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber" disabled={deleting}>Keep the note</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={handleConfirmDelete}
                            disabled={deleting}
                            className="bg-red-600 hover:bg-red-700"
                        >
                            {deleting ? "Deleting…" : "Delete"}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
};

export default PatientNotes;
