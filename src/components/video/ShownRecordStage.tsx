import type { ShownItemSummary } from './shareableRecordItem';

const captionDay = (when?: string) => (when && !Number.isNaN(new Date(when).getTime())
    ? new Date(when).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    : undefined);

/**
 * The item itself, where the picture was; the banner above says who is showing it. On a phone the
 * banner alone names it: a caption across a 390px item covers part of what it describes.
 */
export const ShownRecordStage = ({ summary, captioned = true }: { summary: ShownItemSummary; captioned?: boolean }) => {
    const caption = [summary.title, captionDay(summary.when)].filter(Boolean).join(' \u00b7 ');
    return (
        <figure
            data-testid="shown-record-stage"
            className="relative m-0 flex h-full w-full items-center justify-center overflow-hidden rounded-lg bg-paper p-6"
        >
            {/* Spans, not paragraphs: index.css pins paragraph colour, which is unreadable on this ground. */}
            <span className="max-h-full overflow-y-auto whitespace-pre-line text-center text-base text-ink">
                {summary.detail || summary.title}
                {summary.changedHere && <span className="block text-sm" data-testid="shown-stage-changed-here">{summary.changedHere}</span>}
            </span>
            {captioned && (
                <figcaption className="absolute bottom-3 left-3 rounded bg-black/60 px-2 py-1 text-xs font-semibold text-ink">
                    {caption}
                </figcaption>
            )}
        </figure>
    );
};

export default ShownRecordStage;
