import { useMemo } from "react";

import { useFhirConditions } from "../../../../../hooks/useFhirConditions";
import { useFhirMedicationRequests } from "../../../../../hooks/useFhirMedicationRequests";
import { ownedRead } from "../../../../../hooks/usePatientRecordStream";
import { buildConditionOverview } from "../../../../../utils/patientConditionOverview";
import type { RecordEvent } from "../../../../../utils/patientRecordStream";

/**
 * EVERYTHING ABOUT ONE CONDITION - the card's third verify point, and the reason to build this record.
 *
 * The filtered stream underneath already answers *"show me everything"*. This answers the question
 * the reader actually had: **where does this stand?** - diagnosed when and by whom, what is being taken
 * for it now, when it was last looked at, and how much of the record it accounts for.
 *
 * IT APPEARS ONLY WHEN A CONDITION IS THE FILTER. A header over an unfiltered stream would be a
 * summary of nothing, and over a `Where` or `When` filter it would be a summary of the wrong thing.
 *
 * The deck's `.cond`:
 *
 * card border --line, radius 13, padding 14, margin-bottom 4
 *.ch 19px/750, -.02em
 *.cs 12.5px muted, margin 3px 0 11px
 *.kv space-between, padding 7px 0, border-top --soft, 13px; value 640 right-aligned
 *.cf mono 10.5px,.06em, faint, margin-top 11, padding-top 9, border-top --soft
 */

const Fact = ({ label, value }: { label: string; value: React.ReactNode }) => (
    <div className="flex justify-between gap-3 border-t border-line-soft py-[7px] text-[13px] first:border-t-0">
        <span className="flex-none text-ink-muted">{label}</span>
        <b className="text-right font-[640] text-ink-strong">{value}</b>
    </div>
);

export const ConditionHeader = ({
    conditionId,
    name,
    events,
}: {
    conditionId: string;
    /** What the reader tapped. Always present, so the header can never be nameless. */
    name: string;
    /** The events the About filter kept - the same set the stream below is showing. */
    events: readonly RecordEvent[];
}) => {
    const conditions = useFhirConditions();
    const medications = useFhirMedicationRequests();
    const conditionsList = ownedRead(conditions, conditions.conditionsList).list;
    const medicationRequestsList = ownedRead(medications, medications.medicationRequestsList).list;

    const overview = useMemo(
        () =>
            buildConditionOverview({
                name,
                conditionId,
                condition: conditionsList.find((candidate) => candidate.id === conditionId),
                events,
                // The active filter belongs here rather than in the module: "taking now" is a question
                // about status, and the module's job is which condition a medicine names.
                medications: medicationRequestsList.filter((request) => request.status === "active"),
            }),
        [name, conditionId, conditionsList, medicationRequestsList, events],
    );

    return (
        <div className="mb-1 rounded-[13px] border border-line bg-surface p-[14px]">
            <h3 className="ahr-stream-condition-title">{overview.name}</h3>
            {overview.diagnosed && (
                <p className="mt-[3px] mb-[11px] text-step-12-5 text-ink-muted">{overview.diagnosed}</p>
            )}

            {/* ⛔ NO "Last HbA1c ↓ falling", which the deck draws. That is a claim about a SERIES — this
                result matched against every earlier one by code — and a loose match produces a confident
                sentence about the wrong measurement. Its absence is the honest state. */}
            {overview.takingNow.length > 0 && (
                <Fact
                    label="Taking now"
                    value={overview.takingNow.map((line) => (
                        <span key={line} className="block">
                            {line}
                        </span>
                    ))}
                />
            )}
            {overview.lastReviewed && <Fact label="Last reviewed" value={overview.lastReviewed} />}

            <p className="mt-[11px] border-t border-line-soft pt-[9px] font-mono text-step-10-5 tracking-[0.06em] text-ink-muted">
                {overview.footprint}
            </p>
        </div>
    );
};

export default ConditionHeader;
