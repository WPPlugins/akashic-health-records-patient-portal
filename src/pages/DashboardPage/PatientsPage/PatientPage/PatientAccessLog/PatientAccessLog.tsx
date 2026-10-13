import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Loader2, Eye, PencilLine, LogIn, Building2 } from 'lucide-react';
import { usePatientAccessLogService } from '../../../../../services/PatientAccessLogService.tsx';
import type { PatientAccessLogEvent } from '../../../../../services/PatientAccessLogService.tsx';
import { collapseHistory } from '../../../../../utils/history/collapseHistory';
import type { HistoryRow } from '../../../../../utils/history/collapseHistory';
import { isRefusedRead } from '../../../../../utils/fetchFailureMessage';
import { forThisViewer, ownedRead } from '../../../../../utils/ownedRead';
import { onViewerChange, viewerEpoch } from '../../../../../utils/writeThroughHold';

// How long the log may take before the screen says it could not be loaded.
const ACCESS_LOG_READ_DEADLINE_MS = 20_000;

// - "who has been in this chart", for a practitioner with a care relationship to this patient.
//
// Reuses `collapseHistory` READ-ONLY: individual reads are noise, so reads by one actor inside
// a session window collapse into a single "accessed this record" row, while every CHANGE stays its own
// row. That module is claude-2's - import it, never refactor it.
//
// The three audit surfaces stay distinct: the org-wide Admin log is every patient, the
// patient's own My History is cross-org, and this one is ONE patient, gated on a care
// relationship. Do not merge any two of them.
const formatTime = (iso: string | undefined): string =>
    iso ? new Date(iso).toLocaleString() : 'an unknown time';

const describeRow = (row: HistoryRow): string => {
    // RENDER THE SERVER'S WORDING VERBATIM for session rows. "Signed out" (the user explicitly ended
    // the session) and "Session ended" (a TTL expired; nobody ever saw them leave) are different claims,
    // and only the server knows which is true. Composing our own sentence here would collapse or overstate
    // the distinction.
    if (row.kind === 'session') {
        return row.entityName ?? 'session activity';
    }

    // The same argument, one row kind over. "Visit started", "Visit ended" and "Visit reopened" are
    // three different claims about a real-world event, and only the server knows which is true - a
    // reopen in particular is the one the reader most needs to be able to tell apart, because a
    // mis-click and a patient who genuinely came back produce otherwise identical rows. Composing
    // "changed the patient's Encounter" here collapsed all three into the least useful of them.
    if (row.kind === 'visit') {
        return row.entityName ?? 'visit activity';
    }

    // A reminder is a notice about the visit, not an edit of it; the server's words say whether it went.
    if (row.kind === 'reminder') {
        return row.entityName ?? 'appointment reminder';
    }

    return row.kind === 'access'
        ? 'accessed this record'
        : `changed the patient's ${row.detail[0]?.resourceType ?? 'record'}`;
};

// The cross-org marker rides on the individual events, not the collapsed row, so it is read off the
// first detail entry. Only CHANGE rows can carry it - the server removes cross-org ACCESS rows before
// they ever reach the client.
const isFromAnotherOrganization = (row: HistoryRow): boolean =>
    Boolean((row.detail[0] as PatientAccessLogEvent | undefined)?.fromAnotherOrganization);

const reopenReasonOf = (row: HistoryRow): string | undefined =>
    row.kind === 'visit' ? (row.detail[0] as PatientAccessLogEvent | undefined)?.reopenReason : undefined;

interface PatientAccessLogProps {
    patientId: string;
}

const PatientAccessLog = ({ patientId }: PatientAccessLogProps) => {
    const { fetchPatientAccessLog } = usePatientAccessLogService();

    const [rows, setRows] = useState<HistoryRow[]>([]);
    // What the page is a page OF. See the note on the truncation line below for why the screen has to
    // say this rather than let the reader infer it from the rows.
    const [reach, setReach] = useState<{ capped: boolean; windowDays?: number }>({ capped: false });
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<'refused' | 'failed' | undefined>();
    // One log per viewer, practice and patient; reopening a patient after another is a new opening.
    const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
    const scope = viewer + '|' + patientId;
    const opening = useRef({ scope, n: 0 });
    if (opening.current.scope !== scope) opening.current = { scope, n: opening.current.n + 1 };
    // The opening the rows were set for; until the new opening has reset them, nothing of the last is drawn.
    const [shownFor, setShownFor] = useState(opening.current.n);

    useEffect(() => {
        const n = opening.current.n;
        let live = true;
        const owns = forThisViewer(() => live && opening.current.n === n);
        const reads = new Set<AbortController>();
        setShownFor(n);
        setRows([]);
        setReach({ capped: false });

        const load = async () => {
            setLoading(true);
            setLoadError(undefined);
            try {
                const response = await ownedRead((request) => fetchPatientAccessLog(patientId, request),
                    { deadlineMs: ACCESS_LOG_READ_DEADLINE_MS, owns, track: reads });
                if (!owns()) return;
                setRows(collapseHistory(response.events ?? []));
                setReach({ capped: Boolean(response.capped), windowDays: response.windowDays });
            } catch (error) {
                if (!owns()) return;
                console.error('Failed to load the patient access log:', error);
                // A failure must NEVER render as an empty log. "No activity on this record" is the one
                // thing this surface cannot say wrongly - it would read as "nobody has been in this chart".
                setLoadError(isRefusedRead(error) ? 'refused' : 'failed');
            } finally {
                if (owns()) setLoading(false);
            }
        };

        void load();

        return () => {
            live = false;
            reads.forEach((read) => read.abort());
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [scope]);

    if (loading || shownFor !== opening.current.n) {
        return (
            <p className="text-sm text-muted-foreground flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading the access log…
            </p>
        );
    }

    // A refusal is the server's answer, not a fault: it names itself and offers no retry.
    if (loadError === 'refused') {
        return (
            <p className="text-sm text-muted-foreground" role="status">
                The access log for this patient is not available to you.
            </p>
        );
    }

    if (loadError) {
        return (
            <p className="text-sm text-destructive">
                The access log could not be loaded. Please try again.
            </p>
        );
    }

    if (rows.length === 0) {
        return (
            <p className="text-sm text-muted-foreground">
                No recorded activity on this record in the last {reach.windowDays ?? 90} days.
            </p>
        );
    }

    return (
        <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
                Who accessed and who changed this patient's record. Accesses are shown for your
                organization; changes are shown from every practice that holds this record.
            </p>

            {/*
                THE SCREEN SAYS WHAT IT IS A PAGE OF, rather than letting the rows imply it.

                WALKED, 2026-09-13: a document was archived at 6:21 PM and this log rendered four rows
                reaching back to 10:48 PM, with nothing to say the search had come back full or that
                rows had been dropped behind it. The honest reading of that screen was that nothing else
                existed - on the surface a practice would use to answer who touched a record, in the one
                situation where anybody asks.

                It states the limit rather than fixing it: there is no cursor and no upper time bound on
                this endpoint, so the remainder genuinely is unreachable from here. An absence that
                carries a message is the thing this cannot be, and "there is more, and not here" is the
                only honest version of that.
            */}
            {reach.capped && (
                <p className="text-sm text-secondary" data-testid="access-log-truncated">
                    Only the latest activity is shown here. Older entries exist but cannot be opened from this screen.
                </p>
            )}

            <div className="space-y-2">
                {rows.map((row, index) => (
                    <div key={`${row.actorReference ?? 'unknown'}-${row.from}-${index}`} className="rounded border p-3">
                        <div className="flex items-start gap-2">
                            {row.kind === 'session' ? (
                                <LogIn className="size-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : row.kind === 'access' ? (
                                <Eye className="size-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : (
                                <PencilLine className="size-4 mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}

                            <div className="flex-1">
                                <p className="text-sm">
                                    <span className="font-medium">{row.actorName}</span>
                                    {row.organizationName && (
                                        <span className="text-muted-foreground">
                                            {' · '}
                                            {row.organizationName}
                                        </span>
                                    )}
                                </p>
                                <p className="text-sm text-muted-foreground">
                                    {describeRow(row)} · {formatTime(row.from)}
                                    {row.kind === 'access' && row.count > 1 && ` · ${row.count} items`}
                                </p>
                                {reopenReasonOf(row) && (
                                    <p className="text-sm" data-testid="access-log-reopen-reason">
                                        Reason: {reopenReasonOf(row)}
                                    </p>
                                )}

                                {/* Label cross-org provenance rather than letting it read as local activity —
                                    a change made at another practice is exactly the row a clinician must not
                                    misattribute to their own staff. */}
                                {isFromAnotherOrganization(row) && (
                                    <p className="mt-1 text-xs text-muted-foreground flex items-center gap-1">
                                        <Building2 className="size-3" aria-hidden="true" />
                                        Recorded at another practice
                                    </p>
                                )}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default PatientAccessLog;
