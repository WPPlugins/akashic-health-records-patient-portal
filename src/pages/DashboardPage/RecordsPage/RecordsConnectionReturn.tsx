import { useRecordsConnectionsService } from "../../../services/RecordsConnectionsService.tsx";
import ConnectionReturnScreen from "./ConnectionReturnScreen.tsx";

// Where a staff member's own connection comes back: completed through the staff route, for the practice's Records.
const RecordsConnectionReturn = () => {
  const { completeConnection } = useRecordsConnectionsService();
  return (
    <ConnectionReturnScreen audience={{
      complete: completeConnection,
      title: "Connecting another system",
      notKnown: "The answer did not arrive, so it is not known whether this connected. Check Connections before starting again.",
      nothingHere: "There is no connection to finish here. Start one from Connections.",
      backTo: "/dashboard/records/connections",
      backLabel: "Go to connections",
    }} />
  );
};

export default RecordsConnectionReturn;
