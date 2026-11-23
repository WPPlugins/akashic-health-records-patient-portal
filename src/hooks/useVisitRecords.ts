import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Appointment, Encounter } from 'fhir/r4';
import { useEncounterServiceContext } from '../services/EncounterService';
import { appointmentPatientId } from '../utils/appointmentParticipants';
import { isSearchTruncated } from '../utils/fetchAllPagesAsBundle';
import { mayMissRecentWrite } from '../utils/recentWritesUnresolved';
import { isAsOfIncomplete } from '../utils/searchTruncation';
import { compareVersions, onViewerChange, viewerEpoch } from '../utils/writeThroughHold';
import { visitFor, visitState } from '../utils/visitState';
import type { VisitOf } from '../utils/patientAppointmentCategorization';
import { useLiveDayEvents } from './useLiveDayEvents';
import { useRereadOnReturn } from './useRereadOnReturn';

const REQUEST_STATUSES: ReadonlySet<Appointment['status']> = new Set(['proposed', 'pending', 'waitlist']);
const CHECKED_IN_OR_COMPLETED: ReadonlySet<Appointment['status']> = new Set(['arrived', 'checked-in', 'fulfilled']);
const IDS_PER_SEARCH = 40;
const NONE: ReadonlyMap<string, Encounter> = new Map();
export type VisitStatusCheck = 'checking' | 'unavailable';
const NO_CHECKS: ReadonlyMap<string, VisitStatusCheck> = new Map();

/** Bookings that may have a linked visit, grouped so one search per patient can answer them. */
const bookingsByPatient = (appointments: readonly Appointment[], now: number): Map<string, string[]> => {
    const byPatient = new Map<string, string[]>();
    for (const appointment of appointments) {
        const patientId = appointmentPatientId(appointment);
        if (!appointment.id || !patientId || REQUEST_STATUSES.has(appointment.status)) continue;
        const starts = Date.parse(appointment.start ?? '');
        // A visit can start before its scheduled time. Ending the booking may hide the earlier check-in.
        const mayHaveEarlyVisit = CHECKED_IN_OR_COMPLETED.has(appointment.status) || visitState(appointment.status) === 'ended';
        if (!(starts <= now) && !mayHaveEarlyVisit) continue;
        byPatient.set(patientId, [...(byPatient.get(patientId) ?? []), appointment.id]);
    }
    return byPatient;
};

// Only what the visit state needs: the status, the booking it names, and its version.
const visitFacts = (encounter: Encounter): Encounter => ({
    resourceType: 'Encounter', id: encounter.id, status: encounter.status, class: encounter.class,
    meta: { versionId: encounter.meta?.versionId, lastUpdated: encounter.meta?.lastUpdated },
    appointment: encounter.appointment?.map((link) => ({ reference: link.reference })),
});

/** A later copy of an encounter replaces an earlier one; an older reply never undoes a newer one. */
const keepNewer = (known: Map<string, Encounter>, encounter: Encounter) => {
    const id = encounter.id;
    if (!id || encounter.resourceType !== 'Encounter') return;
    const current = known.get(id);
    if (!current || compareVersions(encounter, current) !== -1) known.set(id, visitFacts(encounter));
};

/**
 * The linked visit record for each booking in the list, keyed by appointment id, so every screen
 * that lists bookings shows the same visit state. What it holds belongs to the viewer, acting-as subject and
 * practice that read it: a change of any of them drops it and ignores replies still on their way.
 */
export const useVisitRecordRead = (appointments: readonly Appointment[]) => {
    const { fetchVisitsForBookings } = useEncounterServiceContext();
    const fetchCurrent = useRef(fetchVisitsForBookings);
    fetchCurrent.current = fetchVisitsForBookings;
    const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
    const byPatient = bookingsByPatient(appointments, Date.now());
    const key = [...byPatient].map(([patientId, ids]) => `${patientId}:${[...ids].sort().join(',')}`).sort().join('|');
    const known = useRef({ viewer, records: new Map<string, Encounter>() });
    const [visits, setVisits] = useState<{ viewer: number; map: ReadonlyMap<string, Encounter> }>({ viewer, map: NONE });
    const [answered, setAnswered] = useState<{ token: number; viewer: number; key: string; checks: ReadonlyMap<string, VisitStatusCheck> }>();
    const groups = useMemo(() => key ? key.split('|').map((group) => {
        const [patientId, ids] = group.split(':');
        return { patientId, ids: ids.split(',') };
    }) : [], [key]);
    const ids = useMemo(() => groups.flatMap(group => group.ids), [groups]);
    const pendingChecks = useMemo(() => ids.length
        ? new Map<string, VisitStatusCheck>(ids.map(id => [id, 'checking']))
        : NO_CHECKS, [ids]);
    const run = useRef(0);

    const recordsFor = useCallback((forViewer: number) => {
        if (known.current.viewer !== forViewer) known.current = { viewer: forViewer, records: new Map() };
        return known.current.records;
    }, []);

    const publish = useCallback((forViewer: number, ids: readonly string[]) => {
        const byBooking = new Map<string, Encounter[]>();
        for (const visit of recordsFor(forViewer).values()) {
            for (const { reference } of visit.appointment ?? []) {
                if (!reference) continue;
                const linked = byBooking.get(reference);
                if (linked) linked.push(visit);
                else byBooking.set(reference, [visit]);
            }
        }
        const next = new Map<string, Encounter>();
        for (const id of ids) {
            const linked = byBooking.get(`Appointment/${id}`);
            const visit = linked && visitFor(linked, id);
            if (visit) next.set(id, visit);
        }
        setVisits({ viewer: forViewer, map: next });
    }, [recordsFor]);

    const read = useCallback(() => {
        const token = ++run.current;
        recordsFor(viewer);
        if (!key) { setVisits({ viewer, map: NONE }); return; }
        setAnswered({ token, viewer, key, checks: pendingChecks });

        const readBatch = async (patientId: string, batch: readonly string[]) => {
            const bundle = await fetchCurrent.current(patientId, batch).catch(() => undefined);
            if (token !== run.current || viewerEpoch() !== viewer) return;
            const records = recordsFor(viewer);
            for (const { resource } of bundle?.entry ?? []) {
                if (resource) keepNewer(records, resource);
            }
            publish(viewer, ids);
            const unavailable = !bundle || isSearchTruncated(bundle) || isAsOfIncomplete(bundle) || mayMissRecentWrite(bundle);
            setAnswered((current) => {
                if (current?.token !== token) return current;
                const checks = new Map(current.checks);
                for (const id of batch) {
                    if (unavailable) checks.set(id, 'unavailable');
                    else checks.delete(id);
                }
                return { ...current, checks };
            });
        };

        for (const { patientId, ids: patientIds } of groups) {
            for (let at = 0; at < patientIds.length; at += IDS_PER_SEARCH) {
                void readBatch(patientId, patientIds.slice(at, at + IDS_PER_SEARCH));
            }
        }
    }, [key, groups, ids, pendingChecks, viewer, publish, recordsFor]);

    useEffect(() => {
        read();
        return () => { run.current += 1; };
    }, [read]);
    const reread = useRef(read);
    reread.current = read;
    useLiveDayEvents((event) => {
        if (event.kind !== 'encounter' || !key || viewerEpoch() !== viewer) return;
        keepNewer(recordsFor(viewer), event.resource);
        publish(viewer, ids);
    }, () => reread.current(), Boolean(key));
    useRereadOnReturn(() => reread.current(), Boolean(key));

    const checks = answered?.viewer === viewer && answered.key === key ? answered.checks : pendingChecks;
    return { visits: visits.viewer === viewer ? visits.map : NONE, checks };
};

export const useVisitRecords = (appointments: readonly Appointment[]): ReadonlyMap<string, Encounter> =>
    useVisitRecordRead(appointments).visits;

/** The visit record status for each booking in the list, in the form the patient lists group by. */
export const useVisitLookup = (appointments: readonly Appointment[]): VisitOf => {
    const visits = useVisitRecords(appointments);
    return useCallback((appointment: Appointment) => (appointment.id ? visits.get(appointment.id)?.status : undefined), [visits]);
};
