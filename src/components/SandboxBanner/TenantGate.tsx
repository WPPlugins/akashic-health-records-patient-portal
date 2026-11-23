import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTenant } from '../../services/TenantService.tsx';
import { useAuthServiceContext } from '../../services/AuthService.tsx';
import { useOrganizationOwnerService } from '../../services/OrganizationOwnerService.tsx';
import { readInvitationToken } from '../ClinicianInvitationNotice/invitationToken';
import OrganizationOwnerNotice from '../OrganizationOwnerNotice/OrganizationOwnerNotice';
import { myInvitationCallsFor, type MyInvitation } from '../../services/clinicianInvitationEntry';
import { InvitedBack } from '../InvitedBack/InvitedBack';
import { STAFF_WORKSPACES } from '../../utils/staffRoleCatalog';
import { getDefaultDashboardPath } from '../../utils/staffLanding';
import { AgencyTermsGate } from '../AgencyTermsGate/AgencyTermsGate';
import { agencyGrantFor } from '../../utils/agencyGrant';
import './TenantGate.css';

// What the owner read said for a member the gateway refused here. `claim`: nobody owns the practice. `owned`:
// somebody does, so the way back is their re-admission. `refused`: the read was refused too; the screens below stand.
// `held`: no answer (a failure, or no boolean `needsOwner`), which says nothing about the owner, so no claim.
type OwnerRecovery = 'checking' | 'claim' | 'owned' | 'refused' | 'held';

// A member whose roles here are all unproved is refused /tenant, yet the authorizer admits them to exactly the
// owner read, claim and confirm. So once the gateway has refused, ask the owner read.
const useOwnerRecovery = (organizationId: string | undefined) => {
    const { fetchOwner } = useOrganizationOwnerService();
    const [answer, setAnswer] = useState<{ organizationId: string; attempt: number; recovery: OwnerRecovery } | undefined>(undefined);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!organizationId) return;
        let live = true;
        const settle = (recovery: OwnerRecovery) => { if (live) setAnswer({ organizationId, attempt, recovery }); };
        fetchOwner(organizationId)
            .then((state) => {
                const needsOwner = (state as { needsOwner?: unknown } | undefined)?.needsOwner;
                settle(needsOwner === true ? 'claim' : needsOwner === false ? 'owned' : 'held');
            })
            .catch((error: unknown) => settle((error as { status?: unknown } | null)?.status === 403 ? 'refused' : 'held'));
        return () => { live = false; };
    }, [organizationId, attempt, fetchOwner]);

    const recovery: OwnerRecovery = !organizationId
        ? 'refused'
        : answer?.organizationId === organizationId && answer.attempt === attempt ? answer.recovery : 'checking';
    return { recovery, askAgain: () => setAttempt((n) => n + 1) };
};

// A member the practice no longer lists may have been invited back. The server finds that invitation through
// their own verified login email; a failed read finds none, and the screens below stand.
const useMyInvitation = (organizationId: string | undefined): MyInvitation | null | 'checking' => {
    const { getValidToken } = useAuthServiceContext();
    const [answer, setAnswer] = useState<{ organizationId: string; found: MyInvitation | null } | undefined>(undefined);

    useEffect(() => {
        if (!organizationId) return;
        const controller = new AbortController();
        const settle = (found: MyInvitation | null) => { if (!controller.signal.aborted) setAnswer({ organizationId, found }); };
        getValidToken()
            .then((accessToken) => accessToken
                ? myInvitationCallsFor({ accessToken }, organizationId).findMyInvitation(controller.signal)
                : null)
            .then(settle, () => settle(null));
        return () => controller.abort();
    }, [organizationId, getValidToken]);

    if (!organizationId) return null;
    return answer?.organizationId === organizationId ? answer.found : 'checking';
};

// Contractor staff are refused here until they accept the contractor Terms, while their own profile still opens.
// Their sign-in names the practice that gave their contractor the role, so that refusal is answered with the Terms.
const useAgencyGrant = (organizationId: string | undefined): boolean | 'checking' => {
    const { getValidToken } = useAuthServiceContext();
    const [answer, setAnswer] = useState<{ organizationId: string; grant: boolean } | undefined>(undefined);
    useEffect(() => {
        if (!organizationId) return;
        let live = true;
        getValidToken()
            .then((accessToken) => agencyGrantFor(accessToken, organizationId) !== undefined, () => false)
            .then((grant) => { if (live) setAnswer({ organizationId, grant }); });
        return () => { live = false; };
    }, [organizationId, getValidToken]);
    if (!organizationId) return false;
    return answer?.organizationId === organizationId ? answer.grant : 'checking';
};
// admin-v2 "If Akashic cannot confirm the mode": a signed-in workspace is shown only once the API has
// said live or sandbox. Neither claim is made while checking or after a failed read; the server's own
// authorization is unchanged - this only withholds the page.
export const TenantGate = ({ children }: { children: ReactNode }) => {
    const { kind, settled, retry, noAccess, accessEnded } = useTenant();
    const { logout, wpOrganization, activateWorkspace } = useAuthServiceContext();
    // A new owner starts where the setup list is, not in the workspace they held before the claim.
    // The workspace is still checked against their roles once those load.
    const ownershipTaken = () => {
        activateWorkspace(STAFF_WORKSPACES.ADMIN);
        window.location.hash = '#' + getDefaultDashboardPath(STAFF_WORKSPACES.ADMIN);
        retry?.();
    };
    const organizationId = noAccess ? wpOrganization?.current?.id : undefined;
    const { recovery, askAgain } = useOwnerRecovery(organizationId);
    const mine = useMyInvitation(organizationId);
    const agency = useAgencyGrant(organizationId);
    const [declinedId, setDeclinedId] = useState<string | undefined>(undefined);
    const decline = useCallback((invitationId: string) => setDeclinedId(invitationId), []);

    if (kind !== 'unknown') return <>{children}</>;

    if (settled === false) {
        return (
            <div className="sbx-unknown" role="status">
                <p>Loading…</p>
            </div>
        );
    }

    // The gateway refused this identity here (NP-5 ruling). Usually the practice no longer lists them, but the same
    // deny covers a token or DPoP glitch, so it says "right now" and points at signing in again (Captain 08:14).
    // The same layout as the mode refusal; Sign out only, since asking again with this session is refused again.
    // An emailed invitation opened while signed in is remembered for the dashboard, which this screen
    // hides. This session holds no role here and cannot answer it; the link opened signed out can.
    if (noAccess && agency === true) return <AgencyTermsGate />;
    if (noAccess && (mine === 'checking' || agency === 'checking')) {
        return (
            <div className="sbx-unknown" role="status">
                <p>Checking your access to this practice…</p>
            </div>
        );
    }

    // Invited back: the invitation, with Accept and join, instead of the refusal.
    if (noAccess && mine && mine !== 'checking' && organizationId && declinedId !== mine.id) {
        return (
            <div className="sbx-unknown">
                <InvitedBack invitation={mine} organizationId={organizationId} onDeclined={decline} onOpened={() => retry?.()} />
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue-ghost" onClick={() => logout()}>Sign out</button>
                </div>
            </div>
        );
    }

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

    if (noAccess && recovery === 'checking') {
        return (
            <div className="sbx-unknown" role="status">
                <p>Checking your access to this practice…</p>
            </div>
        );
    }

    // Nobody owns the practice: the owner notice offers this member the claim (a code to the practice's own
    // recorded address, then the attestation). It is the same notice the dashboard shows, read for this practice.
    if (noAccess && recovery === 'claim' && organizationId) {
        return (
            <div className="sbx-unknown">
                {/* The server admits the new owner with the confirm; the gate's /tenant answer predates it. */}
                <OrganizationOwnerNotice organizationId={organizationId} canNominate={false} candidates={[]} onOwnershipTaken={ownershipTaken} />
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue-ghost" onClick={() => logout()}>Sign out</button>
                </div>
            </div>
        );
    }

    if (noAccess && recovery === 'held') {
        return (
            <div className="sbx-unknown" role="alert">
                <h2 className="ak-section-title">We could not check whether this practice needs an owner</h2>
                <p>Your sign-in doesn&apos;t include a current staff role here. Try again; if it keeps failing, ask the practice&apos;s administrator.</p>
                <div className="sbx-actions">
                    <button type="button" className="btn btn-blue-ghost" onClick={() => logout()}>Sign out</button>
                    <button type="button" className="btn btn-blue" onClick={askAgain}>Try again</button>
                </div>
            </div>
        );
    }

    // The practice has an owner: the way back is their re-admission, never a claim.
    const readmission = noAccess && recovery === 'owned'
        ? <p>This practice has an owner. Ask them to add you back to the staff.</p>
        : null;

    // The token names no current role here: ended, or not started yet. Nothing here tells which, so the
    // wording claims neither, and does not offer another sign-in, which would land here again.
    if (noAccess && accessEnded) {
        return (
            <div className="sbx-unknown" role="alert">
                <h2 className="ak-section-title">You don&apos;t have a current role at this practice</h2>
                <p>Your sign-in doesn&apos;t include a current staff role here. If you think you should have access, ask the practice&apos;s administrator.</p>
                {readmission}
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
                {readmission}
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
