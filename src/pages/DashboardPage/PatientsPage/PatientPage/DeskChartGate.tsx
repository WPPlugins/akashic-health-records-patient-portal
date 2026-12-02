import type { ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useAuthServiceContext } from "../../../../services/AuthService.tsx";
import { isDeskOnlyAt } from "../../../../utils/staffRoleCatalog";
import AppSpinner from "../../../../components/AppSpinner/AppSpinner.tsx";
import FrontDeskPatientQuickView from "../../ReceptionistHomePage/FrontDeskPatientQuickView.tsx";

/**
 * A chart address typed or bookmarked by a desk-only caller shows the desk's patient view, not the clinical chart
 * (whose reads the server refuses them, and whose Order they may not use). The list already opens that view for
 * them; this is the same for the address. Waits for the practice, so no clinical read starts before it is known.
 */
export const DeskChartGate = ({ children }: { children: ReactNode }) => {
  const { currentUser, currentOrganization, practitionerRoles, getCognitoGroup } = useAuthServiceContext();
  const { id } = useParams();
  const navigate = useNavigate();

  if (currentUser?.fhir?.resourceType !== "Practitioner") return <>{children}</>;
  if (!currentOrganization?.id) return <AppSpinner />;
  if (id && isDeskOnlyAt(practitionerRoles ?? [], currentOrganization.id, getCognitoGroup)) {
    return <FrontDeskPatientQuickView patientId={id} onClose={() => navigate("/dashboard/patients")} />;
  }
  return <>{children}</>;
};
