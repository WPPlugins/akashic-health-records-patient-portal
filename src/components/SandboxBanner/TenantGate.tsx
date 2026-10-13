import type { ReactNode } from 'react';
import { useTenant } from '../../services/TenantService.tsx';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import { readInvitationToken } from '../ClinicianInvitationNotice/invitationToken';
import './TenantGate.css';

// admin-v2 "If Akashic cannot confirm the mode": a signed-in workspace is shown only once the API has
// said live or sandbox. Neither claim is made while checking or after a failed read; the server's own
// authorization is unchanged - this only withholds the page.
export const TenantGate = ({ children }: { children: ReactNode }) => {
    const { kind, settled, retry, noAccess, accessEnded } = useTenant();
    const { logout } = useAuthServiceContext();

    if (kind !== 'unknown') return <>{children}</>;

    if (settled === false) {
        return (
            <div className="sbx-unknown" role="status">
                <p>Checking which mode this is…</p>
            </div>
        );
    }

    // The gateway refused this identity here (NP-5 ruling). Usually the practice no longer lists them, but the same
    // deny covers a token or DPoP glitch, so it says "right now" and points at signing in again (Captain 08:14).
    // The same layout as the mode refusal; Sign out only, since asking again with this session is refused again.
    // An emailed invitation opened while signed in is remembered for the dashboard, which this screen
    // hides. This session holds no role here and cannot answer it; the link opened signed out can.
    if (noAccess && readInvitationToken()) {
        return (
            <div className="sbx-unknown" role="alert">
                <h2 className="ak-section-title">You have an invitation to this practice</h2>
                <p>To answer it, sign out, then open the invitation link from your email again.</p>
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue" onClick={() => logout()}>Sign out</button>
                </div>
            </div>
        );
    }

    // The token no longer names this practice, so the next sign-in lands here again; say it has ended.
    if (noAccess && accessEnded) {
        return (
            <div className="sbx-unknown" role="alert">
                <h2 className="ak-section-title">Your access to this practice has ended</h2>
                <p>The practice no longer lists you on its staff. If you should still have access, ask the practice&apos;s administrator.</p>
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue" onClick={() => logout()}>Sign out</button>
                </div>
            </div>
        );
    }

    if (noAccess) {
        return (
            <div className="sbx-unknown" role="alert">
                <h2 className="ak-section-title">You don&apos;t have access to this practice right now</h2>
                <p>Sign out and sign in again; if it continues, ask the practice&apos;s administrator.</p>
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue" onClick={() => logout()}>Sign out</button>
                </div>
            </div>
        );
    }

    return (
        <div className="sbx-unknown" role="alert">
            <h2 className="ak-section-title">We could not check which mode this is</h2>
            <p>We cannot safely show this workspace until the connection is checked. Try again. If it keeps failing, sign out and contact support.</p>
            <div className="sbx-actions">
                <button type="button" className="btn btn-blue-ghost" onClick={() => logout()}>Sign out</button>
                <button type="button" className="btn btn-blue" onClick={() => retry?.()}>Try again</button>
            </div>
        </div>
    );
};

export default TenantGate;
