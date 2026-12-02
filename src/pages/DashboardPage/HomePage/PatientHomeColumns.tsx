import { PatientQueueView, type PatientQueueProps } from "./PatientQueue.tsx";
import { usePatientQueue } from "./usePatientQueue.ts";
import NextAppointment from "./NextAppointment.tsx";
import EverythingElse from "./EverythingElse.tsx";
import type { ComponentProps } from "react";

export const PatientHomeColumns = ({ appointments, visitOf, ...props }: PatientQueueProps & ComponentProps<typeof NextAppointment>) => {
  const tiers = usePatientQueue(undefined, props.packetRead?.packets, props.readerIsHelper ?? false);

  return (
    <div className="ak-home__columns">
      <div className="ak-home__queue space-y-3">
        <PatientQueueView {...props} tiers={tiers} />
      </div>
      <aside className="ak-home__reference space-y-3">
        <NextAppointment appointments={appointments} visitOf={visitOf} />
        <EverythingElse />
      </aside>
    </div>
  );
};
