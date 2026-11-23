import { useState } from "react";
import { useLocation } from "react-router-dom";
import { useAuthServiceContext } from "../../../services";
import { authSessionId } from "../../../services/authStorage";
import { usePatientConnectionsService } from "../../../services/PatientConnectionsService.tsx";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";
import PersonalImports from "./PersonalImports";
import ConnectionsScreen from "../RecordsPage/ConnectionsScreen.tsx";

const noOffers = async () => [];
const returnPath = "/dashboard/my-records/connections/return";

const MyRecordsConnections = () => {
  const { currentUser, currentOrganization, actingAs } = useAuthServiceContext();
  const personalHost = isOrglessPatientsHost();
  const practice = personalHost ? undefined : currentOrganization?.id;
  const own = usePatientConnectionsService({ personal: true });
  const earlier = usePatientConnectionsService();
  const me = !actingAs && currentUser?.fhir?.resourceType === "Patient" && currentUser.fhir.id
    ? "Patient/" + currentUser.fhir.id : undefined;
  const mayWork = Boolean(me && (personalHost || practice));
  const [connectionsChanged, setConnectionsChanged] = useState(0);
  const [importableChanged, setImportableChanged] = useState(0);
  const owner = [me, practice, authSessionId()].join("|");
  const [show, setShow] = useState<{ connectionId: string; owner: string; action?: 'connect' | 'find' }>();
  const { state } = useLocation();
  const restart = typeof state?.reconnectedImport === "string" ? { attemptId: state.reconnectedImport, practice } : undefined;
  const refusal = me ? "Open this from your patient portal to bring in your records." : "Only the patient can connect their own records from another health system.";

  return <>
    <ConnectionsScreen audience={{
      me, personal: true, personalPractice: practice, searchIssuers: true,
      searchCatalogue: own.searchPatientCatalogue, checkAttempt: own.personalAttempt, cancelAttempt: own.personalCancelAttempt,
      connectionPage: own.personalConnectionsPage, mayWork, refusal, mayOffOthers: false,
      title: "Records from other health systems",
      sub: "Connect your own account at another health system to review its records in your personal chart. The copies we kept stay available after you switch off access.",
      noIssuers: "No other health system can be connected yet.",
      issuersLabel: "Health systems you can connect", connectionsLabel: "Your connections",
      confirmOff: "Switch off this connection? Akashic stops reading through it; the copies we kept stay.",
      listConnections: own.listOwnConnections, listIssuers: own.listPatientIssuers, startConnection: own.startPatientConnection, returnPath,
      disconnectConnection: async (...args) => {
        try { return await own.switchOffOwnConnection(...args); } finally { setImportableChanged(count => count + 1); }
      },
      changed: connectionsChanged, show: show?.owner === owner ? show : undefined,
    }} />
    {mayWork && <PersonalImports onConnectionChanged={() => setConnectionsChanged(count => count + 1)} connectionsChanged={importableChanged}
      restart={restart}
      onReconnect={(connectionId, options) => setShow({ connectionId, owner, ...options })} />}
    {me && practice && <ConnectionsScreen audience={{
      me, mayWork: true, earlierConnectionsOnly: true, refusal, mayOffOthers: false,
      title: "Earlier connections at this practice",
      sub: "To bring in records, connect the health system above. You can switch off earlier connections here.",
      noIssuers: "", issuersLabel: "Health systems you can connect", connectionsLabel: "Earlier connections",
      confirmOff: `Switch off this connection? ${currentOrganization?.name?.trim() || "Your practice"} stops reading through it; records it already received stay.`,
      listConnections: earlier.listOwnConnections, listIssuers: noOffers, startConnection: earlier.startPatientConnection, returnPath,
      disconnectConnection: earlier.switchOffOwnConnection,
    }} />}
  </>;
};

export default MyRecordsConnections;
