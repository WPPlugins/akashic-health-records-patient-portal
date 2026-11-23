import { useEffect } from 'react';
import { useWebSocketServiceContext } from '../../services/WebSocketService';
import { useAuthServiceContext } from '../../services/AuthService';
import { notifyStaffInvitationsChanged, STAFF_INVITATION_CHANGED } from '../../utils/staffInvitationChanges';

export const StaffInvitationUpdates = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { wpOrganization } = useAuthServiceContext();
    useEffect(() => {
        const changed = (event: unknown) => {
            const organizationId = (event as { organizationid?: unknown } | null)?.organizationid;
            if (typeof organizationId === 'string' && organizationId === wpOrganization.current?.id) {
                notifyStaffInvitationsChanged(organizationId);
            }
        };
        subscribe(STAFF_INVITATION_CHANGED, changed);
        return () => unsubscribe(STAFF_INVITATION_CHANGED, changed);
    }, [subscribe, unsubscribe, wpOrganization]);
    return null;
};
