import { usePatientConnectionsService } from "../../../services/PatientConnectionsService.tsx";
import { useAuthServiceContext } from "../../../services";
import { capturedConnectionReturn } from "../../../utils/connectionReturn";
import ConnectionReturnScreen from "../RecordsPage/ConnectionReturnScreen.tsx";

// Where a patient's own connection comes back to their practice's portal: completed through the patient route, by the
// same patient and sign-in that started it.
const MyRecordsConnectionReturn = () => {
  const { currentOrganization } = useAuthServiceContext();
  const start = capturedConnectionReturn()?.start;
  const personal = start?.schema !== 1;
  const personalPractice = start?.schema === 2 && start.practice ? currentOrganization?.id : undefined;
  const { completePatientConnection, personalAttempt } = usePatientConnectionsService({ personal });
  return (
    <ConnectionReturnScreen audience={{
      complete: completePatientConnection,
      personal, personalPractice,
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
