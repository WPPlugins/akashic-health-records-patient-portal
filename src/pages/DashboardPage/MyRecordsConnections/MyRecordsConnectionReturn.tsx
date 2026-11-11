import { usePatientConnectionsService } from "../../../services/PatientConnectionsService.tsx";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";
import ConnectionReturnScreen from "../RecordsPage/ConnectionReturnScreen.tsx";

// Where a patient's own connection comes back to their practice's portal: completed through the patient route, by the
// same patient and sign-in that started it.
const MyRecordsConnectionReturn = () => {
  const personal = isOrglessPatientsHost();
  const { completePatientConnection, personalAttempt } = usePatientConnectionsService({ personal });
  return (
    <ConnectionReturnScreen audience={{
      complete: completePatientConnection,
      personal,
      ...(personal ? { checkAttempt: personalAttempt } : {}),
      title: "Your health system connection",
      notKnown: "The answer did not arrive, so it is not known whether this connected. Check your connections before starting again.",
      nothingHere: "There is nothing to finish here. Start from your connections.",
      backTo: "/dashboard/my-records/connections",
      backLabel: "Go to your connections",
    }} />
  );
};

export default MyRecordsConnectionReturn;
