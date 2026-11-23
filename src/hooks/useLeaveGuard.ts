import { useContext, useEffect, useRef } from "react";
import { UNSAFE_NavigationContext } from "react-router-dom";

// Sent when a page asks before leaving, so a panel open over it (the assistant) can step aside.
export const LEAVE_ASKED = "akashic:leave-asked";

type Holder = { release: () => void };
// The page holding unsaved work now; sign-out, which never passes the router, consults it.
let holder: Holder | undefined;

/** Whether a page holds work that leaving now would lose. */
export const hasUnsavedWork = (): boolean => holder !== undefined;

/** The person chose to lose the unsaved work: stop guarding, then go. */
export const abandonThen = (go: () => void) => {
  holder?.release();
  go();
};

// While `dirty`, in-app navigation, links, browser Back and closing the tab all ask first; nothing is saved for the person.
// In-app moves are held at the router's navigator, links at the click, Back by a same-address entry pushed while dirty.
export const useLeaveGuard = (dirty: boolean, ask: (proceed: () => void) => void) => {
  // Outside a router (a bare embed) only links, Back and closing the tab are held.
  const navigator = useContext(UNSAFE_NavigationContext)?.navigator;
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    if (!dirty) return;
    const stamp = `leave-${Date.now()}`;
    const here = window.location.href;
    const hereState: unknown = window.history.state;
    let left = false;
    const { push, replace } = navigator ?? {};
    const mark = () => window.history.pushState({ ...(window.history.state as object | null), akashicLeave: stamp }, "", window.location.href);
    const detach = () => {
      if (navigator && push && replace) {
        navigator.push = push;
        navigator.replace = replace;
      }
      window.removeEventListener("popstate", onPop, true);
      window.removeEventListener("beforeunload", onUnload);
      document.removeEventListener("click", onClick, true);
      if (holder === self) holder = undefined;
    };
    // The chosen way out goes without asking again, and without the browser's leave prompt.
    const leave = (go: () => void) => {
      left = true;
      detach();
      go();
    };
    const askFirst = (go: () => void) => {
      window.dispatchEvent(new Event(LEAVE_ASKED));
      askRef.current(() => leave(go));
    };
    const self: Holder = { release: () => { left = true; detach(); } };
    holder = self;
    if (navigator && push && replace) {
      navigator.push = (...args: Parameters<typeof push>) => askFirst(() => push.apply(navigator, args));
      navigator.replace = (...args: Parameters<typeof replace>) => askFirst(() => replace.apply(navigator, args));
    }
    // Heard before the router (capture), so this page and its choices stay while the person decides.
    const onPop = (event: PopStateEvent) => {
      event.stopImmediatePropagation();
      const to = window.location.href;
      if (to === here) {
        mark();
        askFirst(() => window.history.go(-2));
        return;
      }
      // A pop to another page: put this page's address back first, and keep where the person was going.
      window.history.pushState(hereState, "", here);
      mark();
      askFirst(() => { window.location.href = to; });
    };
    // A plain link to another page of the app (the assistant's support link) is held before it moves.
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
      const to = new URL(link.href, window.location.href);
      const at = window.location;
      if (to.origin !== at.origin || to.pathname !== at.pathname || to.search !== at.search || !to.hash.startsWith("#/") || to.hash === at.hash) return;
      event.preventDefault();
      askFirst(() => { window.location.href = to.href; });
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    mark();
    window.addEventListener("popstate", onPop, true);
    window.addEventListener("beforeunload", onUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      detach();
      // Saved or discarded in place: take back the entry pushed for Back, unless navigation already moved on.
      if (!left && (window.history.state as { akashicLeave?: string } | null)?.akashicLeave === stamp) window.history.back();
    };
  }, [dirty, navigator]);
};
