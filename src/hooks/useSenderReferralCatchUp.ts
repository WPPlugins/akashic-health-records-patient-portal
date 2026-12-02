import { useCallback, useEffect, useRef } from "react";
import { viewerEpoch } from "../utils/writeThroughHold";
import { CLAIM_ARRIVAL_DEADLINE_MS } from "./useClaimedReferralArrival";
import type { QueueRefresh } from "./useReferralQueue";

const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 40_000, 60_000, 90_000];

/** Catch up the outbound queue after a notice or reconnect. */
export const useSenderReferralCatchUp = (
  scope: string | undefined,
  pending: boolean,
  refresh: () => Promise<QueueRefresh>,
) => {
  const viewer = viewerEpoch();
  const current = useRef({ scope, pending });
  current.current = { scope, pending };
  const active = useRef<{ stop: () => void; placement: boolean }>();

  useEffect(() => () => active.current?.stop(), [scope, viewer]);

  return useCallback((placed = false) => {
    if (!scope || current.current.scope !== scope || viewerEpoch() !== viewer) return;
    if (!placed && !current.current.pending) return;
    // A placement can arrive on an empty queue. Because the notice has no order ID, seeing a new row
    // does not prove that every placement in this window reached the index.
    const placement = placed || active.current?.placement === true;
    active.current?.stop();
    const deadline = Date.now() + CLAIM_ARRIVAL_DEADLINE_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let nextDelay = 0;
    const stop = () => {
      clearTimeout(timer);
      if (active.current?.stop === stop) active.current = undefined;
    };
    active.current = { stop, placement };

    const read = async () => {
      if (active.current?.stop !== stop || current.current.scope !== scope ||
          viewerEpoch() !== viewer || (!placement && !current.current.pending) || Date.now() >= deadline) {
        stop();
        return;
      }
      const outcome = await refresh();
      if (active.current?.stop !== stop) return;
      const delay = RETRY_DELAYS_MS[nextDelay++];
      if (outcome === "refused" || delay === undefined || Date.now() + delay >= deadline) {
        stop();
        return;
      }
      timer = setTimeout(() => void read(), delay);
    };
    void read();
  }, [refresh, scope, viewer]);
};
