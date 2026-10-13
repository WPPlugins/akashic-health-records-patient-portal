import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";

import { Sheet, SheetContent, SheetTitle } from "../../../../../components/ui/sheet";
import {
    applyRecordFilters,
    deriveFacets,
    describeDay,
    monthGrid,
    monthTitle,
    pickDay,
    quickRanges,
    shiftMonth,
    type Facet,
    type FacetKey,
    type RecordFilters,
} from "../../../../../utils/patientRecordFacets";
import type { RecordEvent } from "../../../../../utils/patientRecordStream";

/**
 * ONE CONTROL THAT OPENS EVERY FACET -, step 3.
 *
 * THE RULING IT IMPLEMENTS, and it is a layout constraint with a data cause. Spencer, on the row of
 * selects the first drawing had: *"all of these selects in a row won't work in the real world, they
 * already run off the screen."* **The facet count is fixed and the width is not**, so that row cannot
 * be made to fit at any size. One button opens all of them; what the reader CHOSE becomes a chip below.
 *
 * TWO LEVELS, one sheet. The index names each facet and what it currently reads; tapping one replaces
 * the sheet's contents with that facet's own control and a way back. Not a second stacked sheet - two
 * dismissable layers over a dimmed page is one more thing to get out of than a reader has patience for.
 *
 * NOTHING IS APPLIED UNTIL THE BUTTON. The draft is local, so the list underneath does not churn
 * while somebody is still deciding, and the button can say how many things the answer would leave them.
 *
 * Measurements are the deck's own:
 *
 *.sheet radius 16 16 0 0, padding 9/14/18, border-top --line
 *.frow flex gap 10, padding 12px 2px, border-top --soft, 14px; left column 58px
 *.opt space-between, padding 11px 2px, border-top --soft, 14px; count 12.5px faint
 *.quick pills, 12.5px/600, radius 999, blue ground when on
 *.apply radius 11, blue, 12px, 14.5px/680, centred
 */

const SUB_LABEL = "text-[12.5px] font-semibold text-faint";

interface RecordFilterSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** The whole stream. The facets and every count are derived from it. */
    events: readonly RecordEvent[];
    filters: RecordFilters;
    onApply: (filters: RecordFilters) => void;
    /** `yyyy-mm-dd`. Passed in rather than read here, so the quick answers are testable on a boundary. */
    todayKey: string;
}

export const RecordFilterSheet = ({
    open,
    onOpenChange,
    events,
    filters,
    onApply,
    todayKey,
}: RecordFilterSheetProps) => {
    const [draft, setDraft] = useState<RecordFilters>(filters);
    const [openFacet, setOpenFacet] = useState<FacetKey | undefined>(undefined);

    const facets = useMemo(() => deriveFacets(events, draft), [events, draft]);
    const showing = useMemo(() => applyRecordFilters(events, draft).length, [events, draft]);

    // Reopening starts from what is actually applied, never from a draft somebody abandoned last time.
    const handleOpenChange = (next: boolean) => {
        if (next) {
            setDraft(filters);
            setOpenFacet(undefined);
        }
        onOpenChange(next);
    };

    const apply = () => {
        onApply(draft);
        onOpenChange(false);
    };

    const active = facets.find((facet) => facet.key === openFacet);

    return (
        <Sheet open={open} onOpenChange={handleOpenChange}>
            <SheetContent
                side="bottom"
                showCloseButton={false}
                className="max-h-[86vh] gap-0 overflow-y-auto rounded-t-[16px] border-t border-line bg-surface px-[14px] pt-[9px] pb-[18px]"
            >
                {/* The deck's grab handle. Decoration, so it is hidden from the reader who is listening. */}
                <span
                    aria-hidden="true"
                    className="mx-auto mb-[11px] block h-1 w-9 rounded-[2px] bg-line"
                />

                {active ? (
                    <>
                        <button
                            type="button"
                            onClick={() => setOpenFacet(undefined)}
                            className="mb-[9px] inline-flex items-center gap-[5px] text-[13px] font-semibold text-primary"
                        >
                            <ChevronLeft className="size-[14px]" aria-hidden="true" />
                            Filters
                        </button>
                        <SheetTitle className="mb-2 text-[15px] font-bold text-ink-strong">
                            {active.label}
                        </SheetTitle>

                        {active.key === "when" ? (
                            <WhenPanel draft={draft} setDraft={setDraft} todayKey={todayKey} />
                        ) : (
                            <SelectPanel
                                facet={active}
                                chosen={draft[active.key as Exclude<FacetKey, "when">]}
                                onChoose={(value) => {
                                    setDraft({ ...draft, [active.key]: value });
                                    setOpenFacet(undefined);
                                }}
                            />
                        )}
                    </>
                ) : (
                    <>
                        <SheetTitle className="mb-2 text-[15px] font-bold text-ink-strong">Filters</SheetTitle>
                        {facets.map((facet) => (
                            <button
                                key={facet.key}
                                type="button"
                                onClick={() => setOpenFacet(facet.key)}
                                className="flex w-full items-center gap-[10px] border-t border-line-soft px-[2px] py-3 text-left text-[14px] first:border-t-0"
                            >
                                <span className="w-[58px] flex-none text-ink-muted">{facet.label}</span>
                                <b
                                    className={`flex-1 truncate font-[640] ${
                                        facet.current === facet.anything ? "text-ink-strong" : "text-primary"
                                    }`}
                                >
                                    {facet.current}
                                </b>
                                <ChevronRight className="size-4 flex-none text-faint" aria-hidden="true" />
                            </button>
                        ))}
                    </>
                )}

                {/* 🔢 THE BUTTON SAYS WHAT THE ANSWER WOULD LEAVE THEM, which is the whole reason the counts
                    are computed against the other facets rather than against the whole record — otherwise
                    this number and the list it produces disagree, and the number is the one they trusted. */}
                <button
                    type="button"
                    onClick={apply}
                    className="mt-[13px] w-full rounded-[11px] bg-primary p-3 text-center text-[14.5px] font-[680] !text-white"
                >
                    Show {showing} {showing === 1 ? "thing" : "things"}
                </button>
            </SheetContent>
        </Sheet>
    );
};

/**
 * WHEN - a from-to range, with the quick answers as one tap.
 *
 * THE QUICK ANSWERS ARE THE POINT. *Last 12 months* is what almost everybody means, and asking them to
 * pick two days for it is asking a question they did not have. The grid is there for the one who wants
 * an exact span, not as the way in.
 */
const WhenPanel = ({
    draft,
    setDraft,
    todayKey,
}: {
    draft: RecordFilters;
    setDraft: (filters: RecordFilters) => void;
    todayKey: string;
}) => {
    const [month, setMonth] = useState(() => (draft.from ?? todayKey).slice(0, 7));
    const grid = useMemo(() => monthGrid(month), [month]);

    return (
        <>
            <div className="my-[9px] mb-3 flex flex-wrap gap-[6px]">
                {quickRanges(todayKey).map((range) => {
                    const on = range.from ? draft.quick === range.label : !draft.from && !draft.to;
                    return (
                        <button
                            key={range.label}
                            type="button"
                            aria-pressed={on}
                            onClick={() =>
                                setDraft({
                                    ...draft,
                                    from: range.from,
                                    to: range.to,
                                    quick: range.from ? range.label : undefined,
                                })
                            }
                            className={`rounded-full border px-[11px] py-[5px] text-[12.5px] font-semibold ${
                                on
                                    ? "border-[color:var(--primary)] bg-primary !text-white"
                                    : "border-line bg-surface !text-ink-muted"
                            }`}
                        >
                            {range.label}
                        </button>
                    );
                })}
            </div>

            <div className="grid grid-cols-2 gap-[9px]">
                {(["from", "to"] as const).map((bound) => (
                    <div key={bound}>
                        <span className="block text-[11px] font-semibold text-ink-muted">
                            {bound === "from" ? "From" : "To"}
                        </span>
                        <span
                            className={`mt-1 block rounded-[9px] border bg-surface px-[11px] py-[9px] text-[13.5px] font-[640] ${
                                draft[bound]
                                    ? "border-[color:var(--primary)] text-ink-strong"
                                    : "border-line text-faint"
                            }`}
                        >
                            {draft[bound] ? describeDay(draft[bound]!) : "Any"}
                        </span>
                    </div>
                ))}
            </div>

            <div className="mt-3 rounded-[11px] border border-line bg-surface p-[11px]">
                <div className="mb-2 flex items-center justify-between">
                    <button
                        type="button"
                        aria-label="Previous month"
                        onClick={() => setMonth(shiftMonth(month, -1))}
                        className="p-1 !text-ink-muted"
                    >
                        <ChevronLeft className="size-4" aria-hidden="true" />
                    </button>
                    <p className="text-step-13 font-bold text-ink-strong">{monthTitle(month)}</p>
                    <button
                        type="button"
                        aria-label="Next month"
                        onClick={() => setMonth(shiftMonth(month, 1))}
                        className="p-1 !text-ink-muted"
                    >
                        <ChevronRight className="size-4" aria-hidden="true" />
                    </button>
                </div>

                <div className="grid grid-cols-7 gap-[2px] text-center">
                    {/* ⚠️ Keyed by index, deliberately: two of the seven letters are "T". */}
                    {["M", "T", "W", "T", "F", "S", "S"].map((letter, index) => (
                        <span key={index} className="pb-1 text-[10px] font-bold text-ink-muted">
                            {letter}
                        </span>
                    ))}
                </div>

                <div className="grid grid-cols-7 gap-[2px] text-center">
                    {grid.map((cell) => {
                        const bound = cell.key === draft.from || cell.key === draft.to;
                        const inside =
                            Boolean(draft.from) &&
                            Boolean(draft.to) &&
                            cell.key > draft.from! &&
                            cell.key < draft.to!;
                        return (
                            <button
                                key={cell.key}
                                type="button"
                                onClick={() => setDraft(pickDay(draft, cell.key))}
                                className={`rounded-[7px] py-[6px] text-[12.5px] tabular-nums ${
                                    bound
                                        ? "bg-primary font-bold !text-white"
                                        : inside
                                          ? "bg-blue-soft !text-ink"
                                          : cell.outside
                                            ? "!text-faint"
                                            : "!text-ink"
                                }`}
                            >
                                {cell.day}
                            </button>
                        );
                    })}
                </div>
            </div>
        </>
    );
};

/**
 * A facet as a select - with a search in it and a count on every row.
 *
 * THE OPTIONS ARE THE RECORD. Nothing is authored into a list, which is why every row can carry a
 * count, and why the search here is over the reader's own vocabulary rather than over ours.
 */
const SelectPanel = ({
    facet,
    chosen,
    onChoose,
}: {
    facet: Facet;
    chosen: string | undefined;
    onChoose: (value: string | undefined) => void;
}) => {
    const [query, setQuery] = useState("");
    const needle = query.trim().toLowerCase();
    const shown = needle
        ? facet.options.filter((option) => option.label.toLowerCase().includes(needle))
        : facet.options;

    return (
        <>
            {/* ⭐ The box appears only when there is enough to scroll. Below that it is one more control
                between the reader and an answer that was already on the screen. */}
            {facet.options.length > 6 && (
                <label className="mb-1 flex items-center gap-[9px] rounded-[11px] border border-line bg-surface px-[11px] py-2 text-step-13">
                    <Search className="size-4 flex-none text-faint" aria-hidden="true" />
                    {/* 🔴 The placeholder uses the facet’s own NOUN. Built from `facet.label` it read
                        **"Find a about"** — seen in a browser 2026-08-26. A label is a column heading,
                        not a thing a reader can find one of. */}
                    <input
                        value={query}
                        onChange={(changed) => setQuery(changed.target.value)}
                        placeholder={`Find a ${facet.find ?? facet.label.toLowerCase()}`}
                        className="w-full border-0 bg-transparent p-0 text-[13px] text-ink outline-none placeholder:text-faint"
                    />
                    <span className="sr-only">Search {facet.label} options</span>
                </label>
            )}

            <button
                type="button"
                onClick={() => onChoose(undefined)}
                className={`flex w-full items-center justify-between px-[2px] py-[11px] text-left text-[14px] ${
                    chosen ? "!text-ink" : "font-[650] text-primary"
                }`}
            >
                <span>{facet.anything}</span>
            </button>

            {shown.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    onClick={() => onChoose(option.value)}
                    className={`flex w-full items-center justify-between gap-3 border-t border-line-soft px-[2px] py-[11px] text-left text-[14px] ${
                        chosen === option.value ? "font-[650] text-primary" : "!text-ink"
                    }`}
                >
                    <span className="truncate">{option.label}</span>
                    <b className={`${SUB_LABEL} flex-none`}>{option.count}</b>
                </button>
            ))}

            {shown.length === 0 && (
                <p className="px-[2px] py-3 text-step-13 text-ink-muted">
                    Nothing in your record matches “{query.trim()}”.
                </p>
            )}

            <p className="mt-[11px] text-step-12 leading-base text-ink-muted">
                Options come from your own record.
            </p>
        </>
    );
};

export default RecordFilterSheet;
