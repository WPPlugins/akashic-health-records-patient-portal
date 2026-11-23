/**
 * The two tabs on a My Visits & Results page 2: what is current, and its history. The counts are passed
 * in, so each page counts the same groups its heading on page 1 counts.
 */
export type RecordTab = "current" | "history";

export const RecordTabs = ({
    tab,
    onChange,
    currentLabel = "Current",
    currentCount,
    historyCount,
    label,
}: {
    tab: RecordTab;
    onChange: (tab: RecordTab) => void;
    currentLabel?: string;
    currentCount: number;
    historyCount: number;
    /** What the tabs choose between, for a screen reader. */
    label: string;
}) => (
    <div role="tablist" aria-label={label} className="ak-tabs ak-tabs--segmented ahr-rs-tabs">
        {(["current", "history"] as const).map((value) => (
            <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tab === value}
                data-state={tab === value ? "active" : "inactive"}
                onClick={() => onChange(value)}
                className="ak-tab"
            >
                {value === "current" ? `${currentLabel} · ${currentCount}` : `History · ${historyCount}`}
            </button>
        ))}
    </div>
);

export default RecordTabs;
