import React from 'react';
import { Inbox } from 'lucide-react';
import type { OwedWork, OwedWorkRow } from './owedWork';

/**
 * "Waiting on you" -. The practitioner's owed work, above the day.
 *
 * A CARD THAT GROWS DOWNWARD, not a band across the top. The band was drawn first and rejected:
 * Spencer, *"we end up with that big empty space that makes the view seem lop-sided"* - with a single row
 * it left a hole the width of the screen and pushed the patient panel down for everyone. One row or four,
 * this layout holds.
 *
 * It takes its rows as a PROP and reaches for nothing. The view toggle cannot filter what the component
 * never sees (design §4.2 - a nurse practitioner in "Rooming patients" must not have their own unfinished
 * note hidden by a view setting), and the derivation stays unit-testable without mounting anything.
 */

interface Props {
    work: OwedWork;
    /** Which row's list is open in the borrowed panel, so the row can say it is the one showing. */
    openRowId?: OwedWorkRow['id'];
    onOpenRow: (id: OwedWorkRow['id']) => void;
    /**
 * §6 - ONE LINE at portrait width. **This is the only place the card changes shape.**
 *
 * At 44px rows the full card costs three patients' worth of the visible day, and the day is what a
 * portrait tablet has least room for. It does not vanish: hiding owed work to make room for today
 * inverts the thing the card exists to fix.
 */
    compact?: boolean;
}

export const WaitingOnYouCard: React.FC<Props> = ({ work, openRowId, onOpenRow, compact = false }) => {
    // Nothing rendered until we know. NOT an all-clear: "Nothing waiting on you" over a list that has
    // not arrived is an assertion nobody measured, and this card's whole job is to be believed.
    //
    // A SOURCE THAT COULD NOT BE READ IS NOT "not yet", and conflating them is how this card vanished
    // off a practitioner's screen entirely: one of its three sources was unreachable, so it waited for
    // an answer that was never coming and rendered nothing at all. An unreadable source renders the
    // card and is NAMED on it - the reader learns their list is incomplete, which is the one thing they
    // can act on.
    // A refusal that blocks the all-clear leaves the list unchecked, so it reads as incomplete too.
    const incomplete = work.unreadable.length > 0 || work.partial.length > 0 || (work.refused.length > 0 && !work.nothingOwed);
    if (work.rows.length === 0 && !work.nothingOwed && !incomplete) return null;

    if (compact) {
        const total = work.rows.reduce((sum, row) => sum + row.count, 0);
        // The DEADLINE survives the collapse and the labels do not. Everything else on this card can be
        // re-read by opening it; the sentence with a destroy-by date is the one that cannot wait.
        const withDeadline = work.rows.find((row) => row.detail);
        const deadline = withDeadline?.detail;
        const deadlineShort = withDeadline?.detailShort;

        /*
 * - THIS RENDERS IN A 64px RAIL, AND THE PREVIOUS LAYOUT DID THE OPPOSITE OF WHAT THE
 * COMMENT ABOVE PROMISES. Measured at container 743: `Waiting on you` came out **49 × 40px against
 * a 20px line-height** - two lines, wrapping as *"Waiting" / "on you"* - while the deadline sat
 * behind `ml-auto truncate` in whatever was left of ~40px of content box, which was nothing. The
 * label was kept and the deadline was lost, exactly backwards.
 *
 * SO IT NOW MATCHES THE RAIL IT LIVES IN rather than inventing a third idiom. The collapsed
 * `EncounterQueue` directly beneath is a vertical stack of dot-over-count with every label carried
 * in `title` (EncounterQueue.tsx:125-143). This is that, plus the one thing the queue has no reason
 * to carry: a destroy-by date.
 *
 * Do not "restore" the visible label. 64px minus this padding is ~48px of content; the label is
 * ~90px at 14px, so it cannot be un-wrapped, only shrunk to something a clinician cannot read at
 * arm's length on a tablet. It is not lost - it is the button's accessible NAME, so a screen reader
 * and a hover both still get the whole sentence, deadline included.
 */
        // AT LEAST, WHEN PART OF IT COULD NOT BE READ. The rail has room for one number and no room to
        // explain it, so the number has to carry its own honesty: a bare "0" here, with a source
        // unreachable, is the all-clear said quietly - and it is the same false zero the expanded card
        // refuses to print in words.
        const spoken = work.nothingOwed
            ? 'Nothing waiting on you'
            : work.unreadable.length > 0
                ? `At least ${total} waiting on you — ${work.unreadable.join(' and ')} could not be checked`
                : work.partial.length > 0
                ? `At least ${total} waiting on you — ${work.partial.join(' and ')} could only be partly checked`
                : incomplete
                ? `At least ${total} waiting on you`
                : `${total} waiting on you${deadline ? ` — ${deadline}` : ''}`;

        // The rail has no room for the notice, so the refusal travels in the sentence the button already speaks.
        const said = work.refused.length > 0 ? spoken + '. Your role does not include ' + work.refused.join(' or ') + '.' : spoken;
        // Kept focusable when only a refusal is left, so hover and a screen reader can still reach why.
        const closed = work.nothingOwed && work.refused.length === 0;

        return (
            <button
                type="button"
                // Opens only a list that has something in it; with no rows the sentence is all there is to read.
                onClick={() => { if (work.rows[0]) onOpenRow(work.rows[0].id); }}
                disabled={closed}
                aria-disabled={work.rows.length === 0 || undefined}
                title={said}
                aria-label={said}
                className="ak-card mb-4 flex min-h-[44px] w-full flex-col items-center justify-center gap-0.5 disabled:cursor-default aria-disabled:cursor-default"
            >
                {/* ⛔ `aria-hidden`: the button already says the whole sentence, and an icon that names
                    itself again makes a screen reader read the control twice. */}
                <Inbox aria-hidden className="h-4 w-4 shrink-0 text-ink-muted" />
                <span className="ak-row__name tabular-nums">
                    {work.nothingOwed ? 0 : total}
                    {incomplete && '+'}
                </span>
                {deadlineShort && (
                    <span className="ak-row__state ak-row__state--warn">
                        {deadlineShort}
                    </span>
                )}
            </button>
        );
    }

    return (
        <section className="ak-card ak-card--panel ak-clinday__owed mb-4" aria-labelledby="waiting-on-you-title">
            <h2 id="waiting-on-you-title" className="ak-section-title">Waiting on you</h2>

            {/* NAMED, NEVER COUNTED. "One source unavailable" tells a clinician nothing they can use;
                the name of the list tells them exactly which part of their day they cannot see. */}
            {work.unreadable.length > 0 && (
                <p className="ak-notice ak-notice--sm mt-2">
                    {work.unreadable.join(' and ')} could not be checked just now, so this list may not
                    be complete.
                </p>
            )}
            {work.refused.length > 0 && (
                <p className="ak-notice ak-notice--sm mt-2">Your role does not include {work.refused.join(' or ')}.</p>
            )}
            {work.partial.length > 0 && (
                <p className="ak-notice ak-notice--sm mt-2">
                    {work.partial.join(' and ')} could only be partly checked, so this list is incomplete and
                    more may be waiting on you.
                </p>
            )}

            {work.nothingOwed ? (
                // A STATED all-clear, never an absent card. Absence reads as "not built yet"; this reads
                // as "we looked" - design §4.1.
                <p className="ak-card__meta">Nothing waiting on you.</p>
            ) : work.rows.length === 0 ? null : (
                <ul className="mt-1">
                    {work.rows.map((row) => (
                        <li key={row.id}>
                            {/* 🔑 A BUTTON, and every row opens something; `min-h-[44px]` is the tablet
                                touch floor this workspace is designed for. */}
                            <button
                                type="button"
                                onClick={() => onOpenRow(row.id)}
                                aria-current={openRowId === row.id ? 'true' : undefined}
                                className={`ak-row w-full min-h-[44px] flex-wrap text-left${openRowId === row.id ? ' ak-card--on' : ''}`}
                            >
                                <span className="ak-row__name"><span className="tabular-nums">{row.count}</span> {row.label}</span>
                                {/* ⭐ THE SENTENCE THAT LETS THE TOAST GO. Only the recording draft
                                    has a deadline, and at expiry the draft AND the audio it came
                                    from are both already gone — the one line here with a cost. */}
                                {row.detail && (
                                    <span className="ak-row__state ak-row__state--warn basis-full text-left">{row.detail}</span>
                                )}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default WaitingOnYouCard;
