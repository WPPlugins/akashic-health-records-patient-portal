// src/components/ProxyAttributionBadge/ProxyAttributionBadge.tsx
// F1 plan Task 12: small presentational badge that makes the on-behalf-of attribution rule
// visible wherever a RelatedPerson (a proxy) is the sender/author instead of the patient.
import { ShieldCheck } from 'lucide-react';
import { cn } from '../../lib/utils';
import { buildProxyAttributionLabel } from './proxyAttribution';

export interface ProxyAttributionBadgeProps {
    relatedPersonName?: string;
    patientName?: string;
    className?: string;
}

const ProxyAttributionBadge = ({
    relatedPersonName,
    patientName,
    className,
}: ProxyAttributionBadgeProps) => {
    const label = buildProxyAttributionLabel(relatedPersonName, patientName);

    return (
        <span
            className={cn(
                'inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground',
                className,
            )}
            title={label}
        >
            <ShieldCheck className="size-3 shrink-0" aria-hidden="true" />
            {label}
        </span>
    );
};

export default ProxyAttributionBadge;
