import { deferredView } from "../../../../components/DeferredView/DeferredView";
import type { ComponentType } from 'react';
import { Navigate, Route } from 'react-router-dom';
import type { StaffPermissionSection } from '../../../../utils/staffAccess';
const UserPage = deferredView(() => import("./UserPage"));
const StaffRecordProfile = deferredView(() => import("./StaffRecordProfile"));
const StaffWorkspacesPage = deferredView(() => import("./StaffWorkspacesPage/StaffWorkspacesPage"));
const StaffRecordRoles = deferredView(() => import("./StaffRecordRoles"));
const StaffRecordServices = deferredView(() => import("./StaffRecordServices"));
const EditPractitionerRolePage = deferredView(() => import("./PractitionerRolesPage/PractitionerRolePage/PractitionerRolePage"));
const StaffPatientBookingPage = deferredView(() => import("./StaffPatientBookingPage/StaffPatientBookingPage"));

type StaffGuard = ComponentType<{ section: StaffPermissionSection; manage?: boolean }>;

// The staff record. staff:view opens the record shell and reads Profile, Roles and Services; each of
// those picks the editor only for staff:manage, and every other tab stays staff:manage outright. Takes the guard so a test can mount the real tree.
export const staffRecordRoutes = (Guard: StaffGuard) => (
    <Route element={<Guard section="staff" />}>
        <Route path="staff/:practitionerId" element={<UserPage />}>
            <Route index element={<Navigate to="profile" />} />
            <Route path="profile" element={<StaffRecordProfile />} />
            <Route path="roles" element={<StaffRecordRoles />} />
            <Route path="services" element={<StaffRecordServices />} />
            {/* A delegated staff:manage workspace (e.g. HR) onboards staff on these tabs. Admin-workspace
                GRANTING is guarded inside StaffWorkspacesPage (non-admins cannot add or remove Admin). */}
            <Route element={<Guard section="staff" manage />}>
                <Route path="workspaces" element={<StaffWorkspacesPage />} />
                <Route path="roles/:practitionerRoleId" element={<EditPractitionerRolePage />} />
                {/* Read-only report of what patients can book with this provider; it changes nothing. */}
                <Route path="patient-booking" element={<StaffPatientBookingPage />} />
            </Route>
        </Route>
    </Route>
);
