import { useSyncExternalStore, type AnchorHTMLAttributes } from 'react';
import { credentials } from '../../services/authStorage';
import { useOptionalAuthServiceContext } from '../../services/AuthService';
import { portalDepartureUrl, type ArrivalAudience } from '../../utils/portalArrival';

const subscribe = (wake: () => void) => credentials().onChange(wake);
const owner = () => credentials().epoch();
/** The href itself is guarded, so middle-click, copy and keyboard opening cannot bypass preparation. */
export const PortalLink = ({ href, audience = 'patient', children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
    href: string; audience?: ArrivalAudience;
}) => {
    const epoch = useSyncExternalStore(subscribe, owner, () => null);
    const auth = useOptionalAuthServiceContext();
    const departureOwner = auth ? auth.portalDepartureOwner ?? (auth.isLoggedIn ? undefined : 'signed-out') : epoch ?? 'signed-out';
    let safe: string | undefined;
    try { safe = departureOwner ? portalDepartureUrl(href, audience, departureOwner) : undefined; } catch { /* Invalid address has no navigable fallback. */ }
    return <a {...props} href={safe} aria-disabled={!safe || undefined}>{children}</a>;
};
