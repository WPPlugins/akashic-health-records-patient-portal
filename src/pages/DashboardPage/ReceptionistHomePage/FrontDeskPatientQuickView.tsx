import { useEffect, useState } from "react";
import type { Patient } from "fhir/r4";
import { usePatientServiceContext, useSurfaceExpectedPatient } from "../../../services";
import { registrationReceiptForView, type RegistrationReceipt } from "../../../services/registrationReceipt";
import { viewerEpoch } from "../../../utils/writeThroughHold";
import ReceptionistPatientWorkspaceDialog from "./ReceptionistPatientWorkspaceDialog.tsx";

interface FrontDeskPatientQuickViewProps {
  /** The patient this quick view is for. The parent keys the component by it. */
  patientId: string;
  /** A record the caller already holds for this id, such as one just registered. */
  known?: Patient;
  registration?: RegistrationReceipt;
  onClose: () => void;
  onBack?: () => void;
  backLabel?: string;
}

type Loaded = { id: string; patient?: Patient; registration?: RegistrationReceipt; viewer?: number; error?: string };

// Answers are stamped with the id asked for; one for any other patient is never shown or put in context.
export default function FrontDeskPatientQuickView({ patientId, known, registration, onClose, onBack, backLabel }: FrontDeskPatientQuickViewProps) {
  const { fetchPatient, setPatientState } = usePatientServiceContext();
  const declareExpectedPatient = useSurfaceExpectedPatient();
  const [loaded, setLoaded] = useState<Loaded | undefined>(
    known?.id === patientId ? { id: patientId, patient: known, registration, viewer: viewerEpoch() } : undefined,
  );

  useEffect(() => {
    if (known?.id === patientId) {
      declareExpectedPatient(patientId);
      setPatientState(known);
      return;
    }
    let current = true;
    const viewer = viewerEpoch();
    fetchPatient(patientId, false, undefined, true)
      .then((patient) => {
        if (!current || patient?.id !== patientId) {
          if (current) setLoaded({ id: patientId, error: "We could not load this patient. Try again." });
          return;
        }
        setLoaded({ id: patientId, patient, registration, viewer });
        declareExpectedPatient(patientId);
        setPatientState(patient);
      })
      .catch((error) => {
        if (!current) return;
        console.error("Failed to load the patient quick view:", error);
        setLoaded({ id: patientId, error: "We could not load this patient. Try again." });
      });
    return () => {
      current = false;
    };
    // Keyed by patient: the id never changes over this component's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId]);

  const mine = loaded?.id === patientId ? loaded : undefined;

  return (
    <ReceptionistPatientWorkspaceDialog
      open
      patient={mine?.patient}
      registration={registrationReceiptForView(mine, mine?.patient?.id, viewerEpoch())}
      loading={!mine}
      error={mine?.error}
      onOpenChange={(open) => { if (!open) onClose(); }}
      onBack={onBack}
      backLabel={backLabel}
      onPatientUpdated={(updated) => {
        if (updated.id !== patientId) return;
        const viewer = viewerEpoch();
        setLoaded(previous => ({
          id: patientId, patient: updated, viewer,
          registration: registrationReceiptForView(previous, updated.id, viewer),
        }));
        setPatientState(updated);
      }}
    />
  );
}
