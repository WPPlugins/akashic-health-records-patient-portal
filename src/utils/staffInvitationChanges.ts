export const STAFF_INVITATION_CHANGED = 'com.akashichealthrecords.fhir.clinicianinvitation.updated';
const listeners = new Set<(organizationId: string) => void>();

export const notifyStaffInvitationsChanged = (organizationId: string) => {
    listeners.forEach(listener => listener(organizationId));
};

export const onStaffInvitationsChanged = (listener: (organizationId: string) => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
