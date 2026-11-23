import { useCallback } from "react";
import type { Bundle, Schedule } from "fhir/r4";
import { environment } from "../../environments/environment";
import { useAuthServiceContext, useStaffPermissionServiceContext } from "../../services";
import { useHttpService } from "../../services/HttpService";
import type { PractitionerWithRoles } from "../../services/PractitionerService";
import { ownedRead, type ReadRequest } from "../../utils/ownedRead";
import { projectAssistantSetupHints, type AssistantSetupHints } from "../../utils/assistantSetupHints";

export const useAssistantSetupHints = () => {
  const { currentUser, currentOrganization } = useAuthServiceContext();
  const { canView } = useStaffPermissionServiceContext();
  const { get } = useHttpService();
  const practitionerId = currentUser?.fhir?.resourceType === "Practitioner" ? currentUser.fhir.id : undefined;
  const organizationId = currentOrganization?.id;

  return useCallback(async (question: ReadRequest): Promise<AssistantSetupHints | undefined> => {
    if (!practitionerId) return undefined;
    try {
      return await ownedRead(async (request) => {
        const transport = {
          organizationId,
          bypassOrganization: !organizationId,
          signal: AbortSignal.any([question.signal, request.signal]),
          admit: () => { question.admit(); request.admit(); },
        };
        const [practitioner, schedules] = await Promise.all([
          get<PractitionerWithRoles>(`${environment.fhirIdentityApi}/Practitioner/${encodeURIComponent(practitionerId)}`, transport).catch(() => undefined),
          organizationId && canView("schedules")
            ? get<Bundle<Schedule>>(`${environment.fhirBaseApi}/Schedule?${new URLSearchParams({ practitioner: practitionerId, _count: "100" })}`, transport).catch(() => undefined)
            : undefined,
        ]);
        return projectAssistantSetupHints({ practitionerId, organizationId, practitioner, schedules });
      }, { deadlineMs: 1500, owns: () => { question.admit(); return true; } });
    } catch {
      return undefined;
    }
  }, [practitionerId, organizationId, canView, get]);
};
