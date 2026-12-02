import { useEffect, useState } from 'react';
import { environment } from '../../../environments/environment';
import { useInsuranceBillingEntitlement } from '../../../hooks/useInsuranceBillingEntitlement';
import { useRereadOnReturn } from '../../../hooks/useRereadOnReturn';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useCapabilityServiceContext } from '../../../services/CapabilityService';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { useActiveWorkspaceIfProvided } from '../../../services/StaffPermissionService';
import { insuranceUnavailableStatuses, isInsuranceRouteUnavailable } from '../../../utils/insuranceRouteAvailability';
import { formatMoney } from '../../../utils/money';
import { useSaveScope } from '../../../utils/saveOperation';
import { STAFF_WORKSPACES } from '../../../utils/staffRoleCatalog';
import { viewerEpoch } from '../../../utils/writeThroughHold';
import { formatRange } from '../ReportsPage/reportPeriod';

type DateRange = { start: string; end: string };
type Usage = { checks: number; claims: number; paymentReports: number; costCents: number };
type Read = { state: 'loading' | 'error' | 'unavailable' | 'hidden' } | { state: 'ready'; usage: Usage };
const path = '/Stripe/insurance-usage';

function utcDate(value: unknown) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : undefined;
}

function matchesPeriod(period: Partial<DateRange> | undefined, requested?: DateRange) {
    const start = utcDate(period?.start);
    const end = utcDate(period?.end);
    if (!start || !end || !period || start > end) return false;
    if (requested) return period.start === requested.start && period.end === requested.end;
    if (start.getUTCDate() !== 1 || start.getUTCMonth() !== end.getUTCMonth()
        || start.getUTCFullYear() !== end.getUTCFullYear()) return false;
    end.setUTCDate(end.getUTCDate() + 1);
    return end.getUTCDate() === 1;
}

function readUsage(value: unknown, range?: DateRange): Usage {
    const usage = value as (Partial<Usage> & { period?: Partial<DateRange> }) | null;
    const { period, checks, claims, paymentReports, costCents } = usage ?? {};
    if (!matchesPeriod(period, range) || typeof checks !== 'number' || typeof claims !== 'number'
        || typeof paymentReports !== 'number' || typeof costCents !== 'number'
        || ![checks, claims, paymentReports, costCents].every(count => Number.isSafeInteger(count) && count >= 0)) {
        throw new Error('Insurance usage is unavailable');
    }
    return { checks, claims, paymentReports, costCents };
}

function PracticeUsage({ organizationId, range, refresh }: { organizationId: string; range?: DateRange; refresh: number }) {
    const { get } = useHttpService();
    const [read, setRead] = useState<Read>({ state: 'loading' });
    const [retry, setRetry] = useState(0);
    const start = range?.start;
    const end = range?.end;
    const query = start && end ? '?' + new URLSearchParams({ start, end }) : '';
    const scope = useSaveScope(organizationId + query);
    useRereadOnReturn(() => setRetry(prev => prev + 1));

    useEffect(() => {
        const operation = scope.start();
        setRead({ state: 'loading' });
        const requested = start && end ? { start, end } : undefined;
        const load = async () => {
            try {
                const answer = await operation.step(() => get<unknown>(environment.fhirBaseApi + path + query, {
                    organizationId, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
                }));
                const usage = readUsage(answer, requested);
                setRead({ state: 'ready', usage });
            } catch (error) {
                if (!operation.belongs()) return;
                if (isInsuranceRouteUnavailable(error)) {
                    setRead({ state: 'hidden' });
                } else if (requested && error instanceof HttpError && error.status === 422
                    && (error.body as { code?: unknown } | null)?.code === 'USAGE_RANGE_UNAVAILABLE') {
                    setRead({ state: 'unavailable' });
                } else {
                    setRead({ state: 'error' });
                }
            } finally {
                operation.retire();
            }
        };
        void load();
        return () => operation.retire();
    }, [end, get, organizationId, query, refresh, retry, scope, start]);

    if (read.state === 'hidden') return null;
    const title = range ? 'Insurance claims usage' : 'Insurance claims this month';
    return (
        <section className="ak-card ak-card--panel mb-4 space-y-2" aria-label={title}>
            <h3 className="ak-card__title">{title}</h3>
            {range && <p className="ak-card__meta">{formatRange(range.start, range.end)} · All locations · UTC</p>}
            {read.state === 'ready' && (
                <>
                    <dl className="ak-facts">
                        <div className="ak-facts__item"><dt>Billed eligibility checks</dt><dd>{read.usage.checks.toLocaleString()}</dd></div>
                        <div className="ak-facts__item"><dt>Claims</dt><dd>{read.usage.claims.toLocaleString()}</dd></div>
                        <div className="ak-facts__item"><dt>Payment reports</dt><dd>{read.usage.paymentReports.toLocaleString()}</dd></div>
                        <div className="ak-facts__item"><dt>Total cost</dt><dd>{formatMoney(read.usage.costCents)}</dd></div>
                    </dl>
                    <p className="ak-card__meta">Test checks are free.</p>
                </>
            )}
            {read.state === 'loading' && <p role="status">Loading insurance claims usage…</p>}
            {read.state === 'unavailable' && <p role="status">We do not have insurance claims usage for part of this date range.</p>}
            {read.state === 'error' && (
                <div className="space-y-2">
                    <p role="alert">We could not load insurance claims usage.</p>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => setRetry(prev => prev + 1)}>Try again</button>
                </div>
            )}
        </section>
    );
}

function AuthorizedUsage({ range, refresh, authorizedPractice }: { range?: DateRange; refresh: number; authorizedPractice: string }) {
    const { currentOrganization, actingAs } = useAuthServiceContext();
    const organizationId = currentOrganization?.id;
    const entitled = useInsuranceBillingEntitlement(organizationId ?? null);
    if (actingAs || organizationId !== authorizedPractice || !entitled) return null;
    const key = [organizationId, viewerEpoch(), range?.start, range?.end].join('|');
    return <PracticeUsage key={key} organizationId={organizationId} range={range} refresh={refresh} />;
}

export default function InsuranceUsageSection({ range, refresh = 0 }: { range?: DateRange; refresh?: number }) {
    const activeWorkspace = useActiveWorkspaceIfProvided();
    const capability = useCapabilityServiceContext();
    if (!capability.organizationId || capability.mayCall('GET', path) !== true
        || (range && activeWorkspace !== STAFF_WORKSPACES.ADMIN)) return null;
    return <AuthorizedUsage range={range} refresh={refresh} authorizedPractice={capability.organizationId} />;
}
