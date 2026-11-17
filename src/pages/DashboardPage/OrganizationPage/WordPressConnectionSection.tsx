import { useRef, useState } from 'react';
import { useHttpService } from '../../../services/HttpService';
import { environment } from '../../../environments/environment';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';

type ConnectionCode = { code: string; expiresAt: string };

export default function WordPressConnectionSection({ organizationId }: { organizationId: string }) {
    const { post } = useHttpService();
    const [issued, setIssued] = useState<ConnectionCode>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [copyMessage, setCopyMessage] = useState<string>();
    const shownCode = useRef(issued);
    shownCode.current = issued;
    const submitting = useRef(false);
    const scope = useSaveScope(organizationId, () => {
        setIssued(undefined);
        setError(undefined);
        setCopyMessage(undefined);
        setBusy(false);
        submitting.current = false;
    });
    const mint = async () => {
        if (submitting.current) return;
        const operation = scope.start();
        submitting.current = true;
        setBusy(true);
        setError(undefined);
        setIssued(undefined);
        setCopyMessage(undefined);
        try {
            const answer = await operation.step(() => post<ConnectionCode>(
                `${environment.fhirIdentityApi}/wordpress-connection/code`, {}, { ...operation.transport },
            ), true);
            if (!/^AKWP-(?:[0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/.test(answer.code)
                || !Number.isFinite(Date.parse(answer.expiresAt))) throw new Error('The code could not be confirmed. Create another code before connecting.');
            setIssued(answer);
        } catch (failure) {
            if (!isSaveRetired(failure) && operation.belongs()) {
                setError(relayServerFailure(failure, 'The connection code could not be created. Try again.'));
            }
        } finally {
            if (operation.belongs()) {
                setBusy(false);
                submitting.current = false;
            }
            operation.retire();
        }
    };
    const copy = async () => {
        const code = issued;
        if (!code) return;
        try {
            await navigator.clipboard.writeText(code.code);
            if (shownCode.current === code) setCopyMessage('Copied.');
        } catch {
            if (shownCode.current === code) setCopyMessage('Could not copy. Select the code and copy it.');
        }
    };
    return <div className="space-y-4">
        <p>Connect your WordPress website to this practice. Your patients, staff, agreements and subscription stay with this practice.</p>
        <ol className="list-none space-y-3" aria-label="Connect WordPress steps">
            {[
                'Install the Akashic plugin on your WordPress website.',
                'In WordPress admin, open Akashic, then Connect an existing practice.',
                'Paste the connection code below and choose Connect this website.',
            ].map((step, index) => <li key={step} className="flex gap-2">
                <span className="font-semibold" aria-hidden="true">{index + 1}.</span><span>{step}</span>
            </li>)}
        </ol>
        {error && <DismissibleAlert status="error">{error}</DismissibleAlert>}
        {issued && <DismissibleAlert status="success">
            <label className="block">Connection code
                <input className="w-full min-w-0 font-mono" readOnly value={issued.code} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <button type="button" className="btn btn-blue-ghost mt-2" onClick={() => void copy()}>Copy code</button>
            {copyMessage && <p role="status">{copyMessage}</p>}
            <p>Use once before {new Date(issued.expiresAt).toLocaleString()}. Share it only with the administrator of your WordPress website.</p>
        </DismissibleAlert>}
        <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void mint()}>
            {busy ? 'Creating code…' : issued ? 'Replace connection code' : 'Create connection code'}
        </button>
        {issued && <p>Replacing the code stops the previous code from working.</p>}
    </div>;
}
