import React, { useRef, useState } from 'react';
import { FileSearch, FileText, MessageSquare, X } from 'lucide-react';
import type { ScribeDraftSummary, ScribeNoteOutcome } from '../../../services/ScribeService';
import type { OverviewMessageRow } from '../../../utils/overviewMessageFeed';
import type { PatientNameResolution } from '../../../hooks/useAppointmentPatientNames';
import type { ResultAwaitingReview } from '../../../hooks/useResultsAwaitingReview';
import { daysUntilExpiry } from './owedWork';
import { RowPriority } from '../../../components/ui/row-meta';
import type { SendOperation } from '../../../utils/messaging/sendOperation';
import { MAY_HAVE_BEEN_SENT } from '../../../hooks/useHeldSendOperations';
import { useScopedSendRecovery } from '../../../hooks/useScopedSendRecovery';
import EarlierSendCheck from '../../../components/messages/EarlierSendCheck';

/**
 * The panel an owed row BORROWS -.
 *
 * NOT A NEW PAGE AND NOT A NEW ROUTE. Design §4.3: the queue keeps its selection the whole time, and
 * closing - or clicking any patient - returns exactly where the practitioner was. The header says so out
 * loud, naming the patient it will go back to, because a panel that replaced a chart with no way back
 * would read as having lost it.
 *
 * THE PANEL IS NOT IDLE SPACE. The page auto-selects the first patient on load and the next candidate
 * after a finish, so a patient is in it nearly always - this borrows, it does not fill a gap. (An earlier
 * draft of the design justified itself as "using dead space"; that was wrong and is corrected here.)
 */

export type OwedPanelKind = 'notes' | 'messages' | 'results';

interface Props {
    kind: OwedPanelKind;
    drafts: ScribeDraftSummary[];
    messages: OverviewMessageRow[];
    /** Results this practitioner ordered that have come back and nobody has acknowledged. */
    results: ResultAwaitingReview[];
    /**
 * Opens one result where it can actually be acted on - the patient's own Tests & Imaging area,
 * which is where the Mark reviewed control lives.
 *
 * A ROW THAT CANNOT BE ACTED ON FROM WHERE IT APPEARS is the toast's problem all over again, which
 * is this card's own stated rule. Acknowledging a result is a clinical decision made against the
 * chart, so the row carries the clinician to the chart rather than offering a one-click
 * acknowledgement from a list with no values on it.
 */
    onOpenResult: (result: ResultAwaitingReview) => void;
    patientNames: PatientNameResolution;
    nowMs: number;
    /** The patient the panel will hand back to, when there is one. */
    returnToName?: string;
    onClose: () => void;
    onOpenDraft: (draft: ScribeDraftSummary) => void;
    onSendReply: (row: OverviewMessageRow, text: string, send?: SendOperation) => Promise<void>;
    /**
 * - the other way out. Optional, because the drafts panel shares this component and has
 * no conversation to dismiss; a missing handler hides the control rather than rendering a dead one.
 */
    onDismiss?: (row: OverviewMessageRow) => Promise<void>;
}

const PANEL_TITLE: Record<OwedPanelKind, string> = {
    notes: 'Notes to finish',
    messages: 'Messages awaiting your reply',
    results: 'Results to review',
};

/** The queue's word for a draft without its note, from what became of the request; older drafts keep the failure wording. */
const missingNoteSuffix = (outcome: ScribeNoteOutcome | undefined): string =>
    outcome === 'unconfirmed' ? ' · the note could not be confirmed'
        : outcome === 'not-sent' ? ' · no note was drafted'
            : ' · the note could not be generated';

const expiryLabel = (draft: ScribeDraftSummary, nowMs: number): string => {
    const days = daysUntilExpiry(draft, nowMs);
    if (days <= 0) return 'Expires today';
    return days === 1 ? 'Expires in 1 day' : `Expires in ${days} days`;
};

/**
 * The reply box.
 *
 * A TEXTAREA, THREE ROWS, RESIZABLE (Spencer). A clinical answer to a patient is a paragraph, and a
 * one-line input instructs them to answer in a sentence - on the one screen where the realistic
 * alternative is not answering at all.
 */
const ReplyBox: React.FC<{
    row: OverviewMessageRow;
    onSend: (text: string, send: SendOperation) => Promise<void>;
    onDismiss?: () => Promise<void>;
}> = ({ row, onSend, onDismiss }) => {
    const [text, setText] = useState('');
    const [sending, setSending] = useState(false);
    const [failed, setFailed] = useState<string>();
    // Its opening ends on a row change, a viewer change or unmount; a late answer then publishes nothing here.
    const recovery = useScopedSendRecovery('overview-reply', `thread:${row.threadRef.threadId}`);
    // Bumped on every keystroke: an answer clears only the draft it was sent from.
    const revision = useRef(0);
    const [dismissing, setDismissing] = useState(false);
    const [dismissFailed, setDismissFailed] = useState(false);

    const send = async () => {
        if (!text.trim() || sending || recovery.waits) return;
        const attempt = recovery.begin();
        const words = text;
        const drafted = revision.current;
        setSending(true);
        setFailed(undefined);
        const result = await recovery.run(attempt, `thread:${row.threadRef.threadId}|${words}`, (operation, leaving) => {
            leaving();
            return onSend(words, operation);
        });
        if (result.state === 'retired') return;
        setSending(false);
        // Cleared ONLY on success. A silently-lost reply makes a clinician believe the patient was
        // answered, and the patient waits on a message that was never sent.
        if (result.state === 'sent') {
            if (revision.current === drafted) setText('');
            return;
        }
        setFailed(result.state === 'not-sent' ? result.reason
            : result.unsure ? 'We could not check that your reply was sent. ' + MAY_HAVE_BEEN_SENT
                : 'That reply did not send. Your text is still here. Check it before sending again.');
    };

    /**
 * - clear it without saying anything.
 *
 * REPORTED ON FAILURE, exactly as a failed reply is. The whole point of this control is that the
 * count can reach zero; a dismissal that silently did not save would leave the practitioner believing
 * they had cleared a thread that is still owed - which is the same defect one layer down.
 */
    const dismiss = async () => {
        if (!onDismiss || dismissing) return;
        setDismissing(true);
        setDismissFailed(false);
        try {
            await onDismiss();
        } catch {
            setDismissFailed(true);
        } finally {
            setDismissing(false);
        }
    };

    return (
        <div className="mt-2">
            <textarea
                rows={3}
                value={text}
                onChange={(event) => {
                    revision.current += 1;
                    setText(event.target.value);
                }}
                placeholder={`Reply to ${row.counterpartyName ?? row.patientName ?? 'this conversation'}…`}
                aria-label={`Reply to ${row.title}`}
                className="w-full resize-y rounded-md border border-border bg-background px-3 py-2 text-sm"
            />
            <EarlierSendCheck recovery={recovery} />
            {failed && (
                <p className="mt-1 text-xs font-semibold text-destructive dark:text-red-300">
                    {failed}
                </p>
            )}
            {dismissFailed && (
                <p className="mt-1 text-xs font-semibold text-destructive dark:text-red-300">
                    That could not be saved, so this conversation is still awaiting your reply.
                </p>
            )}
            {/* 📐 The mockup puts "No reply needed" at the LEFT of the same row as Send, quiet — the other
                way out, offered beside the obvious one rather than hidden in a menu. ⛔ It is a ghost
                button and Send is not: answering is still the ordinary act, and this is the exception. */}
            <div className="mt-2 flex items-center gap-2">
                {onDismiss && (
                    <button
                        type="button"
                        className="btn btn-blue-ghost"
                        disabled={dismissing || sending}
                        onClick={() => void dismiss()}
                        title="Take this out of your list without sending anything. The patient is not told, and a new message from them brings it back."
                    >
                        {dismissing ? 'Clearing…' : 'No reply needed'}
                    </button>
                )}
                <button
                    type="button"
                    className="btn btn-blue"
                    disabled={!text.trim() || sending || recovery.waits}
                    onClick={() => void send()}
                >
                    {sending ? 'Sending…' : 'Send reply'}
                </button>
            </div>
        </div>
    );
};

export const OwedWorkPanel: React.FC<Props> = ({
    kind, drafts, messages, results, patientNames, nowMs, returnToName, onClose, onOpenDraft,
    onOpenResult, onSendReply, onDismiss,
}) => {
    const [openRowKey, setOpenRowKey] = useState<string | undefined>();

    return (
        <div className="rounded-xl border border-border bg-card">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <h2 className="text-sm font-bold text-foreground">
                    {PANEL_TITLE[kind]}
                </h2>
                {/* 🔑 It NAMES where it is going back to. "Close" alone leaves the practitioner guessing
                    whether the chart they were reading survived; the queue's selection never moved. */}
                <button type="button" onClick={onClose} className="btn btn-blue-ghost ml-auto">
                    <X size={14} />
                    {returnToName ? `Close — back to ${returnToName}` : 'Close'}
                </button>
            </div>

            {kind === 'results' ? (
                <ul className="divide-y divide-border">
                    {results.map((result) => (
                        <li key={result.orderId ?? `${result.patientId}-${result.test}`}>
                            <button
                                type="button"
                                onClick={() => onOpenResult(result)}
                                className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted"
                            >
                                <FileSearch size={16} className="shrink-0 text-muted-foreground" />
                                <span className="min-w-0 flex-1">
                                    {/* The PATIENT leads, not the test. This list is read to decide who
                                        to open next, and a column of test names asks the clinician to
                                        translate each one back into a person first. */}
                                    <span className="block truncate text-sm font-semibold text-foreground">
                                        {result.patientDisplay || 'Name unavailable'}
                                    </span>
                                    <span className="block truncate text-xs text-muted-foreground">
                                        {result.test || 'Unnamed test'}
                                        {result.kind && ` · ${result.kind === 'imaging' ? 'Imaging' : 'Lab test'}`}
                                    </span>
                                </span>
                                {/* Urgency survives the summarising, because it is the one thing on the
                                    row that changes what a clinician does next. */}
                                <RowPriority priority={result.priority} />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : kind === 'notes' ? (
                <ul className="divide-y divide-border">
                    {drafts.map((draft) => {
                        const name = patientNames.names[draft.patientId];
                        return (
                            <li key={draft.encounterId}>
                                <button
                                    type="button"
                                    onClick={() => onOpenDraft(draft)}
                                    className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted"
                                >
                                    <FileText size={16} className="shrink-0 text-muted-foreground" />
                                    <span className="min-w-0 flex-1">
                                        {/* ⛔ Never a bare id. `attempted` separates "we asked and got
                                            nothing" from "not asked yet", so a slow read reads as loading
                                            rather than as a patient with no name. */}
                                        <span className="block truncate text-sm font-semibold text-foreground">
                                            {name || (patientNames.attempted.has(draft.patientId) ? 'Name unavailable' : 'Loading…')}
                                        </span>
                                        <span className="block text-xs text-muted-foreground">
                                            {new Date(draft.createdAtMs).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                            {draft.noteGenerationFailed && missingNoteSuffix(draft.noteOutcome)}
                                        </span>
                                    </span>
                                    <span className="shrink-0 text-xs font-semibold text-warning dark:text-amber-300">
                                        {expiryLabel(draft, nowMs)}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <ul className="divide-y divide-border">
                    {messages.map((row) => (
                        <li key={row.key} className="px-4 py-3">
                            <button
                                type="button"
                                onClick={() => setOpenRowKey(openRowKey === row.key ? undefined : row.key)}
                                className="flex w-full items-start gap-3 text-left"
                            >
                                <MessageSquare size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-semibold text-foreground">{row.title}</span>
                                    <span className="block truncate text-xs text-muted-foreground">{row.preview}</span>
                                </span>
                            </button>
                            {openRowKey === row.key && (
                                <ReplyBox
                                    row={row}
                                    onSend={(text, send) => onSendReply(row, text, send)}
                                    onDismiss={onDismiss ? () => onDismiss(row) : undefined}
                                />
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
};

export default OwedWorkPanel;
