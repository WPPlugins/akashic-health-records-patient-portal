import { usePresenceContext } from '../../services/PresenceService';
import { cn } from '../../lib/utils';

type PresenceDotProps = {
    reference: string;
    showOffline?: boolean;
    showLabel?: boolean;
    className?: string;
};

// Small online/offline indicator keyed by a FHIR reference (e.g. "Practitioner/123").
// Green when online; hidden when offline unless `showOffline` is set (then a muted gray dot).
const PresenceDot = ({ reference, showOffline = false, showLabel = false, className }: PresenceDotProps) => {
    const { isOnline } = usePresenceContext();
    const online = isOnline(reference);

    if (!online && !showOffline) {
        return null;
    }

    const label = online ? 'Online' : 'Offline';
    const dotClass = cn(
        'inline-block h-2 w-2 shrink-0 rounded-full',
        online ? 'bg-[var(--success)]' : 'bg-[var(--line)]',
    );
    if (showLabel) {
        return (
            <span className={cn('inline-flex items-center gap-1 whitespace-nowrap text-xs font-medium text-ink-muted', className)}>
                <span aria-hidden="true" className={dotClass} />
                {label}
            </span>
        );
    }

    return <span role="img" aria-label={label} title={label} className={cn(dotClass, className)} />;
};

export default PresenceDot;
