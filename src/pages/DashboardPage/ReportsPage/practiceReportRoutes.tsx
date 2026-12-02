import { Outlet, Route } from "react-router-dom";
import { deferredView } from "../../../components/DeferredView/DeferredView";
import { OnlyInWorkspaces } from "../../../components/SectionUnavailable/NotInThisWorkspace";
import { STAFF_WORKSPACES } from "../../../utils/staffRoleCatalog";

const ReportsPage = deferredView(() => import("./ReportsPage"));
const SchedulingReportPage = deferredView(() => import("./SchedulingReportPage"));
const PracticeReportPage = deferredView(() => import("./PracticeReportPage"));

const REPORTS_WORKSPACES = [STAFF_WORKSPACES.ADMIN];

// The staff menu, SchedulingReport and PracticeReport all require administrator access.
export const practiceReportRoutes = () => (
  <Route element={(
    <OnlyInWorkspaces
      workspaces={REPORTS_WORKSPACES}
      unavailableMessage="Ask a practice administrator if you need a report."
    >
      <Outlet />
    </OnlyInWorkspaces>
  )}>
    <Route path="reports" element={<ReportsPage />} />
    <Route path="reports/scheduling" element={<SchedulingReportPage />} />
    <Route path="reports/:kind" element={<PracticeReportPage />} />
  </Route>
);
