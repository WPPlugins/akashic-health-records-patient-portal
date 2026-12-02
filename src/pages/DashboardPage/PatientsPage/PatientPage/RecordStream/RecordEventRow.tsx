import { ChevronRight } from "lucide-react";
import { visitRowTimes } from "../../../../../utils/visitTimeOf";
import { useNavigate } from "react-router-dom";

import { OrgBadge } from "../../../../../components/ui/org-badge";
import { type RecordEvent } from "../../../../../utils/patientRecordStream";
import { withPlainTestNames } from "../../../../../utils/plainTestName";

/**
 * ONE ROW OF THE RECORD STREAM - `.ev` in the approved deck, measured off it rather than eyeballed.
 * The values live in RecordStream.css: a borderless card on the lift, a 34px date column, a 15px
 * line naming the kind and the who, a 13px sub and the practice's mark beside its name.
 *
 * THE BOLD LINE NAMES THE KIND AND THE WHO - *"Visit - Dr. Practitioner One"*, *"Blood test - 4
 * results"*. The kind is not a chip here: this list is chronological rather than categorical, so the
 * kind is part of the sentence rather than a label filed beside it.
 *
 * THE WHOLE ROW OPENS, and the chevron is always painted - an arrow that appears on hover does not
 * exist on a touch screen. the all-list-items-are-clickable ruling.
 */

/** The kind, as the sentence opens. Never the resource type - that is the thing this record replaces. */
const KIND_WORD: Record<RecordEvent["kind"], string> = {
    visit: "Visit",
    // "Course of care", never "Episode of care" a patient does not have episodes.
    care: "Course of care",
    results: "Results",
    prescription: "Prescription",
    "imported-medication": "Prescription from another health system",
    "outside-medicine": "Medicine from another health system",
    imaging: "Imaging",
    condition: "Condition",
    readings: "Readings",
};

/**
 * The day column. Formatted from the event's own instant in the reader's timezone, which is what the
 * month grouping does too - the two must agree or a row sits under the wrong heading.
 */
const dayOf = (when?: string): { number: string; weekday: string } => {
    if (!when) return { number: "—", weekday: "" };

    /* A DATE-ONLY VALUE IS ALREADY THE ANSWER, and re-parsing it moves it a day.
 `new Date("2026-08-14")` is UTC midnight, so `getDate()` west of Greenwich returns the 13th -
 which is how a result issued on the 14th came to sit under the 13th in the stream. `dayKeyOf`
 in patientRecordStream already guards this; the row did not, so the month grouping and the
 day number disagreed by one. Built from the parts, in local time, like the month heading. */
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when);
    const at = dateOnly
        ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
        : new Date(when);

    if (Number.isNaN(at.getTime())) return { number: "—", weekday: "" };
    return {
        number: String(at.getDate()),
        weekday: at.toLocaleDateString(undefined, { weekday: "short" }),
    };
};

export const RecordEventRow = ({
    event,
    showPractice,
    selected = false,
    onOpen,
}: {
    event: RecordEvent;
    /** True whenever any event names a practice - the org is named with whoever is named. */
    showPractice: boolean;
    /** The event open in the pane beside the list, where there is room for one. */
    selected?: boolean;
    /** Opens the row in place of a plain navigation, so the list can remember where it was. */
    onOpen?: (to: string) => void;
}) => {
    const navigate = useNavigate();
    const day = dayOf(event.when);
    const { time: visitTime, otherDayBooking: bookingLabel } = visitRowTimes(event);
    const { lead, detail } = withPlainTestNames(event);
    const description = [event.visitStatus, detail].filter(Boolean).join(" · ");
    const practice = event.organizationName?.trim();

    return (
        <button
            type="button"
            disabled={!event.to}
            onClick={() => event.to && (onOpen ? onOpen(event.to) : navigate(event.to))}
            aria-current={selected ? "true" : undefined}
            className={`ak-card ahr-rs-ev${selected ? " ahr-rs-ev--sel" : ""}`}
        >
            <span className="ahr-rs-date">
                <b>{day.number}</b>
                <span>{day.weekday}</span>
            </span>

            <span className="ahr-rs-body">
                <b className="ahr-rs-title">
                    {/* ⭐ The event may name its own opening word. A result reads "Blood test · 4
                        results" — the test is what a patient scans for, and "Results" would be the
                        least useful word on the row.
                        🔴 And the separator only exists when there is something on both sides of it: a
                        visit with no clinician recorded is "Visit", never "Visit · Visit" and never a
                        dangling "Visit ·". */}
                    {[lead ?? KIND_WORD[event.kind], visitTime, event.title].filter(Boolean).join(" · ")}
                </b>
                {description && <span className="ahr-rs-sub">{description}</span>}
                {bookingLabel && <span className="ahr-rs-sub">{bookingLabel}</span>}
                {showPractice && practice && (
                    <span className="ahr-rs-org">
                        <OrgBadge name={practice} />
                        {practice}
                    </span>
                )}
            </span>

            {/* ⭐ Only where there is something to open. A chevron on a row that does nothing is a
                promise the row cannot keep. */}
            {event.to && (
                <ChevronRight className="ahr-rs-go" aria-hidden="true" />
            )}
        </button>
    );
};

export default RecordEventRow;
