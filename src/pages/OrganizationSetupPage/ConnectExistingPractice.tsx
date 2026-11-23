import { useEffect, useRef, useState } from 'react';
import { connectWordPressPractice, readWordPressConnectionStatus } from '../../utils/wpAdminApi';
import { InputControl } from '../../components/ui/input-control';
import { DismissibleAlert } from '../../components/ui/dismissible-alert';

export default function ConnectExistingPractice({ onBusyChange, onCheckConnection }: {
    onBusyChange?: (busy: boolean) => void;
    onCheckConnection?: () => Promise<void>;
} = {}) {
    const [code, setCode] = useState('');
    const [pending, setPending] = useState<boolean>();
    const [error, setError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const submitting = useRef(false);
    useEffect(() => {
        let live = true;
        readWordPressConnectionStatus().then((status) => { if (live) setPending(status.pending); })
            .catch(() => { if (live) { setPending(false); setError('The previous connection could not be checked. Connecting will check it again.'); } });
        return () => { live = false; };
    }, []);
    const connect = async (event: React.FormEvent) => {
        event.preventDefault();
        if (submitting.current || pending === undefined || (!pending && !code.trim())) return;
        submitting.current = true;
        setBusy(true);
        onBusyChange?.(true);
        setError(undefined);
        const outcome = await connectWordPressPractice(code.trim() || undefined);
        if (outcome.ok) {
            if (outcome.signInEmail) {
                window.history.replaceState(window.history.state, '',
                    `${window.location.pathname}${window.location.search}#signup-email=${encodeURIComponent(outcome.signInEmail)}`);
            }
            window.location.reload();
            return;
        }
        setPending(outcome.pending);
        setCode('');
        setError(outcome.message);
        setBusy(false);
        onBusyChange?.(false);
        submitting.current = false;
    };
    return <form onSubmit={connect} className="space-y-3">
        {onCheckConnection && <div className="space-y-3">
            <p>We could not load this website’s practice.</p>
            <p>If its owner disconnected this website, use a new connection code below.</p>
            <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => void onCheckConnection()}>Check connection</button>
        </div>}
        <p>Keep your existing practice. Sign in at your practice’s Akashic address as an administrator, then open Admin → Practice account → Connect WordPress to create a connection code.</p>
        <p>This connects this website to the same practice. It does not create another account, practice or subscription.</p>
        {error && <DismissibleAlert status="error">{error}</DismissibleAlert>}
        {pending && <p>A connection is waiting to be confirmed. Leave the code blank to check it, or enter the same code again to finish connecting.</p>}
        <InputControl label="Connection code" value={code} placeholder="AKWP-XXXXX-XXXXX-XXXXX-XXXXX" disabled={busy}
            onChange={(value: string | undefined) => { setCode(value ?? ''); setError(undefined); }} />
        <button className="btn btn-blue" type="submit" disabled={busy || pending === undefined || (!pending && !code.trim())}>
            {busy ? 'Connecting…' : pending ? 'Finish connecting' : 'Connect this website'}
        </button>
    </form>;
}
