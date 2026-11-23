import type { Encounter } from 'fhir/r4';
import { useParams } from 'react-router-dom';
import { useOptionalActiveEncounterContext } from '../pages/DashboardPage/ClinicianOverviewPage/ActiveEncounterContext';
import { usePatientServiceContext } from '../services';
import { referencedId } from '../utils/fhirReferencedId';

export function orderEncounterIdForPatient(patientId: string | undefined, encounter: Encounter | undefined): string | undefined {
    if (!patientId || !encounter || referencedId(encounter.subject?.reference, 'Patient') !== patientId) return undefined;
    if (encounter.status === 'in-progress' || encounter.status === 'onleave') return encounter.id;
}

export const ORDER_VISIT_UNAVAILABLE = 'We couldn’t load the selected visit. Reopen it before placing this order.';

export function useOrderEncounter(patientId: string, encounterId?: string) {
    const { encounterStateId } = useParams();
    const { encounterState } = usePatientServiceContext();
    const active = useOptionalActiveEncounterContext()?.active?.encounter;
    if (encounterId) return { encounterId, visitUnavailable: false };

    // A chart reached through a specific visit must never inherit another open visit.
    if (encounterStateId) {
        const selected = active?.id === encounterStateId ? active
            : encounterState?.id === encounterStateId ? encounterState : undefined;
        const id = orderEncounterIdForPatient(patientId, selected);
        return { encounterId: id, visitUnavailable: !id };
    }
    return { encounterId: orderEncounterIdForPatient(patientId, active), visitUnavailable: false };
}
