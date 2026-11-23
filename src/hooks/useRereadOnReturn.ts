import { useEffect, useRef } from "react";

// Coming back raises both a visibility change and a focus; reads closer together than this count once.
const RETURN_COALESCE_MS = 1000;

/** Calls `reread` when the person comes back to this page, as after answering something on another site. */
export const useRereadOnReturn = (reread: () => void, enabled = true): void => {
  const latest = useRef(reread);
  latest.current = reread;

  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < RETURN_COALESCE_MS) return;
      last = now;
      latest.current();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [enabled]);
};

// Raised when a practice stops waiting on the patient, so the list of their practices can be read again.
export const PRACTICES_CHANGED_EVENT = "akashic:practices-changed";
// The practices that stopped waiting on the patient, and the viewer they were read for.
export type PracticesChanged = { ids: string[]; scope: string };
