import { StaffSandboxModeSetting } from '../../../../components/SandboxMode/StaffSandboxModeSetting';
import { FhirPractitionerDisplay } from '../../../../components/FhirPractitionerDisplay/FhirPractitionerDisplay';
import { usePractitionerServiceContext, useStaffPermissionServiceContext } from '../../../../services';
import UserEditPractitionerProfilePage from './UserEditPractitionerProfilePage/UserEditPractitionerProfilePage';

// The Profile tab. staff:manage edits; staff:view reads the same facts with no form and no acts,
// because the edit page assumes the authority to save and must not be handed to a viewer.
const StaffRecordProfile = () => {
    const { canManage } = useStaffPermissionServiceContext();
    const { practitionerState } = usePractitionerServiceContext();

    if (canManage('staff')) return <><StaffSandboxModeSetting roles={practitionerState?.roles ?? []} practitionerId={practitionerState?.practitioner.id ?? ''} /><UserEditPractitionerProfilePage /></>;
    if (!practitionerState?.practitioner) return null;

    return (
        <><StaffSandboxModeSetting roles={practitionerState.roles} practitionerId={practitionerState.practitioner.id ?? ''} /><FhirPractitionerDisplay
            practitioner={practitionerState.practitioner}
            roles={practitionerState.roles}
            showRoles
            asModal={false}
            showPatientActions={false}
        /></>
    );
};

export default StaffRecordProfile;
