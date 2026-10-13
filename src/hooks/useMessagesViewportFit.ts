import { useCallback, useEffect, useRef } from 'react';

/**
 * HOW MUCH VIEWPORT IS LEFT FOR THIS ELEMENT, published as `--ak-messages-top`.
 *
 * A Messages page is a column that must end at the bottom of the window: the thread scrolls inside it
 * and the composer is pinned under that. To do that in CSS the column needs a real height, and the only
 * honest one is the viewport minus whatever sits above it - which is not a constant. The patient portal
 * alone puts a practice header, an action row, a dismissible consent banner and a breadcrumb up there,
 * and each of those changes height on its own.
 *
 * IT IS MEASURED, NOT SUMMED. Adding up the known pieces gives a number that is right until somebody
 * adds a piece - and wrong silently, because a too-tall column has no scrollbar of its own to give it
 * away; the part that falls off the bottom is simply gone. Reading the element's own position cannot go
 * out of date that way.
 *
 * A RESIZE OBSERVER ON THE ELEMENT IS NOT ENOUGH. What moves this element is the chrome ABOVE it
 * changing height, which leaves its own box exactly the same size - so the body is observed too, and
 * that is the arm that catches a banner being dismissed.
 */
export const useMessagesViewportFit = <T extends HTMLElement>() => {
    const ref = useRef<T | null>(null);

    const measure = useCallback(() => {
        const node = ref.current;
        if (!node) return;

        // Rounded up: a fractional pixel left over renders as a hairline of the page showing under a
        // composer that is supposed to sit on the window's edge.
        const top = Math.ceil(node.getBoundingClientRect().top);
        node.style.setProperty('--ak-messages-top', `${Math.max(top, 0)}px`);

        /**
         * WHAT IS ABOVE IS NOT THE WHOLE STORY. Sizing to `100dvh - top` makes this column end exactly
         * at the bottom of the window - and anything the shell puts BELOW it then pushes the document
         * past the window, which is a body scrollbar on a screen where everything already fits. Here
         * that is the shell's own bottom padding: a few pixels, and enough to scroll.
         *
         * Rather than name that padding - the same mistake as the hard-coded 100px this hook replaced -
         * the leftover is measured as whatever the document still overflows by, and taken off too. It is
         * read a frame later so the height above has landed first, and it converges immediately, because
         * removing the overflow does not move `top`.
         */
        // A SINGLE CORRECTION IS NOT ALWAYS ENOUGH, and the leftover is small enough to be invisible
        // in a measurement while still drawing a scrollbar. Sub-pixel borders round to a zero overflow
        // that the browser still scrolls, and content settling after the first frame can reintroduce
        // one. So it settles: correct, look again, correct again, up to a small bound - and take one
        // extra pixel, which nobody can see and which no rounding can eat.
        let passes = 0;
        const settle = () => {
            const current = ref.current;
            if (!current) return;
            const doc = document.documentElement;
            const overflow = Math.ceil(doc.scrollHeight - doc.clientHeight);
            if (overflow > 0 && passes < 3) {
                passes += 1;
                const already = parseFloat(current.style.getPropertyValue('--ak-messages-top')) || top;
                current.style.setProperty('--ak-messages-top', `${Math.max(already + overflow + 1, 0)}px`);
                requestAnimationFrame(settle);
            }
        };
        requestAnimationFrame(settle);
    }, []);

    useEffect(() => {
        measure();
        const onResize = () => measure();
        window.addEventListener('resize', onResize);

        // `ResizeObserver` is absent in some test environments; the listener above still carries the
        // common case, so a missing observer degrades rather than throwing.
        const Observer = typeof ResizeObserver === 'undefined' ? null : ResizeObserver;
        const observer = Observer ? new Observer(() => measure()) : null;
        if (observer && ref.current) observer.observe(ref.current);
        if (observer) observer.observe(document.body);

        return () => {
            window.removeEventListener('resize', onResize);
            observer?.disconnect();
        };
    }, [measure]);

    return ref;
};
