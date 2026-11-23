import { useAuthServiceContext, usePatientServiceContext } from '../../../services';
import { useFhirAppointments } from '../../../hooks/useFhirAppointments';
import { useAppointmentClinicians } from '../../../hooks/useAppointmentClinicians';
import { useMyOrganizations } from '../../../hooks/useMyOrganizations';
import { useMyProxies } from '../../../hooks/useMyProxies';
import PatientAppointmentActions from '../../../components/appointments/PatientAppointmentActions';
import { categorizePatientAppointments } from '../../../utils/patientAppointmentCategorization';
import { appointmentOwningPracticeId, appointmentPractice } from '../../../utils/appointmentPractice';
import { resolveAppointmentPractitionerLabel } from '../../../utils/appointmentParticipants';
import { appointmentDetailDate } from '../../../utils/appointmentWhen';
import { formatInstantForViewer } from '../../../utils/practiceTimezone';
import { mayBookAsProxy, proxyStanding } from '../../../utils/proxyFormAuthority';
import { useVisitLookup } from '../../../hooks/useVisitRecords';

// The personal portal reads appointments across practices without mounting practice forms, bills or messages.
export const HomeAppointments = () => {
    const { currentUser, actingAs } = useAuthServiceContext();
    const { patientState } = usePatientServiceContext();
    const identity = currentUser?.fhir;
    const patientId = actingAs?.subjectPatientId ?? (identity?.resourceType === 'Patient' ? identity.id
        : identity?.resourceType === 'RelatedPerson' ? identity.patient?.reference?.replace(/^Patient\//, '') : undefined);
    if (!patientId || patientState?.id !== patientId || actingAs?.scope) return null;
    const helperId = actingAs?.relatedPersonId ?? (identity?.resourceType === 'RelatedPerson' ? identity.id : undefined);
    return helperId
        ? <HelperAppointments key={`${helperId}|${patientId}`} helperId={helperId} patientId={patientId} name={actingAs?.subjectName} />
        : <Appointments key={patientId} patientId={patientId} mayCancel />;
};

const HelperAppointments = ({ helperId, patientId, name }: { helperId: string; patientId: string; name?: string }) => {
    const { proxies, listAnswered, latestUnconfirmed, error, refetch } = useMyProxies();
    if (error || latestUnconfirmed) return <section className="ak-card ak-card--panel">
        <p role="alert">We could not check your access to appointments.</p>
        <button type="button" className="btn btn-blue-ghost" onClick={() => void refetch()}>Check appointment access</button>
    </section>;
    if (!listAnswered) return <p role="status">Checking your access to appointments…</p>;
    const link = proxies.find(proxy => proxy.relatedPersonId === helperId && proxy.subjectPatientId === patientId);
    if (!link) return null;
    const tier = proxyStanding([link], helperId, true);
    return <Appointments patientId={patientId} name={name} mayCancel={tier !== undefined && mayBookAsProxy(tier)} />;
};

const Appointments = ({ patientId, name, mayCancel }: { patientId: string; name?: string; mayCancel: boolean }) => {
    const { appointmentsList, loading, answered, listIsThisPatients, error, refreshFailed, incomplete, loadAppointments, showingConfirmedCancellation } = useFhirAppointments();
    const { organizations } = useMyOrganizations();
    // The shared cache also receives broadcasts. A different subject never belongs in this home section.
    const owned = listIsThisPatients ? appointmentsList.filter(appointment => {
        const patients = (appointment.participant ?? []).map(p => p.actor?.reference).filter(ref => ref?.startsWith('Patient/'));
        return patients.length > 0 && patients.every(ref => ref === `Patient/${patientId}`);
    }) : [];
    // A visit already finished leaves the upcoming list, even before its booking is closed.
    const visitOf = useVisitLookup(owned);
    const upcoming = categorizePatientAppointments(owned, undefined, visitOf).upcoming;
    const { practitioners, legacyClinicians } = useAppointmentClinicians(upcoming, []);
    const failed = Boolean(error || refreshFailed);
    return <section className="ak-card ak-card--panel space-y-3" aria-label={name ? `Appointments for ${name}` : 'Your appointments'}>
        <h2 className="ak-card__title">{name ? `Appointments for ${name}` : 'Your appointments'}</h2>
        {failed && <p role="alert">We could not check your appointments.</p>}
        {incomplete && <p role="status">Some appointments may be missing.</p>}
        {(failed || incomplete) && <button type="button" className="btn btn-blue-ghost" onClick={() => void loadAppointments()}>Check appointments</button>}
        {!failed && (!answered || !listIsThisPatients || (loading && !showingConfirmedCancellation)) ? <p role="status">Checking appointments…</p> : <>
            {!failed && !incomplete && upcoming.length === 0 && <p>No upcoming appointments to show.</p>}
            <ul className="space-y-3">
                {upcoming.map(appointment => {
                    const practice = organizations.find(org => org.id === appointmentOwningPracticeId(appointment));
                    const practiceName = appointmentPractice(appointment, { practitioners, legacyClinicians, organizations, locations: [], zoneOf: () => null })
                        .organization?.name?.trim();
                    const clinicianName = resolveAppointmentPractitionerLabel(appointment, practitioners, '');
                    const at = appointment.start ? new Date(appointment.start) : undefined;
                    return <li key={appointment.id} className="border-t border-line pt-3 space-y-2">
                        <p className="font-medium">{at && !Number.isNaN(at.getTime())
                            ? `${appointmentDetailDate(appointment.start)} · ${formatInstantForViewer(at)}` : 'Time to be confirmed'}</p>
                        {practiceName && <p>{practiceName}{clinicianName && ` · ${clinicianName}`}</p>}
                        {(appointment.serviceType?.[0]?.text || appointment.description) && <p>{appointment.serviceType?.[0]?.text || appointment.description}</p>}
                        {mayCancel && <PatientAppointmentActions appointment={appointment} practice={practice} onClose={() => void loadAppointments()} />}
                    </li>;
                })}
            </ul>
        </>}
    </section>;
};
