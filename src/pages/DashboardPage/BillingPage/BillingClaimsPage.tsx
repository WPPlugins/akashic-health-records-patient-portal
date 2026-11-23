import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { environment } from '../../../environments/environment';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { insuranceUnavailableStatuses, isInsuranceRouteUnavailable } from '../../../utils/insuranceRouteAvailability';
import { formatMoney } from '../../../utils/money';
import { viewerEpoch } from '../../../utils/writeThroughHold';
import { billingClaimsApiPath, useBillingClaimsAccess } from './useBillingClaimsAccess';

const statusLabels = {
    submitted: 'Submitted',
    'not-sent': 'Not sent',
    unconfirmed: 'Not sure it was sent',
    received: 'Received',
    accepted: 'Accepted',
    rejected: 'Rejected',
    paid: 'Paid',
    adjudicated: 'Processed',
    denied: 'Denied',
    'needs-review': 'Needs review',
} as const;

type Claim = {
    id: string;
    patient: { name: string };
    visitDate: string;
    payer: { name: string };
    status: keyof typeof statusLabels;
    paidCents: number | null;
    patientOwesCents: number | null;
    denialReason: string | null;
};

type ClaimsPage = { claims: Claim[]; nextCursor: string | null };
type ClaimsView = ClaimsPage & { loading: boolean; error: boolean; refused: boolean };

const money = (cents: number | null) =>
    typeof cents === 'number' && Number.isSafeInteger(cents) && cents >= 0 ? formatMoney(cents) : 'Not reported';

const denialReason = (claim: Claim) => claim.denialReason?.trim()
    || (claim.status === 'denied' || claim.status === 'rejected' ? 'No reason reported' : '—');

const statusLabel = (status: Claim['status']) => Object.prototype.hasOwnProperty.call(statusLabels, status)
    ? statusLabels[status] : 'Status unavailable';

function PracticeClaims({ organizationId, entitled }: { organizationId: string; entitled: boolean }) {
    const { get } = useHttpService();
    const [request, setRequest] = useState<{ cursor: string | null }>({ cursor: null });
    const [view, setView] = useState<ClaimsView>({
        claims: [], nextCursor: null, loading: true, error: false, refused: false,
    });

    useEffect(() => {
        const controller = new AbortController();
        const viewer = viewerEpoch();
        const admit = () => {
            if (controller.signal.aborted || viewerEpoch() !== viewer) throw new Error('Claims view changed');
        };
        const query = request.cursor ? '?' + new URLSearchParams({ cursor: request.cursor }) : '';
        const load = async () => {
            try {
                const page = await get<ClaimsPage>(`${environment.fhirBaseApi}${billingClaimsApiPath}${query}`, {
                    organizationId, signal: controller.signal, admit, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses,
                });
                admit();
                if (!Array.isArray(page?.claims) || (page.nextCursor !== null
                    && (typeof page.nextCursor !== 'string' || !page.nextCursor || page.nextCursor === request.cursor))) {
                    throw new Error('Invalid claims page');
                }
                setView(previous => {
                    const byId = new Map((request.cursor ? previous.claims : []).map(claim => [claim.id, claim]));
                    for (const claim of page.claims) byId.set(claim.id, claim);
                    return { ...page, claims: [...byId.values()], loading: false, error: false, refused: false };
                });
            } catch (error) {
                if (controller.signal.aborted || viewerEpoch() !== viewer) return;
                const refused = isInsuranceRouteUnavailable(error) || (error instanceof HttpError && error.status === 401);
                setView(previous => refused
                    ? { claims: [], nextCursor: null, loading: false, error: false, refused: true }
                    : { ...previous, loading: false, error: true });
            }
        };
        void load();
        return () => controller.abort();
    }, [get, organizationId, request]);

    const load = (cursor: string | null) => {
        setView(previous => ({ ...previous, loading: true, error: false }));
        setRequest({ cursor });
    };

    if (view.refused) return <Navigate to="/dashboard/billing/overview" replace />;
    if (!entitled && !view.claims.length) return view.loading ? null : <Navigate to="/dashboard/billing/overview" replace />;

    return (
        <div>
            <h1 className="ak-page-title">Claims</h1>
            <div className="ak-page-body space-y-4" aria-busy={view.loading}>
                {view.claims.length > 0 && (
                    <div className="ak-card ak-card--panel ak-table-wrap">
                        <table className="ak-table" aria-label="Insurance claims">
                            <thead>
                                <tr>
                                    <th scope="col">Patient</th>
                                    <th scope="col">Visit date</th>
                                    <th scope="col">Payer</th>
                                    <th scope="col">Status</th>
                                    <th scope="col" className="ak-table__num">Paid by insurer</th>
                                    <th scope="col" className="ak-table__num">Patient owes</th>
                                    <th scope="col">Denial reason</th>
                                </tr>
                            </thead>
                            <tbody>
                                {view.claims.map(claim => (
                                    <tr key={claim.id}>
                                        <th scope="row">{claim.patient.name}</th>
                                        <td>{claim.visitDate}</td>
                                        <td>{claim.payer.name}</td>
                                        <td>{statusLabel(claim.status)}</td>
                                        <td className="ak-table__num">{money(claim.paidCents)}</td>
                                        <td className="ak-table__num">{money(claim.patientOwesCents)}</td>
                                        <td>{denialReason(claim)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {view.loading && <p role="status">Loading claims…</p>}
                {!view.loading && !view.error && !view.claims.length && !view.nextCursor && (
                    <p>No insurance claims yet.</p>
                )}
                {view.error && (
                    <div>
                        <p role="alert">We could not load claims.</p>
                        <button type="button" className="btn btn-blue-ghost" onClick={() => load(request.cursor)}>
                            Try again
                        </button>
                    </div>
                )}
                {view.nextCursor && !view.error && (
                    <button type="button" className="btn btn-blue-ghost" disabled={view.loading} onClick={() => load(view.nextCursor)}>
                        Load more claims
                    </button>
                )}
            </div>
        </div>
    );
}

export default function BillingClaimsPage() {
    const { organizationId, generation, entitled, canRead, loading } = useBillingClaimsAccess();
    if (loading) return <p role="status">Loading billing access…</p>;
    if (!canRead || !organizationId) return <Navigate to="/dashboard/billing/overview" replace />;
    return <PracticeClaims key={`${organizationId}|${generation}`} organizationId={organizationId} entitled={entitled} />;
}
