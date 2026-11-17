import { useSyncExternalStore } from "react";

/** The front desk handing a patient's conversation to a member of staff. Staff-only; the patient never sees it. */
export interface StaffPass {
  practitionerId: string;
  passedByAccountId: string;
  passedAt: string;
}

export interface ThreadPassFacts {
  /** Who the desk passed this conversation to; listed for the desk only. */
  staffPasses: StaffPass[];
  /** Set when this conversation was passed to the viewer, who may read it and not write in it. */
  passedToYou?: StaffPass;
}

const NONE: ThreadPassFacts = { staffPasses: [] };
let facts = new Map<string, ThreadPassFacts>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

const isStaffPass = (value: unknown): value is StaffPass => {
  const pass = value as Partial<StaffPass> | null;
  return typeof pass?.practitionerId === "string" && typeof pass.passedByAccountId === "string" && typeof pass.passedAt === "string";
};

const factsOf = (thread: { staffPasses?: unknown; passedToYou?: unknown }): ThreadPassFacts => ({
  staffPasses: Array.isArray(thread.staffPasses) ? thread.staffPasses.filter(isStaffPass) : [],
  ...(isStaffPass(thread.passedToYou) ? { passedToYou: thread.passedToYou } : {}),
});

/** Replaces what is known from one whole thread listing, so a pass from an earlier viewer never lingers. */
export const recordListedThreadPasses = (threads: { threadId?: unknown; staffPasses?: unknown; passedToYou?: unknown }[]): void => {
  const next = new Map<string, ThreadPassFacts>();
  for (const thread of threads) {
    if (typeof thread.threadId !== "string") continue;
    const found = factsOf(thread);
    if (found.staffPasses.length > 0 || found.passedToYou) next.set(thread.threadId, found);
  }
  facts = next;
  changed();
};

export const recordThreadPasses = (threadId: string, staffPasses: unknown): void => {
  facts = new Map(facts);
  facts.set(threadId, { ...(facts.get(threadId) ?? NONE), staffPasses: factsOf({ staffPasses }).staffPasses });
  changed();
};

export const threadPassFacts = (threadId: string | undefined): ThreadPassFacts =>
  (threadId && facts.get(threadId)) || NONE;

export const useThreadPassFacts = (threadId: string | undefined): ThreadPassFacts =>
  useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => threadPassFacts(threadId),
  );
