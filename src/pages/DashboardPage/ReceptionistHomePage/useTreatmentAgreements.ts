import { useCallback, useEffect, useRef, useState } from "react";
import { useOrgAuthorizationServiceContext } from "../../../services/OrgAuthorizationService.tsx";
import type { TreatmentAgreementsCheck } from "./receptionistAppointmentStatus.ts";

type Read = { scope?: string; check: TreatmentAgreementsCheck };

const CHECKING: TreatmentAgreementsCheck = { state: "checking" };

const scopeOf = (patientId?: string, organizationId?: string) =>
  patientId && organizationId ? `${organizationId}/${patientId}` : undefined;

/**
 * The server's `mayTreat` for one patient at one practice, read when the surface opens and again on
 * `recheck`. An answer belongs to the patient and practice it was asked about: a change of either reads
 * as checking at once, and an answer that lands after the scope changed or the surface closed is dropped.
 */
export const useTreatmentAgreements = (
  patientId: string | undefined,
  organizationId: string | undefined,
  open: boolean,
) => {
  const { getConsentStatuses } = useOrgAuthorizationServiceContext();
  // Keyed on the scope alone, so a reader that loses its memo cannot turn this into a read per render.
  const readRef = useRef(getConsentStatuses);
  useEffect(() => {
    readRef.current = getConsentStatuses;
  }, [getConsentStatuses]);
  const [read, setRead] = useState<Read>({ check: CHECKING });
  // Only the newest read may land; an older answer arriving late must not reopen care.
  const latest = useRef(0);

  const recheck = useCallback(async () => {
    const asked = scopeOf(patientId, organizationId);
    if (!patientId || !organizationId || !asked) return;
    const request = ++latest.current;
    setRead({ scope: asked, check: CHECKING });
    try {
      const { mayTreat } = await readRef.current(patientId, organizationId);
      if (request === latest.current) setRead({ scope: asked, check: { state: "known", mayTreat: mayTreat === true } });
    } catch (error) {
      console.error("Failed to read whether this patient may be treated:", error);
      if (request === latest.current) setRead({ scope: asked, check: { state: "unreadable" } });
    }
  }, [patientId, organizationId]);

  useEffect(() => {
    if (!open) return undefined;
    void recheck();
    return () => {
      latest.current += 1;
      setRead({ check: CHECKING });
    };
  }, [open, recheck]);

  const scope = scopeOf(patientId, organizationId);
  const agreements: TreatmentAgreementsCheck = !scope
    ? { state: "missing-context" }
    : read.scope === scope ? read.check : CHECKING;
  return { agreements, recheck };
};
