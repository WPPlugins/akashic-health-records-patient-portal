import { useState } from "react";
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
  const { listOwnConnections, listPatientIssuers, startPatientConnection, searchPatientCatalogue, switchOffOwnConnection, confirmPatientLink, personalAttempt, personalCancelAttempt, personalConnectionsPage } = usePatientConnectionsService({ personal });
  const isPatient = currentUser?.fhir?.resourceType === "Patient" && Boolean(currentUser?.fhir?.id);
  const practice = currentOrganization?.name?.trim() || "your practice";
  const practiceName = currentOrganization?.name?.trim() || "Your practice";
  const [connectionsChanged, setConnectionsChanged] = useState(0);
  const [importableChanged, setImportableChanged] = useState(0);
  const [show, setShow] = useState<{ connectionId: string; ask: number }>();
  return (
    <>
    <ConnectionsScreen audience={{
      me: isPatient ? "Patient/" + currentUser!.fhir!.id : undefined,
      personal,
      searchIssuers: true,
      searchCatalogue: searchPatientCatalogue,
      ...(personal ? { checkAttempt: personalAttempt, cancelAttempt: personalCancelAttempt, connectionPage: personalConnectionsPage } : { confirmLink: confirmPatientLink }),
      mayWork: isPatient && (personal || Boolean(currentOrganization?.id)),
      refusal: !isPatient
        ? "Only the patient can connect their own records from another health system."
        : "Open this from your practice's portal to bring your records to it.",
      mayOffOthers: false,
      title: "Records from other health systems",
      sub: personal ? "Connect your own account at another health system to review its records in your personal chart. The copies we kept stay available after you switch off access." : `Connect your account at another health system so ${practice} receives your records from it. Only you can connect or switch off your own.`,
      noIssuers: "No other health system can be connected yet.",
      issuersLabel: "Health systems you can connect",
      connectionsLabel: "Your connections",
      confirmOff: personal ? "Switch off this connection? Akashic stops reading through it; the copies we kept stay." : `Switch off this connection? ${practiceName} stops reading through it; records it already received stay.`,
      listConnections: listOwnConnections,
      listIssuers: listPatientIssuers,
      startConnection: startPatientConnection,
      returnPath: "/dashboard/my-records/connections/return",
      // A switched-off connection leaves the read picker as soon as the switch-off answers.
      disconnectConnection: async (...args: Parameters<typeof switchOffOwnConnection>) => {
        try { return await switchOffOwnConnection(...args); } finally { setImportableChanged(count => count + 1); }
      },
      changed: connectionsChanged,
      show,
    }} />
    {personal && isPatient && <PersonalImports onConnectionChanged={() => setConnectionsChanged(count => count + 1)} connectionsChanged={importableChanged}
      onReconnect={connectionId => setShow(now => ({ connectionId, ask: (now?.ask ?? 0) + 1 }))} />}
    </>
  );
};

export default MyRecordsConnections;
