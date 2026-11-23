import { useCallback, useEffect, useRef, useState } from "react";
import { useRereadOnReturn } from "./useRereadOnReturn";
import type { QueueRefresh, ReferralQueueRow } from "./useReferralQueue";
import { CLAIM_ARRIVAL_DEADLINE_MS, CLAIM_ARRIVAL_POLL_MS } from "./useClaimedReferralArrival";

/**
 * After a return, how long until each further read. The queue is a search whose index lists a claim minutes
 * after it is made, so a page that missed another tab's claim reads at once and then on the same bounded cadence
 * as a known claim's wait (every 10 s, for at most 5 minutes) until something new is listed.
 */
export const RETURN_CATCH_UP_DELAYS_MS: readonly number[] = Array.from(
  { length: Math.floor(CLAIM_ARRIVAL_DEADLINE_MS / CLAIM_ARRIVAL_POLL_MS) },
  () => CLAIM_ARRIVAL_POLL_MS,
);
/** The whole catch-up, measured from the return: slow or unanswered reads do not stretch it. */
export const RETURN_CATCH_UP_MS = RETURN_CATCH_UP_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);

const listOf = (rows: ReferralQueueRow[]) => rows.map((row) => `${row.taskId ?? ""}|${row.orderId ?? ""}|${row.state ?? ""}`).sort().join(",");

/**
 * Re-reads the queue when the person comes back to the page, and keeps catching up for a bounded while. One
 * schedule at a time: a return while it runs reads once more but starts no second schedule. A refusal, a new
 * practice or viewer, or the page going away ends it. When every check failed it says so, with a way to check again.
 */
export const useQueueCatchUpOnReturn = ({
  rows, refresh, scope, enabled, waiting, onCheck,
}: {
  rows: ReferralQueueRow[];
  /** A known claim is already being waited for on its own schedule; a return then reads once and adds none. */
  waiting: boolean;
  refresh: () => Promise<QueueRefresh>;
  scope: string | undefined;
  enabled: boolean;
  /** Called as a catch-up begins, so what is read alongside the queue is read again too. */
  onCheck?: () => void;
}) => {
  const [failed, setFailed] = useState(false);
  const generation = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const ends = useRef<ReturnType<typeof setTimeout>>();
  const endsAt = useRef(0);
  const running = useRef(false);
  const anyRead = useRef(false);
  const startedWith = useRef("");
  const listed = useRef(listOf(rows));
  listed.current = listOf(rows);

  const stop = useCallback(() => {
    generation.current += 1;
    clearTimeout(timer.current);
    clearTimeout(ends.current);
    timer.current = undefined;
    ends.current = undefined;
    running.current = false;
  }, []);

  // The allowance is over: whatever is still being asked is no longer waited for, and it says so if nothing answered.
  const finish = useCallback(() => {
    stop();
    setFailed(!anyRead.current);
  }, [stop]);

  const check = useCallback(() => {
    const asked = generation.current;
    void refresh().then((outcome) => {
      if (asked !== generation.current) return;
      if (outcome === "read") anyRead.current = true;
      if (outcome === "refused") {
        stop();
        return;
      }
      const left = endsAt.current - Date.now();
      if (left <= 0) {
        finish();
        return;
      }
      timer.current = setTimeout(() => { timer.current = undefined; check(); }, Math.min(CLAIM_ARRIVAL_POLL_MS, left));
    });
  }, [refresh, stop, finish]);

  const start = useCallback(() => {
    onCheck?.();
    if (running.current || waiting) {
      // Already catching up, or already waiting for a known claim: this return reads once and adds no schedule.
      void refresh();
      return;
    }
    running.current = true;
    anyRead.current = false;
    endsAt.current = Date.now() + RETURN_CATCH_UP_MS;
    ends.current = setTimeout(finish, RETURN_CATCH_UP_MS);
    startedWith.current = listed.current;
    setFailed(false);
    check();
  }, [check, finish, onCheck, refresh, waiting]);

  // Something new is listed: there is nothing left to catch up on.
  useEffect(() => {
    if (running.current && listed.current !== startedWith.current) stop();
  }, [rows, stop]);

  // A new practice or viewer, a closed queue, or the page going away ends it, and its failure is not carried over.
  useEffect(() => {
    if (!enabled) stop();
    return () => {
      stop();
      setFailed(false);
    };
  }, [scope, enabled, stop]);

  useRereadOnReturn(start, enabled && !!scope);

  return { failed, checkAgain: start };
};
