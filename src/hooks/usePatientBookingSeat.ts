import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { environment } from '../environments/environment';
import { useHttpService } from '../services/HttpService';
import { isRetryableFailure } from '../utils/fetchFailureMessage';
import type { SeatStanding } from '../utils/seatStanding';
import { onViewerChange, viewerEpoch } from '../utils/writeThroughHold';

const UNKNOWN: SeatStanding = { standing: 'unknown' };
const FIRST_READ_RETRY_MS = 750;

/** A patient picker reads its booking practice's current seat decision, including an away practice. */
export const usePatientBookingSeat = (organizationId: string | undefined, enabled: boolean) => {
  const { get } = useHttpService();
  const epoch = useSyncExternalStore(onViewerChange, viewerEpoch);
  const [answer, setAnswer] = useState<{ organizationId: string; epoch: number; seat: SeatStanding } | null>(null);
  const retryRead = useRef<(() => void) | null>(null);
  const retry = useCallback(() => retryRead.current?.(), []);

  useEffect(() => {
    if (!enabled || !organizationId) return;
    let active = true;
    let pending: AbortController | undefined;
    let retryTimer: number | undefined;
    const ownsRead = () => active && viewerEpoch() === epoch;
    // Keep the last answer during a background refresh. The first read gets one quick retry so a
    // transient failure can recover while the booking form is still opening.
    const refresh = (firstRead = false, replacePending = false) => {
      if (!ownsRead() || (pending && !replacePending) || retryTimer !== undefined) return;
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const current = () => ownsRead() && pending === request && !request.signal.aborted;
      const admit = () => {
        if (!current()) throw new Error('Patient booking seat read retired');
      };
      const settle = (seat: SeatStanding, retryable: boolean) => {
        if (!current()) return;
        pending = undefined;
        if (firstRead && retryable && seat.standing === 'unknown') {
          retryTimer = window.setTimeout(() => {
            retryTimer = undefined;
            refresh();
          }, FIRST_READ_RETRY_MS);
          return;
        }
        setAnswer({ organizationId, epoch, seat });
      };
      void get<{ seat?: SeatStanding }>(`${environment.apiUrl}/Stripe/patient-entitlements`, {
        organizationId, signal: request.signal, admit,
      }).then((response) => {
        const seat = response?.seat;
        settle(seat?.standing === 'paid' || seat?.standing === 'lapsed' ? seat : UNKNOWN, true);
      }, (error: unknown) => settle(UNKNOWN, isRetryableFailure(error)));
    };
    retryRead.current = () => {
      if (!ownsRead() || retryTimer !== undefined) return;
      setAnswer(null);
      refresh(true, true);
    };
    const onFocus = () => refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh(true);
    const timer = window.setInterval(() => refresh(false, true), 30_000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      pending?.abort();
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      retryRead.current = null;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, epoch, organizationId, get]);

  const seat = enabled && organizationId && answer?.organizationId === organizationId && answer.epoch === epoch ? answer.seat : null;
  return { seat, retry };
};
