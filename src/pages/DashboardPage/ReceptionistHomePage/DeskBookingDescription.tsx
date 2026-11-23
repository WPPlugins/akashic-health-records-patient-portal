import { DialogDescription } from "../../../components/ui/dialog";

export function DeskBookingDescription() {
  return (
    <DialogDescription className="sr-only">
      Choose a patient. Fill in the appointment details, including the reason for the visit and the visit service.
      Set the date and time. Add patient tasks if needed.
    </DialogDescription>
  );
}
