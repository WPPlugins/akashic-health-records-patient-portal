import { useEffect, useState } from "react";
import type { Appointment, CareTeam, Encounter } from "fhir/r4";
import { PersonBadge } from "../../../../components/ui/person-badge.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { usePractitionerServiceContext, type PractitionerWithRoles } from "../../../../services/PractitionerService.tsx";
import { usePatientServiceContext } from "../../../../services/PatientService.tsx";
import { useAppointmentServiceContext } from "../../../../services/AppointmentService.tsx";
import { useEncounterServiceContext } from "../../../../services/EncounterService.tsx";
import { useBookAppointmentDialog } from "../../../../components/BookAppointmentDialog/BookAppointmentDialogProvider";
import { SaveRetiredError } from "../../../../utils/saveOperation";
import { useCareTeamServiceContext } from "../../../../services/CareTeamService.tsx";
import { useFhirServiceContext } from "../../../../services/FhirService.tsx";
import { useViewerScope } from "../../../../hooks/useViewerScope.ts";
import { useScopeLifetime } from "../../../../hooks/useScopeLifetime.ts";
import { careTeamMemberReferences, patientCareTeamStaff, visitCarerReferences } from "../../../../utils/patientCareTeam.ts";
import { formatFhirHumanName } from "../../../../utils/fhirHumanName.tsx";
import { getFhirPhotoUrl } from "../../../../utils/fhirPhoto.ts";
import { sectionReadFailure, type SectionReadFailure } from "../../../../utils/sectionReadRefusal";
import { OrgSection } from "./OrgSection.tsx";
import { AppSpinner } from "../../../../components";

type TeamRead = { generation: number; staff?: PractitionerWithRoles[]; failure?: SectionReadFailure };
const roleText = (p: PractitionerWithRoles): string =>
  p.roles?.[0]?.specialty?.[0]?.text || p.roles?.[0]?.code?.[0]?.text || "Provider";

export const OrgStaffSection = ({ orgId, organizationName, readAgain = 0 }: { orgId: string; organizationName?: string; readAgain?: number }) => {
  const { fetchPractitioners } = usePractitionerServiceContext();
  const { fetchAppointments } = useAppointmentServiceContext();
  const { fetchEncounters } = useEncounterServiceContext();
  const { bookingsMade, latestBooking } = useBookAppointmentDialog();
  const { patientState } = usePatientServiceContext();
  const { fetchCareTeams } = useCareTeamServiceContext();
  const { unpackBundle } = useFhirServiceContext();
  const viewer = useViewerScope();
  const patientId = patientState?.id;
  const { generation, isLive } = useScopeLifetime(`${viewer}#${patientId ?? ""}#${orgId}`);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<TeamRead>();

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const current = () => !cancelled && isLive(generation);
    setRead({ generation });
    const load = async () => {
      if (!patientId) return;
      const patient = { resourceType: "Patient" as const, id: patientId };
      const transport = { signal: controller.signal, admit: () => { if (!current()) throw new SaveRetiredError(); } };
      const [teamBundle, appointmentsBundle, encountersBundle] = await Promise.all([
        fetchCareTeams(patient, { resourceType: "Organization", id: orgId }, { isLive: current }),
        fetchAppointments(patient, undefined, undefined, orgId, transport),
        fetchEncounters({ patient, organizationId: orgId, transport }),
      ]);
      if (!current()) return;
      const teams = unpackBundle<CareTeam>(teamBundle);
      const appointments = unpackBundle<Appointment>(appointmentsBundle);
      const bookedHere = latestBooking?.patientId === patientId && latestBooking.organizationId === orgId
        ? latestBooking.appointment : undefined;
      if (bookedHere?.id && !appointments.some(item => item.id === bookedHere.id)) appointments.push(bookedHere);
      const seen = visitCarerReferences(appointments, unpackBundle<Encounter>(encountersBundle), patientId, orgId);
      const membersAt = (now = Date.now()) => new Set([...careTeamMemberReferences(teams, patientId, orgId, now), ...seen]);
      const members = membersAt();
      if (members.size === 0) {
        setRead({ generation, staff: [] });
        return;
      }
      const directory = await fetchPractitioners(orgId);
      if (current()) {
        const now = Date.now();
        setRead({ generation, staff: patientCareTeamStaff(unpackBundle<PractitionerWithRoles>(directory),
          membersAt(now), orgId, now) });
      }
    };
    void load().catch(error => {
      if (current()) setRead({ generation, failure: sectionReadFailure(error) });
    });
    return () => { cancelled = true; controller.abort(); };
  }, [patientId, orgId, generation, attempt, fetchCareTeams, fetchPractitioners, fetchAppointments, fetchEncounters, unpackBundle, isLive, bookingsMade, latestBooking, readAgain]);

  const own = read?.generation === generation ? read : undefined;
  const practice = organizationName || "this practice";
  return (
    <OrgSection label="Care team at this practice">
      {!own || (!own.staff && !own.failure) ? (
        <div className="flex justify-center py-6"><AppSpinner /></div>
      ) : own.failure ? (
        <div role="alert" className="space-y-2">
          <p className="text-sm text-secondary">{own.failure === "denied"
            ? `You cannot view this care team. Contact ${practice}.`
            : "We could not load your care team. Try again."}</p>
          {own.failure === "error" && <Button type="button" variant="outline" onClick={() => setAttempt(n => n + 1)}>Try again</Button>}
        </div>
      ) : own.staff?.length === 0 ? (
        <p className="text-sm text-secondary">No care team is listed for you at this practice.</p>
      ) : own.staff?.map(p => {
        const name = formatFhirHumanName(p.practitioner.name) || "Provider";
        return (
          <div key={p.practitioner.id} className="ahr-practice-item">
            {p.practitioner.photo?.[0] ? (
              <img src={getFhirPhotoUrl(p.practitioner.photo[0], "practitioner")} alt="" className="ahr-practice-item-av" />
            ) : <PersonBadge name={name} className="ahr-practice-item-av" />}
            <span className="ahr-practice-item-tx"><b>{name}</b><span>{roleText(p)}</span></span>
          </div>
        );
      })}
    </OrgSection>
  );
};
