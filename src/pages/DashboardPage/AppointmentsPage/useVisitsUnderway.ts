import { useEffect, useState } from 'react';
import type { Appointment, Encounter } from 'fhir/r4';
import { useEncounterServiceContext } from '../../../services/EncounterService';
import { useAuthServiceContext } from '../../../services';

const NONE: ReadonlySet<string> = new Set();

/**
 * The checked-in appointments whose visit the signed-in clinician has begun, so their schedule says "In progress"
 * as Home does. An appointment stays "arrived" once its visit starts; only its Encounter says so. One search of the
 * clinician's own open visits answers the whole day; anyone else's appointment, or a failed search, reads as
 * checked in.
 */
export const useVisitsUnderway = (appointments: readonly Appointment[]): ReadonlySet<string> => {
    const { fetchMyOpenEncounters } = useEncounterServiceContext();
    const { currentUser } = useAuthServiceContext();
    const me = currentUser?.fhir?.resourceType === 'Practitioner' ? currentUser.fhir.id : undefined;
    const key = appointments.filter((appointment) => appointment.status === 'arrived' && appointment.id)
        .map((appointment) => appointment.id).sort().join(',');
    const [underway, setUnderway] = useState<ReadonlySet<string>>(NONE);

    useEffect(() => {
        if (!key || !me) { setUnderway(NONE); return; }
        let live = true;
        const checkedIn = new Set(key.split(','));
        fetchMyOpenEncounters(me)
            .then((bundle) => (bundle.entry ?? []).flatMap((entry) => (entry.resource as Encounter | undefined)?.appointment ?? [])
                .map((reference) => /^Appointment\/(.+)$/.exec(reference.reference ?? '')?.[1])
                .filter((id): id is string => Boolean(id && checkedIn.has(id))))
            .then((ids) => { if (live) setUnderway(new Set(ids)); }, () => { if (live) setUnderway(NONE); });
        return () => { live = false; };
    }, [key, me, fetchMyOpenEncounters]);

    return underway;
};
