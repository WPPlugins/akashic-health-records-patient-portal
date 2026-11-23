import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { matchPath, Outlet, useLocation, useMatch, useNavigate } from "react-router-dom";

/**
 * ONE VISIT OR RESULT, OPENED BESIDE A LIST THAT NEVER GOES AWAY.
 *
 * THE STATE SURVIVES BECAUSE NOTHING DESTROYS IT, and that is the entire design. `VisitDetail` and
 * `ResultDetail` used to be SIBLINGS of the index route, so opening one unmounted `RecordStream` - and
 * every filter chip and the search term lived inside the component that went away. They are children
 * of the stream, rendered here, so the stream stays mounted whatever is open.
 *
 * THE DECK'S TWO SHAPES. "The phone makes you leave the list to read one thing. With room for two
 * panes the list stays where it was and the visit opens beside it." So from 768px this is the second
 * pane and the list keeps its column; below it this is the page, and the list is hidden rather than
 * unmounted. The phone's scroll position is kept by hand, because hiding the list shortens the page.
 *
 * IT HAS ITS OWN ADDRESS. Opening from the list pushes a URL; arriving at that URL cold mounts the
 * stream and opens this beside or instead of it. One address, two ways in, same screen.
 */

export const TWO_PANES_QUERY = "(min-width: 768px)";

const twoPanesList = () =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(TWO_PANES_QUERY)
        : undefined;

/** True where the deck draws the list and the opened event side by side. */
export const useTwoPanes = (): boolean => {
    const [two, setTwo] = useState<boolean>(() => twoPanesList()?.matches ?? false);

    useEffect(() => {
        const list = twoPanesList();
        if (!list) return undefined;
        const update = () => setTwo(list.matches);
        update();
        list.addEventListener("change", update);
        return () => list.removeEventListener("change", update);
    }, []);

    return two;
};

/** Whether a visit or a result is open, read from the address rather than from state. */
/** Whether a row's page opens in the pane beside the list; any other page leaves the stream. */
export const opensInPane = (to: string): boolean =>
    Boolean(matchPath("/dashboard/patient/visit/:visitId", to) || matchPath("/dashboard/patient/result/:resultId", to));

export const useRecordDetailOpen = (): boolean => {
    const visit = useMatch("/dashboard/patient/visit/:visitId");
    const result = useMatch("/dashboard/patient/result/:resultId");
    return Boolean(visit || result);
};

const RecordDetailOverlay = () => {
    const navigate = useNavigate();
    const location = useLocation();
    const visit = useMatch("/dashboard/patient/visit/:visitId");
    const open = useRecordDetailOpen();
    const twoPanes = useTwoPanes();
    const paneRef = useRef<HTMLElement>(null);
    const listScroll = useRef(0);

    /**
     * CLOSING POPS HISTORY WHERE THERE IS HISTORY TO POP, so the in-app control and the browser's own
     * Back do the same thing rather than fighting. A cold arrival has nothing to pop - React Router
     * stamps the first entry of a session `default` - so that one navigates to the list instead.
     */
    const close = useCallback(() => {
        if (location.key !== "default") {
            navigate(-1);
            return;
        }
        navigate("/dashboard/patient", { replace: true });
    }, [navigate, location.key]);

    // Where the phone's list was scrolled to, remembered while the list is the page.
    useEffect(() => {
        if (open || twoPanes || typeof window.matchMedia !== "function") return undefined;
        const remember = () => {
            listScroll.current = window.scrollY;
        };
        remember();
        window.addEventListener("scroll", remember, { passive: true });
        return () => window.removeEventListener("scroll", remember);
    }, [open, twoPanes]);

    // On a phone the opened event starts at its top, and closing it returns to the row it came from.
    useLayoutEffect(() => {
        if (twoPanes || typeof window.matchMedia !== "function") return;
        if (open) {
            paneRef.current?.scrollIntoView({ block: "start" });
        } else if (listScroll.current > 0) {
            window.scrollTo(0, listScroll.current);
        }
    }, [open, twoPanes, location.pathname]);

    if (!open) return null;

    return (
        <section
            ref={paneRef}
            className="ahr-rs-detail"
            aria-label={visit ? "Visit details" : "Result details"}
        >
            {/* KEYED BY THE ADDRESS. Moving from one visit or result to the next remounts everything
                under it, so nothing read for the last one - its field history, who created it - can
                answer late under the new one's heading. */}
            <Outlet key={location.pathname} context={{ close }} />
        </section>
    );
};

export default RecordDetailOverlay;
