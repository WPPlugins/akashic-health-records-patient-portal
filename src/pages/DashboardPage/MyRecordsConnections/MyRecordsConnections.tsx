import { useAuthServiceContext } from "../../../services";
import { usePatientConnectionsService } from "../../../services/PatientConnectionsService.tsx";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";
import PersonalImports from "./PersonalImports";
import ConnectionsScreen from "../RecordsPage/ConnectionsScreen.tsx";

// A patient's own connections to other health systems, bringing their records to the practice whose portal they are in.
// Only the patient themselves, at a practice, may use it: a caregiver signed in for them, or a portal with no practice
// open, is told why and nothing is asked of the server. Every row is the patient's own.
const MyRecordsConnections = () => {
  const { currentUser, currentOrganization } = useAuthServiceContext();
  const personal = isOrglessPatientsHost();
  const { listOwnConnections, listPatientIssuers, startPatientConnection, switchOffOwnConnection, confirmPatientLink, personalAttempt, personalConnectionsPage } = usePatientConnectionsService({ personal });
  const isPatient = currentUser?.fhir?.resourceType === "Patient" && Boolean(currentUser?.fhir?.id);
  const practice = currentOrganization?.name?.trim() || "your practice";
  const practiceName = currentOrganization?.name?.trim() || "Your practice";
  return (
    <>
    <ConnectionsScreen audience={{
      me: isPatient ? "Patient/" + currentUser!.fhir!.id : undefined,
      personal,
      ...(personal ? { checkAttempt: personalAttempt, connectionPage: personalConnectionsPage } : { confirmLink: confirmPatientLink }),
      mayWork: isPatient && (personal || Boolean(currentOrganization?.id)),
      refusal: !isPatient
        ? "Only the patient can connect their own records from another health system."
        : "Open this from your practice's portal to bring your records to it.",
      mayOffOthers: false,
      title: "Records from other health systems",
      sub: personal ? "Connect your own account at another health system to review its records in your personal chart. Retained originals stay available after you switch off access." : `Connect your account at another health system so ${practice} receives your records from it. Only you can connect or switch off your own.`,
      noIssuers: "No other health system can be connected yet.",
      issuersLabel: "Health systems you can connect",
      connectionsLabel: "Your connections",
      confirmOff: personal ? "Switch off this connection? Akashic stops reading through it; records already retained stay." : `Switch off this connection? ${practiceName} stops reading through it; records it already received stay.`,
      listConnections: listOwnConnections,
      listIssuers: listPatientIssuers,
      startConnection: startPatientConnection,
      returnPath: "/dashboard/my-records/connections/return",
      disconnectConnection: switchOffOwnConnection,
    }} />
    {personal && isPatient && <PersonalImports />}
    </>
  );
};

export default MyRecordsConnections;
