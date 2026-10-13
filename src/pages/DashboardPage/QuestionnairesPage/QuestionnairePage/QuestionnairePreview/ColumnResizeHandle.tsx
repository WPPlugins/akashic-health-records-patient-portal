import React, { useState } from 'react';
import { COLUMN_SPAN_LABELS, ColumnSpan, nearestColumnSpan } from '../../../../../utils/questionnaireLayout';
import './ColumnResizeHandle.css';

interface ColumnResizeHandleProps {
    span: ColumnSpan;
    onCommit: (span: ColumnSpan) => void;
}

// Drag the right edge of a field to change its width. Snaps to the author-selectable span set
// rather than free pixels: arbitrary widths cannot survive the 640px responsive collapse and make
// an exact 1/3 impossible to hit. Commits ONCE on release -- committing per pointermove would
// rewrite form state dozens of times a second.
const ColumnResizeHandle = ({ span, onCommit }: ColumnResizeHandleProps) => {
    const [dragSpan, setDragSpan] = useState<ColumnSpan | null>(null);

    const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        // Stop the click from selecting/dragging the underlying field.
        event.preventDefault();
        event.stopPropagation();

        const handle = event.currentTarget;
        const column = handle.parentElement;
        const row = column?.closest('.ahr-q-row') as HTMLElement | null;

        if (!column || !row) {
            return;
        }

        const rowWidth = row.getBoundingClientRect().width;
        const columnLeft = column.getBoundingClientRect().left;

        if (rowWidth === 0) {
            return;
        }

        let latest: ColumnSpan = span;

        const onMove = (moveEvent: PointerEvent) => {
            latest = nearestColumnSpan((moveEvent.clientX - columnLeft) / rowWidth);
            setDragSpan(latest);
        };

        const onUp = () => {
            // Clean up listeners and state unconditionally before releasing pointer capture,
            // so a throw cannot abort cleanup.
            handle.removeEventListener('pointermove', onMove);
            handle.removeEventListener('pointerup', onUp);
            handle.removeEventListener('pointercancel', onUp);
            setDragSpan(null);

            // releasePointerCapture can throw NotFoundError on pointercancel (the pointer is
            // already gone). Wrap it so this cannot abort cleanup above.
            try {
                handle.releasePointerCapture(event.pointerId);
            } catch {
                // Pointer already released; nothing to clean up.
            }

            if (latest !== span) {
                onCommit(latest);
            }
        };

        handle.setPointerCapture(event.pointerId);
        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
    };

    return (
        <div
            className={`ahr-q-resize-handle${dragSpan !== null ? ' is-dragging' : ''}`}
            onPointerDown={handlePointerDown}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize field width"
        >
            {dragSpan !== null && (
                <span className="ahr-q-resize-badge">{COLUMN_SPAN_LABELS[dragSpan]}</span>
            )}
        </div>
    );
};

export default ColumnResizeHandle;
