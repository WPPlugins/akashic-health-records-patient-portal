export type StaffInvitationSenderAction = 'start' | 'verify' | 'disable';

export type StaffInvitationSenderStatus = {
    state: 'off' | 'unavailable' | 'pending' | 'enabled';
    domain?: string;
    record?: { name: string; value: string };
};
