// The user count behind the sign-in and sign-up routes lags a new administrator by seconds to minutes, so the tab
// that created one remembers it for that practice and both routes send it to sign-in meanwhile. Routing only: the
// server still decides who can sign in.
const KEY = 'akashic_founding_admin_created';

export const rememberFoundingAdmin = (organizationId: string | undefined) => {
    if (!organizationId) return;
    try { sessionStorage.setItem(KEY, organizationId); } catch { /* storage blocked: the count alone decides */ }
};

export const foundingAdminCreated = (organizationId: string | undefined): boolean => {
    if (!organizationId) return false;
    try { return sessionStorage.getItem(KEY) === organizationId; } catch { return false; }
};
