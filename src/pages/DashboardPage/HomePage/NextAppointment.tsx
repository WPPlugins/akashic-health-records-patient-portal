import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { OrgBadge } from "../../../components/ui/org-badge";
import type { Appointment } from "fhir/r4";
import { useFhirAppointments, useFhirLocations } from "../../../hooks";
import { useAppointmentClinicians } from "../../../hooks/useAppointmentClinicians";
import { useBookAppointmentDialog } from "../../../components/BookAppointmentDialog/BookAppointmentDialogProvider.tsx";
import { Skeleton } from "../../../components/ui/skeleton";
import { resolveAppointmentPractitionerLabel } from "../../../utils/appointmentParticipants.ts";
import { categorizePatientAppointments, type VisitOf } from "../../../utils/patientAppointmentCategorization.ts";
import { appointmentLocationId, formatLocationAddress } from "../../../utils/appointmentDirections.ts";
import { viewerZoneLabelFor } from "../../../utils/practiceTimezone";
import { useAppointmentPractices } from "../../../hooks/useAppointmentPractices";
import { useAppointmentSites } from "../../../hooks/useAppointmentSites";
import { appointmentIsAtVirtualLocation } from "../../../utils/appointmentIsAtVirtualLocation";
import { useOptionalAuthServiceContext } from "../../../services/AuthService";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";
import { appointmentIsAtPractice, appointmentPracticeId } from "../../../utils/appointmentPractice";
import PatientAppointmentDialog from "../../../components/appointments/PatientAppointmentDialog";
import {
  isAwaitingPractice,
  AWAITING_PRACTICE_LABEL,
} from "../../../utils/appointmentAwaitingPractice";
import { useVisitLookup } from '../../../hooks/useVisitRecords';

/**
 * Shows the next visit and the latest request awaiting the practice. Work due before a visit
 * appears in the attention queue as its own task.
 */

/**
 * "Wednesday, 13 August - 9:00 AM EDT", in the reader's own timezone. Never UTC.
 *
 * THE ZONE LABEL IS THE HALF THAT MAKES THE CONVERSION SAFE. Spencer ruled on 2026-08-10 that a
 * patient sees times on their own clock rather than the practice's - the case that settled it was a
 * west-coast patient booking an east-coast therapist, where a video visit has no physical site for
 * "local" to mean anything. The conversion was here and the label was not, so a patient in California
 * read a Central appointment as a Californian time with nothing on screen to say a conversion had
 * happened. A number with no clock beside it simply looks like the appointment.
 *
 * `zoneLabel` is null whenever the two clocks agree, and a suffix on every time everywhere is noise -
 * noise is how somebody stops reading the one that matters.
 */
const whenOf = (iso?: string, zoneLabel?: string | null): string => {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";

  const day = at.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const time = at.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day} · ${time}${zoneLabel ? ` ${zoneLabel}` : ""}`;
};

// The booking door: "your practice" when nothing is booked anywhere, or the portal's practice by name when the
// next visit is somewhere else.
const BookHere = ({ name, onBook }: { name?: string; onBook: () => void }) => (
  <button type="button" onClick={onBook} className="ak-next-appointment ak-card ak-card--panel w-full text-left">
    <span className="flex items-center justify-between gap-2">
      <span className="ak-caption">{name ? `At ${name}` : "Next appointment"}</span>
      <ChevronRight className="ak-chev" aria-hidden="true" />
    </span>
    <b className="ak-card__title ak-card__title--lead block">Nothing booked</b>
    <span className="ak-card__description mt-0.5 block">{name ? `Book a visit with ${name}` : "Book a visit with your practice"}</span>
  </button>
);

const requestedAt = (appointment: Appointment) =>
  Date.parse(appointment.created ?? appointment.meta?.lastUpdated ?? "") || 0;

export const NextAppointment = ({ appointments, visitOf }: { appointments?: ReturnType<typeof useFhirAppointments>; visitOf?: VisitOf } = {}) => {
  const navigate = useNavigate();
  const { openBookAppointment } = useBookAppointmentDialog();
  const ownAppointments = useFhirAppointments({ autoLoad: !appointments });
  const { loading, error, answered, listIsThisPatients, loadAppointments, appointmentsList } = appointments ?? ownAppointments;
  const { locationsList } = useFhirLocations();
  const portal = useOptionalAuthServiceContext()?.wpOrganization?.current;
  const here = isOrglessPatientsHost() ? undefined : portal;
  // A visit already finished is not the next one, even before its booking is closed.
  const ownVisitOf = useVisitLookup(!visitOf && listIsThisPatients ? appointmentsList ?? [] : []);
  const readVisit = visitOf ?? ownVisitOf;
  const upcoming = useMemo(
    () => (listIsThisPatients ? categorizePatientAppointments(appointmentsList ?? [], undefined, readVisit).upcoming : []),
    [appointmentsList, listIsThisPatients, readVisit],
  );
  const { practitioners: practitionersList, legacyClinicians } = useAppointmentClinicians(upcoming, locationsList ?? []);
  // A visit at another practice is shown, and booking here stays one tap away beside it.
  const bookedHere = !here?.id || upcoming.some((appointment) =>
    appointmentIsAtPractice(appointment, here.id!, practitionersList ?? [], locationsList ?? [], legacyClinicians));

  const next = upcoming.find((appointment) => !isAwaitingPractice(appointment));
  const request = upcoming.reduce<Appointment | undefined>((latest, appointment) =>
    isAwaitingPractice(appointment) && (!latest || requestedAt(appointment) > requestedAt(latest))
      ? appointment
      : latest, undefined);
  const shown = useMemo(() => [next, request].filter((appointment): appointment is Appointment => Boolean(appointment)), [next, request]);
  const practiceIdOf = useCallback(
    (appointment: Appointment) => appointmentPracticeId(appointment, practitionersList, locationsList ?? [], legacyClinicians),
    [practitionersList, locationsList, legacyClinicians],
  );
  const { sites } = useAppointmentSites(shown, locationsList ?? [], practiceIdOf);
  const practiceOf = useAppointmentPractices(shown, practitionersList ?? [], sites, { legacyClinicians });
  const [openedId, setOpenedId] = useState<string>();
  const opened = openedId ? upcoming.find((appointment) => appointment.id === openedId && !isAwaitingPractice(appointment)) : undefined;

  const hereName = here?.name?.trim() || "this practice";

  if ((loading || !answered) && !shown.length) {
    return (
      <div className="ak-card ak-card--panel">
        <span className="ak-caption">Next appointment</span>
        <Skeleton className="h-5 w-52" />
        <Skeleton className="mt-2 h-4 w-36" />
      </div>
    );
  }

  // A failed read is not "Nothing booked": the card keeps its place and says it could not check.
  if (error && !shown.length) {
    return (
      <div className="ak-card ak-card--panel" role="alert">
        <span className="ak-caption">Next appointment</span>
        <b className="ak-card__title ak-card__title--lead block">Couldn&rsquo;t check your appointments</b>
        <button type="button" className="ak-link mt-0.5" onClick={() => void loadAppointments()}>
          Try again
        </button>
      </div>
    );
  }

  // A DOOR THAT STAYS PUT. The card keeps its place and its shape when nothing is booked, and it
  // opens onto booking instead - the reference column must not change shape from one patient to the
  // next, or nobody can learn where anything is.
  // The booking PAGE is retired, so this door opens the one dialog rather than routing to a second copy of it.
  if (!shown.length) return <BookHere onBook={() => openBookAppointment()} />;

  return (
    <>
      {shown.map((appointment) => {
        const pending = isAwaitingPractice(appointment);
        const practice = practiceOf(appointment);
        const zoneLabel = appointment.start ? viewerZoneLabelFor(new Date(appointment.start), practice?.zone) : null;
        const organizationName = practice?.organization?.name?.trim();
        const practitionerName = resolveAppointmentPractitionerLabel(appointment, practitionersList ?? [], "").trim();
        const reason = appointment.serviceType?.[0]?.text?.trim() || appointment.appointmentType?.text?.trim();
        const isVideo = appointmentIsAtVirtualLocation(appointment, sites);
        const locationId = appointmentLocationId(appointment);
        const address = formatLocationAddress(sites.find((candidate) => locationId && candidate.id === locationId));
        return (
          <button
            key={appointment.id ?? (pending ? "request" : "next")}
            type="button"
            onClick={() => !pending && appointment.id ? setOpenedId(appointment.id) : navigate("/dashboard/my-appointments")}
            /* Both branches carry `ak-next-appointment`. The card's whole point is that it "keeps its
               place and its shape when nothing is booked", per the note above the empty state - so a
               dashed treatment on one branch and a solid one on the other would break exactly the
               promise that comment makes. */
            className="ak-next-appointment ak-card ak-card--panel w-full text-left"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="ak-caption">{pending ? "Appointment request" : "Next appointment"}</span>
              <ChevronRight className="ak-chev" aria-hidden="true" />
            </span>

            <b className="ak-card__title ak-card__title--lead block">
              {whenOf(appointment.start, zoneLabel) || "Time to be confirmed"}
            </b>
            {reason && <span className="ak-card__description mt-0.5 block">{reason}</span>}
            {isVideo && <span className="ak-card__description mt-0.5 block">Video visit</span>}

            {pending && (
              <span className="ak-card__status ahr-row-status--attention mt-1 block">{AWAITING_PRACTICE_LABEL}</span>
            )}

            {/* THE PRACTICE IS NAMED WITH THE CLINICIAN, always - a patient can hold clinicians at
                several practices and the name alone does not say which one this is. */}
            {organizationName && (
              <span className="ak-org-line mt-1.5">
                <OrgBadge name={organizationName} />
                <span className="min-w-0 truncate">
                  <span className="ak-org-line__name">{organizationName}</span>
                  {practitionerName && <span> · {practitionerName}</span>}
                </span>
              </span>
            )}

            {!isVideo && address && (
              <span className="mt-0.5 block pl-[25px] text-[12px] text-faint">{address}</span>
            )}
          </button>
        );
      })}
      {!bookedHere && <BookHere name={hereName} onBook={() => openBookAppointment()} />}
      <PatientAppointmentDialog
        open={Boolean(opened)}
        onOpenChange={(open) => { if (!open) setOpenedId(undefined); }}
        appointment={opened}
        practitionerName={opened ? resolveAppointmentPractitionerLabel(opened, practitionersList ?? [], "").trim() : undefined}
      />
    </>
  );
};

export default NextAppointment;
