import type { Appointment } from 'fhir/r4';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { keepsKnownBooking, type DayBooking } from '../utils/liveDayEvents';
import { compareVersions, holdAppointmentBroadcast } from '../utils/writeThroughHold';
import { useListOwner } from './useListOwner';

/** Orders broadcasts before publishing the row or updating the shared search hold. */
export function useAppointmentBroadcastOrder(appointments: readonly Appointment[] | undefined, scope: string | undefined) {
    const { owner, live } = useListOwner(scope);
    const broadcasts = useMemo(() => new Map<string, DayBooking>(), [owner]);
    const shown = useRef({ owner, appointments });
    useLayoutEffect(() => {
        if (shown.current.appointments !== appointments) shown.current = { owner, appointments };
    }, [owner, appointments]);

    return useCallback((appointment: Appointment, removed: boolean) => {
        const id = appointment.id;
        if (!id || !live(owner)) return;

        const known = broadcasts.get(id);
        if (known && keepsKnownBooking(known, appointment, removed)) return;
        // A repeated delete with no newer revision must not replace the removal's revision.
        if (removed && known?.removed && compareVersions(appointment, known.item) !== 1) return;
        const displayed = shown.current.owner === owner
            ? shown.current.appointments?.find((item) => item.id === id)
            : undefined;
        if (displayed && keepsKnownBooking({ item: displayed, removed: false }, appointment, removed)) return;
        if (!holdAppointmentBroadcast(appointment, removed)) return;

        const { status, meta } = appointment;
        broadcasts.set(id, {
            item: {
                resourceType: 'Appointment', id, status, participant: [],
                meta: { versionId: meta?.versionId, lastUpdated: meta?.lastUpdated },
            },
            removed,
        });
        return true;
    }, [broadcasts, live, owner]);
}
