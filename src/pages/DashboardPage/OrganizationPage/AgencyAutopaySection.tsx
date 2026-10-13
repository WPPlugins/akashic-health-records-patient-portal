import { useState } from 'react';
import { Button } from '../../../components/ui/button.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import { useContractorAutopayService, type AgencyAutopayArrangement } from '../../../services/ContractorAutopayService.tsx';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { formatDayMonthYear } from '../../../utils/dateUtils';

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
const AgencyAutopaySection = ({ arrangements }: { arrangements: AgencyAutopayArrangement[] }) => {
    const { acceptArrangement } = useContractorAutopayService();
    const [busy, setBusy] = useState<string>();
    const [error, setError] = useState<string>();

    const accept = async (arrangement: AgencyAutopayArrangement) => {
        setBusy(arrangement.contractorId);
        setError(undefined);
        try {
            window.location.assign(await acceptArrangement(arrangement.contractorId, arrangement.packageVersion, window.location.href));
        } catch (failure) {
            setError(relayServerFailure(failure, 'The contractor payment page could not be opened.'));
            setBusy(undefined);
        }
    };

    return (
        <div className="flex flex-col gap-3">
            {error && (
                <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
            {arrangements.map((arrangement) => (
                <div key={arrangement.contractorId} data-k09="agency-autopay" className="ak-card ak-card--panel flex flex-col gap-2">
                    <p className="ak-card__title">{arrangement.contractorName || 'Your contractor'}</p>
                    <p className="ak-status-line">{autopayStatus(arrangement)}</p>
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
                    {arrangement.status !== 'active' && (
                        <Button className="self-start" disabled={busy !== undefined} onClick={() => void accept(arrangement)}>
                            {busy === arrangement.contractorId ? 'Opening…' : arrangement.status === 'authorizing' ? 'Finish saving a card' : 'Accept and save a card'}
                        </Button>
                    )}
                </div>
            ))}
        </div>
    );
};

export default AgencyAutopaySection;
