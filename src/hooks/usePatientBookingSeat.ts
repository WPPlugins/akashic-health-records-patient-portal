import { useEffect, useState } from 'react';
import { environment } from '../environments/environment';
import { useHttpService } from '../services/HttpService';
import type { SeatStanding } from '../utils/seatStanding';
import { viewerEpoch } from '../utils/writeThroughHold';

const UNKNOWN: SeatStanding = { standing: 'unknown' };

/** A patient picker reads its booking practice's current seat decision, including an away practice. */
export const usePatientBookingSeat = (organizationId: string | undefined, enabled: boolean): SeatStanding | null => {
  const { get } = useHttpService();
  const [answer, setAnswer] = useState<{ organizationId: string; epoch: number; seat: SeatStanding } | null>(null);

  useEffect(() => {
    if (!enabled || !organizationId) return;
    const ownerEpoch = viewerEpoch();
    let active = true;
    let sequence = 0;
    let pending: AbortController | undefined;
    // A re-read keeps the last answer for this practice until the new one arrives, so an open picker is not
    // reset mid-choice; a failed re-read still settles as unknown, and the server checks again on send.
    const refresh = () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      const mine = ++sequence;
      const admit = () => {
        if (!active || mine !== sequence || viewerEpoch() !== ownerEpoch || request.signal.aborted) {
          throw new Error('Patient booking seat read retired');
        }
      };
      void get<{ seat?: SeatStanding }>(`${environment.apiUrl}/Stripe/patient-entitlements`, {
        organizationId, signal: request.signal, admit,
      }).then((response) => {
        if (!active || mine !== sequence || viewerEpoch() !== ownerEpoch) return;
        const seat = response.seat;
        setAnswer({ organizationId, epoch: ownerEpoch, seat: seat?.standing === 'paid' || seat?.standing === 'lapsed' ? seat : UNKNOWN });
      }, () => {
        if (active && mine === sequence && viewerEpoch() === ownerEpoch) setAnswer({ organizationId, epoch: ownerEpoch, seat: UNKNOWN });
      });
    };
    const onFocus = () => refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      pending?.abort();
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, organizationId, get]);

  return enabled && organizationId && answer?.organizationId === organizationId && answer.epoch === viewerEpoch() ? answer.seat : null;
};
