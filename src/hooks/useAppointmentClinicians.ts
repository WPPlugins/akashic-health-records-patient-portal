import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { Appointment, Location } from "fhir/r4";
import { usePractitionerServiceContext, type PractitionerWithRoles } from "../services";
import { useOptionalAuthServiceContext } from "../services/AuthService";
import { appointmentOwningPracticeId, appointmentPracticeId } from "../utils/appointmentPractice";
import { participantActor } from "../utils/patientOrganizations";
import { isWholeCatalogue } from "../utils/booking/serviceCatalogueBasis";
import { ownedRead } from "../utils/ownedRead";
import { onViewerChange, viewerEpoch } from "../utils/writeThroughHold";
import { useFhirPractitioners } from "./useFhirPractitioners";
import { useMyOrganizations } from "./useMyOrganizations";
import { mergePracticeRosters } from "./usePracticeStaff";

const NO_CLINICIANS: PractitionerWithRoles[] = [];
const ROSTER_DEADLINE_MS = 20_000;

type RosterAnswer = { clinicians: PractitionerWithRoles[]; complete: boolean };
type RosterRead = { key: string; answers: ReadonlyMap<string, RosterAnswer> };

export const useAppointmentClinicians = (
  appointments: readonly Appointment[],
  locations: readonly Location[],
  { loadStaff = true }: { loadStaff?: boolean } = {},
) => {
  const auth = useOptionalAuthServiceContext();
  const fhir = auth?.currentUser?.fhir;
  const staff = fhir?.resourceType === "Practitioner";
  const patient = fhir?.resourceType === "Patient" || fhir?.resourceType === "RelatedPerson";
  const shared = useFhirPractitioners({ autoLoad: staff && loadStaff });
  const { fetchPractitioners } = usePractitionerServiceContext();
  const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);

  const practiceIds = patient ? appointments
    .filter((appointment) => participantActor(appointment, "Practitioner") || participantActor(appointment, "PractitionerRole"))
    .map((appointment) => appointmentOwningPracticeId(appointment) ?? appointmentPracticeId(appointment, [], locations))
    : [];
  // A legacy booking can name a role without naming its practice. Only the patient's linked
  // practices are candidates in that case, including when there is no portal practice.
  const needsLinkedPractices = practiceIds.includes(undefined);
  const { organizations, loading: practicesLoading, error: practicesError, freshness } =
    useMyOrganizations({ enabled: needsLinkedPractices });
  const linkedIds = needsLinkedPractices
    ? [...new Set(organizations.flatMap(({ id }) => id ? [id] : []))].sort().join(",")
    : "";
  const rosterIds = new Set(practiceIds.filter((id): id is string => Boolean(id)));
  if (linkedIds) for (const id of linkedIds.split(",")) rosterIds.add(id);
  const ids = [...rosterIds].sort().join(",");
  const key = JSON.stringify([
    ids, viewer, auth?.currentUser?.cognito?.sub, fhir?.resourceType, fhir?.id,
    auth?.actingAs?.relatedPersonId, auth?.actingAs?.subjectPatientId, auth?.actingAs?.scope,
  ]);
  const [read, setRead] = useState<RosterRead>();

  useEffect(() => {
    if (!ids) return;
    let active = true;
    const controllers = new Set<AbortController>();
    const practices = ids.split(",");
    const owns = () => active && viewerEpoch() === viewer;
    setRead({ key, answers: new Map() });
    const settle = (id: string, answer: RosterAnswer) => {
      if (!owns()) return;
      setRead((current) => current?.key === key
        ? { key, answers: new Map(current.answers).set(id, answer) }
        : current);
    };
    for (const id of practices) {
      void ownedRead((request) => fetchPractitioners(id, request), { deadlineMs: ROSTER_DEADLINE_MS, owns, track: controllers })
        .then((bundle) => settle(id, {
          clinicians: (bundle.entry ?? []).flatMap(({ resource }) => resource ? [resource] : []),
          complete: isWholeCatalogue(bundle) && !bundle.link?.some(({ relation }) => relation === "next"),
        }), () => settle(id, { clinicians: NO_CLINICIANS, complete: false }));
    }
    return () => {
      active = false;
      controllers.forEach((controller) => controller.abort());
    };
  }, [fetchPractitioners, ids, key, viewer]);

  const current = read?.key === key ? read : undefined;
  const practitioners = useMemo(() => current
    ? mergePracticeRosters([...current.answers.values()].map(({ clinicians }) => clinicians))
    : NO_CLINICIANS, [current]);
  // A person-only booking needs every linked directory to rule out another practice.
  const legacyClinicians = useMemo(() => {
    if (!linkedIds || !current || practicesLoading || practicesError || freshness !== "current") return NO_CLINICIANS;
    const linked = linkedIds.split(",").map((id) => current.answers.get(id));
    return linked.every((answer) => answer?.complete)
      ? mergePracticeRosters(linked.map((answer) => answer!.clinicians))
      : NO_CLINICIANS;
  }, [linkedIds, current, practicesLoading, practicesError, freshness]);

  return staff
    ? { practitioners: shared.practitionersList, legacyClinicians: undefined,
      loading: loadStaff && (shared.loading || (!shared.practitionersBundle && !shared.error)) }
    : { practitioners, legacyClinicians,
      loading: (needsLinkedPractices && practicesLoading) || Boolean(ids && current?.answers.size !== rosterIds.size) };
};
