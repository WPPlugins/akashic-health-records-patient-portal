import { useRef, useState } from 'react';
import { Button } from '../../../components/ui/button.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { useContractorAutopayService, type AgencyAutopayArrangement } from '../../../services/ContractorAutopayService.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { paymentReturnSubject, retainPaymentReturn } from '../../../utils/paymentReturnSession';
import { formatDayMonthYear } from '../../../utils/dateUtils';
import { isSaveRetired, SaveRetiredError, useSaveScope } from '../../../utils/saveOperation';
import {
    autopayHolder, autopayStorageAvailable, newAutopayOperationId, readAutopayHold, replaceAutopayHold,
    useAutopayHolds, writeAutopayHold, type AutopayHold, type AutopaySetupResult,
} from '../../../utils/autopaySetup';

const money = (cents: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(cents / 100);

/** The formula the practice accepts: its own final Akashic bill, the agency's markup, and fixed services. */
export const autopayFormula = (arrangement: Pick<AgencyAutopayArrangement, 'markup'>): string => {
    const markup = arrangement.markup;
    return 'Your final Akashic bill'
        + (markup.type === 'percent' ? ' + ' + markup.basisPoints / 100 + '%' : markup.type === 'flat' ? ' + ' + money(markup.cents) : '')
        + ' each month';
};

export const autopayStatus = (arrangement: AgencyAutopayArrangement): string =>
    arrangement.status === 'active'
        ? 'Auto-pay active' + (arrangement.card ? ' · ' + arrangement.card.brand + ' ending ' + arrangement.card.last4 : '')
            + (arrangement.activatedAt ? ' · since ' + formatDayMonthYear(arrangement.activatedAt) : '')
        : arrangement.status === 'authorizing' ? 'Accepted · waiting for a saved card' : 'Offered · waiting for you';

/** One agency's offer, accepted here by an administrator; the card itself is saved on the agency's Stripe page. */
const AgencyAutopaySection = ({ arrangements, organizationId, viewerId, canManage, mayAccept = true }: {
    arrangements: AgencyAutopayArrangement[];
    organizationId: string;
    viewerId: string;
    canManage: boolean;
    mayAccept?: boolean;
}) => {
    const { acceptArrangement, checkSetup, continueSetup } = useContractorAutopayService();
    const { credentialEpoch, actingAs } = useAuthServiceContext();
    const [busy, setBusy] = useState<string>();
    const [error, setError] = useState<string>();
    const [results, setResults] = useState<Record<string, AutopaySetupResult>>({});
    const [opening] = useState(newAutopayOperationId);
    const working = useRef(false);
    const scope = useSaveScope(JSON.stringify([organizationId, viewerId, canManage, mayAccept, opening, arrangements]), () => {
        working.current = false; setBusy(undefined); setError(undefined); setResults({});
    });
    useAutopayHolds();

    const run = async (arrangement: AgencyAutopayArrangement, action: 'accept' | 'check' | 'continue') => {
        if (working.current || !canManage || !organizationId || !viewerId) return;
        const holder = autopayHolder(viewerId, organizationId, arrangement.contractorId);
        const held = readAutopayHold(holder);
        const known = results[arrangement.contractorId] ?? arrangement.setup;
        if (action === 'accept' && (!mayAccept || held || arrangement.status === 'active' || !arrangement.offerIdentity)) return;
        const operationId = held?.operationId ?? (action === 'accept' ? newAutopayOperationId() : known?.operationId);
        if (!operationId) { setError('We could not check this setup. Check contractor auto-pay before you accept again.'); return; }
        const attempt: AutopayHold = { operationId, opening, attempt: newAutopayOperationId(), sent: held?.sent === true || action !== 'accept' };
        writeAutopayHold(holder, attempt);
        working.current = true;
        setBusy(arrangement.contractorId);
        setError(undefined);
        const operation = scope.start();
        let sent = false;
        const transport = {
            ...operation.transport, organizationId,
            admit: () => {
                operation.admit();
                const current = readAutopayHold(holder);
                if (!current || current.operationId !== operationId || current.opening !== opening || current.attempt !== attempt.attempt) throw new SaveRetiredError();
            },
            onSend: () => { sent = true; replaceAutopayHold(holder, attempt, { ...attempt, sent: true }); },
        };
        try {
            const result = await operation.step(() => action === 'accept'
                ? acceptArrangement(arrangement.contractorId, { operationId, offerIdentity: arrangement.offerIdentity, packageVersion: arrangement.packageVersion }, transport)
                : action === 'continue' ? continueSetup(arrangement.contractorId, operationId, transport) : checkSetup(arrangement.contractorId, operationId, transport));
            operation.admit();
            const current = readAutopayHold(holder);
            if (!current || current.attempt !== attempt.attempt || current.opening !== opening || current.operationId !== operationId) return;
            setResults((prior) => ({ ...prior, [arrangement.contractorId]: result }));
            if (((result.state === 'active' || result.state === 'expired') && !result.evidencePending) || (result.state === 'refused' && result.admitted === false)) {
                replaceAutopayHold(holder, attempt, undefined);
            } else {
                replaceAutopayHold(holder, attempt, { ...attempt, operationId: result.operationId, sent: true });
            }
            if (result.state === 'ready' && result.url) {
                operation.admit();
                // Stripe sends the owner back to this page; without this the signed-in owner is told to switch account.
                const back = new URL(window.location.href); back.hash = '/dashboard/organization/account';
                try { retainPaymentReturn(back.href, credentialEpoch, paymentReturnSubject(actingAs?.relatedPersonId)); } catch { /* The return then asks for sign-in. */ }
                window.location.assign(result.url);
            }
            if (result.state === 'pending') setError('We cannot confirm this setup yet. Check contractor auto-pay before you accept again.');
            if (result.state === 'refused') setError(result.message || 'This offer could not be accepted. Check its current terms before trying again.');
        } catch (failure) {
            if (!operation.belongs() || isSaveRetired(failure)) return;
            const admitted = (failure as { body?: { admitted?: unknown } } | null)?.body?.admitted;
            const refused = action === 'accept' && admitted === false;
            if ((!sent && !attempt.sent) || refused) replaceAutopayHold(holder, attempt, undefined);
            setError(!refused && (sent || attempt.sent)
                ? 'We are not sure this setup finished. Check contractor auto-pay before you accept again.'
                : relayServerFailure(failure, 'The contractor payment page could not be opened.'));
        } finally {
            if (!sent && !attempt.sent) replaceAutopayHold(holder, attempt, undefined);
            if (operation.belongs()) { working.current = false; setBusy(undefined); }
            operation.retire();
        }
    };

    return (
        <div className="flex flex-col gap-3">
            {!autopayStorageAvailable() && <p role="status">This browser could not keep the setup details. Check contractor auto-pay before you accept again.</p>}
            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {arrangements.map((arrangement) => {
                const held = readAutopayHold(autopayHolder(viewerId, organizationId, arrangement.contractorId));
                const result = results[arrangement.contractorId] ?? arrangement.setup;
                const active = result?.state === 'active' || arrangement.status === 'active';
                const pending = Boolean(held || (result ? result.state !== 'expired' && result.state !== 'refused' : arrangement.status === 'authorizing'));
                return (
                <div key={arrangement.contractorId} data-k09="agency-autopay" className="ak-card ak-card--panel flex flex-col gap-2">
                    <p className="ak-card__title">{arrangement.contractorName || 'Your contractor'}</p>
                    <p className="ak-status-line">{result?.state === 'active' && arrangement.status !== 'active' ? 'Auto-pay active' : autopayStatus(arrangement)}</p>
                    {result?.state === 'stale' || result?.state === 'needsReview' ? <p role="status">The original setup needs review before another card can be saved.</p> : null}
                    {result?.state === 'expired' && <p role="status">The previous card setup expired. Review these terms before accepting again.</p>}
                    {result?.evidencePending && <p role="status">The setup record is still being confirmed. This is not a charge confirmation.</p>}
                    <p className="ak-card__description">{autopayFormula(arrangement)}</p>
                    {arrangement.lines.length > 0 && (
                        <ul className="flex flex-col gap-1">
                            {arrangement.lines.map((line) => (
                                <li key={line.description} className="ak-card__description flex justify-between gap-3">
                                    <span>{line.description}</span>
                                    <span>{money(line.monthlyCents)} / month</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="ak-card__meta">
                        The contractor charges this on its own Stripe account after each Akashic bill is final.
                        It never changes your Akashic subscription, and changing its markup or services needs your consent again.
                    </p>
                    {canManage && (!active || held || result?.evidencePending) && (pending ? (
                        <div className="flex gap-2">
                            <Button disabled={busy !== undefined} onClick={() => void run(arrangement, 'check')}>Check setup</Button>
                            {result?.canContinue && <Button disabled={busy !== undefined} onClick={() => void run(arrangement, 'continue')}>{result.evidencePending && (result.state === 'active' || result.state === 'expired') ? 'Finish confirming setup' : 'Continue saving a card'}</Button>}
                        </div>
                    ) : <Button className="self-start" disabled={busy !== undefined || !mayAccept} onClick={() => void run(arrangement, 'accept')}>
                        {busy === arrangement.contractorId ? 'Opening…' : 'Accept and save a card'}
                    </Button>)}
                </div>
                );
            })}
        </div>
    );
};

export default AgencyAutopaySection;
