import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import type { Appointment } from 'fhir/r4';
import { toast } from 'sonner';
import { environment } from '../../../environments/environment';
import { useIsPhoneWidth } from '../../../hooks/useIsPhoneWidth';
import { useAuthServiceContext, useHttpService } from '../../../services';
import { stackSessionStorage } from '../../../utils/stackScopedStorage';
import { lateToastAppointments } from './frontDeskDay';
import { LATE_LADDER_MINUTES } from './frontDeskQueues';

export type LateAppointment = ReturnType<typeof lateToastAppointments>[number];

// The desktop board reserves space for the visible Sonner stack.
const SONNER_VISIBLE_TOASTS = 3;
const DISMISSED_KEY = 'ahr-desk-late-dismissed';

// A dismissed notice returns only at the next step of the ladder, or when the visit moves to a new start.
const lateStep = (minutes: number) =>
  minutes >= LATE_LADDER_MINUTES.overdue ? 'overdue' : minutes >= LATE_LADDER_MINUTES.escalation ? 'escalation' : 'warning';
const dismissalKey = ({ id, appointment, elapsedMinutes }: LateAppointment) =>
  `${id}:${appointment.start ?? ''}:${lateStep(elapsedMinutes)}`;

// Saved on the server per staff member and practice, with a copy for the tab. Notices wait for the first
// server answer so a card dismissed elsewhere does not flash; if that read fails or is slow they show as usual.
const DISMISSALS_URL = `${environment.apiUrl}/my-late-notice-dismissals`;
type ServerDismissal = { appointmentId?: unknown; start?: unknown; step?: unknown };
const FIRST_READ_WAIT_MS = 5_000;

const readDismissed = (storageKey: string): ReadonlySet<string> => {
  try {
    const saved: unknown = JSON.parse(stackSessionStorage.getItem(storageKey) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter((key): key is string => typeof key === 'string') : []);
  } catch {
    return new Set();
  }
};
const saveDismissed = (storageKey: string, dismissed: ReadonlySet<string>) => {
  try {
    stackSessionStorage.setItem(storageKey, JSON.stringify([...dismissed]));
  } catch {
    // Without storage the dismissal still holds while the desk stays open.
  }
};

export const useDeskLateAppointmentNotices = (
  appointments: readonly Appointment[],
  now: number,
  inVisit: ReadonlySet<string>,
  renderNotice: (entry: LateAppointment, dismiss: () => void) => ReactElement,
  // While a desk form is open the floating notices step aside so they do not cover it.
  paused = false,
  checkInsInProgress?: ReadonlySet<string>,
) => {
  const isPhone = useIsPhoneWidth();
  const { get, post } = useHttpService();
  const { currentUser, wpOrganization } = useAuthServiceContext();
  const organizationId = wpOrganization?.current?.id;
  const storageKey = `${DISMISSED_KEY}:${currentUser?.fhir?.id ?? ''}:${organizationId ?? ''}`;
  const [dismissed, setDismissed] = useState(() => readDismissed(storageKey));
  const [readFor, setReadFor] = useState<string | null>(null);
  const ready = !organizationId || readFor === storageKey;
  const activeToasts = useRef(new Set<string>());

  useEffect(() => {
    setDismissed(readDismissed(storageKey));
    if (!organizationId) return;
    let current = true;
    let reading = false;
    // A return while a read is out may follow a dismissal that read missed: it gets one read after.
    let readAgain = false;
    const waited = setTimeout(() => { if (current) setReadFor(storageKey); }, FIRST_READ_WAIT_MS);
    const readSaved = () => {
      if (reading) {
        readAgain = true;
        return;
      }
      reading = true;
      get<{ dismissals?: ServerDismissal[] }>(DISMISSALS_URL, { organizationId })
        .then((answer) => {
          if (!current) return;
          setReadFor(storageKey);
          if (!Array.isArray(answer?.dismissals)) return;
          const saved = answer.dismissals.flatMap(({ appointmentId, start, step }) =>
            typeof appointmentId === 'string' && typeof start === 'string' && typeof step === 'string'
              ? [`${appointmentId}:${start}:${step}`] : []);
          setDismissed((previous) => {
            const next = new Set([...previous, ...saved]);
            saveDismissed(storageKey, next);
            return next;
          });
        })
        .catch((error) => {
          console.error('Could not load dismissed late notices', error);
          if (current) setReadFor(storageKey);
        })
        .finally(() => {
          reading = false;
          if (!readAgain || !current) return;
          readAgain = false;
          readSaved();
        });
    };
    // A card dismissed at another desk is read again when this desk is looked at, not on a timer. Focus and
    // visibility both report one return, so only the first after leaving reads; the desk may open unfocused.
    let away = true;
    const onLeave = () => { away = true; };
    const onReturn = () => {
      if (document.visibilityState !== 'visible') {
        away = true;
        return;
      }
      if (!away) return;
      away = false;
      readSaved();
    };
    readSaved();
    window.addEventListener('blur', onLeave);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      current = false;
      clearTimeout(waited);
      window.removeEventListener('blur', onLeave);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [get, organizationId, storageKey]);
  const late = useMemo(() => !ready ? [] : lateToastAppointments(appointments, now, LATE_LADDER_MINUTES.warning, inVisit)
    .filter((entry) => !checkInsInProgress?.has(entry.id) && !dismissed.has(dismissalKey(entry))),
  [appointments, now, inVisit, checkInsInProgress, dismissed, ready]);

  const render = useCallback((entry: LateAppointment) =>
    renderNotice(entry, () => {
      setDismissed((previous) => {
        const next = new Set(previous).add(dismissalKey(entry));
        saveDismissed(storageKey, next);
        return next;
      });
      const { start } = entry.appointment;
      if (!organizationId || !start) return;
      // The card is already gone here; a failed save only means it can return on another device.
      post(DISMISSALS_URL, { appointmentId: entry.id, start, step: lateStep(entry.elapsedMinutes) }, { organizationId })
        .catch((error) => console.error('Could not save a dismissed late notice', error));
    }), [organizationId, post, renderNotice, storageKey]);

  useEffect(() => {
    const next = new Set<string>();
    for (const entry of isPhone || paused ? [] : late) {
      const id = `receptionist-late-appointment-${entry.id}`;
      next.add(id);
      // Not swipeable: nothing records a swipe, so the next clock tick would bring the notice back.
      toast.custom(() => render(entry), { id, duration: Infinity, position: 'bottom-right', dismissible: false });
    }
    for (const id of activeToasts.current) {
      if (!next.has(id)) toast.dismiss(id);
    }
    activeToasts.current = next;
  }, [isPhone, late, paused, render]);

  useEffect(() => () => {
    for (const id of activeToasts.current) toast.dismiss(id);
    activeToasts.current.clear();
  }, []);

  return {
    notices: isPhone ? late.map(render) : [],
    toastCount: isPhone || paused ? 0 : Math.min(late.length, SONNER_VISIBLE_TOASTS),
  };
};
