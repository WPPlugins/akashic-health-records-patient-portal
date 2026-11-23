import { useEffect, useState, type ComponentProps } from "react";
import { deferredView } from "../../../components/DeferredView/DeferredView";

type Props = ComponentProps<typeof import("./ReceptionistAppointmentDetailsDialog").default>;
const Details = deferredView(() => import("./ReceptionistAppointmentDetailsDialog"));

export default function DeferredAppointmentDetailsDialog(props: Props) {
  const [opened, setOpened] = useState(props.open);
  useEffect(() => { if (props.open) setOpened(true); }, [props.open]);
  // After the first opening, preserve the dialog's state and close effects as before.
  return opened || props.open ? <Details {...props} /> : null;
}
