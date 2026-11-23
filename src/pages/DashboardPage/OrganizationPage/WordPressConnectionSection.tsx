import { useCallback, useEffect, useRef, useState } from 'react';
import { useHttpService } from '../../../services/HttpService';
import { environment } from '../../../environments/environment';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';

type ConnectionCode = { code: string; expiresAt: string };
type ConnectionStatus = { state: 'unconnected' | 'pending' }
    | { state: 'connected'; installationId: string; siteName?: string; canDisconnect: boolean };

export default function WordPressConnectionSection({ organizationId }: { organizationId: string }) {
    const { get, post } = useHttpService();
    const [connection, setConnection] = useState<{ organizationId: string; value: ConnectionStatus }>();
    const [reading, setReading] = useState(true);
    const [confirmDisconnect, setConfirmDisconnect] = useState(false);
    const [notice, setNotice] = useState<string>();
    const [issued, setIssued] = useState<ConnectionCode>();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const [copyMessage, setCopyMessage] = useState<string>();
    const shownCode = useRef(issued);
    shownCode.current = issued;
    const submitting = useRef(false);
    const scope = useSaveScope(organizationId, () => {
        setConnection(undefined);
        setReading(false);
        setConfirmDisconnect(false);
        setNotice(undefined);
        setIssued(undefined);
        setError(undefined);
        setCopyMessage(undefined);
        setBusy(false);
        submitting.current = false;
    });
    const status = connection?.organizationId === organizationId ? connection.value : undefined;
    const read = useCallback(async () => {
        if (submitting.current) return;
        const operation = scope.start();
        submitting.current = true;
        setReading(true);
        setConnection(undefined);
        setConfirmDisconnect(false);
        setIssued(undefined);
        setError(undefined);
        try {
            const value = await operation.step(() => get<ConnectionStatus>(
                `${environment.fhirIdentityApi}/wordpress-connection`, { ...operation.transport },
            ));
            if (!value || !['unconnected', 'pending', 'connected'].includes(value.state)
                || (value.state === 'connected' && (typeof value.installationId !== 'string' || !value.installationId
                    || typeof value.canDisconnect !== 'boolean' || (value.siteName !== undefined && typeof value.siteName !== 'string')))) {
                throw new Error('The website connection could not be checked.');
            }
            setConnection({ organizationId, value });
        } catch (failure) {
            if (!isSaveRetired(failure) && operation.belongs()) setError('Could not check the website connection. Try again.');
        } finally {
            if (operation.belongs()) { setReading(false); submitting.current = false; }
            operation.retire();
        }
    }, [get, organizationId, scope]);
    useEffect(() => { void read(); }, [read]);
    const mint = async () => {
        if (submitting.current || status?.state !== 'unconnected') return;
        const operation = scope.start();
        submitting.current = true;
        setBusy(true);
        setError(undefined);
        setIssued(undefined);
        setCopyMessage(undefined);
        setNotice(undefined);
        try {
            const answer = await operation.step(() => post<ConnectionCode>(
                `${environment.fhirIdentityApi}/wordpress-connection/code`, {}, { ...operation.transport },
            ), true);
            if (!/^AKWP-(?:[0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/.test(answer.code)
                || !Number.isFinite(Date.parse(answer.expiresAt))) throw new Error('The code could not be confirmed. Create another code before connecting.');
            setIssued(answer);
        } catch (failure) {
            if (!isSaveRetired(failure) && operation.belongs()) {
                setConnection(undefined);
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
    const disconnect = async () => {
        if (submitting.current || status?.state !== 'connected' || status.canDisconnect !== true || !confirmDisconnect) return;
        const operation = scope.start();
        submitting.current = true;
        setBusy(true);
        setError(undefined);
        try {
            const answer = await operation.step(() => post<{ released: boolean }>(
                `${environment.fhirIdentityApi}/wordpress-connection/release`,
                { expectedInstallationId: status.installationId }, { ...operation.transport },
            ), true);
            if (answer.released !== true) throw new Error('The disconnect could not be confirmed.');
            setConnection({ organizationId, value: { state: 'unconnected' } });
            setNotice('Website disconnected.');
        } catch (failure) {
            if (!isSaveRetired(failure) && operation.belongs()) {
                setConnection(undefined);
                setError('Could not confirm the website was disconnected. Check the connection before trying again.');
            }
        } finally {
            if (operation.belongs()) { setBusy(false); setConfirmDisconnect(false); submitting.current = false; }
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
    if (status?.state !== 'unconnected') return <div className="space-y-4">
        {error && <DismissibleAlert status="error">{error}</DismissibleAlert>}
        {reading ? <p role="status">Checking website connection…</p> : status?.state === 'connected' ? <>
            <div>
                <p className="font-semibold">WordPress website connected</p>
                {status.siteName ? <div><p>Website address on file</p><p className="break-words">{status.siteName}</p></div> : <p>The website address has not been saved.</p>}
            </div>
            {status.canDisconnect === true ? <>
                <p>Disconnect a website you no longer use before connecting another one.</p>
                {confirmDisconnect ? <div className="space-y-3">
                    <p>This website will lose access to your practice. Your patients, staff and subscription stay with this practice.</p>
                    <p>Use your practice’s Akashic address to sign in after disconnecting.</p>
                    <div className="flex flex-wrap gap-3">
                        <button type="button" className="btn btn-blue" disabled={busy} onClick={() => void disconnect()}>{busy ? 'Disconnecting…' : 'Confirm disconnect'}</button>
                        <button type="button" className="btn btn-blue-ghost" disabled={busy} onClick={() => setConfirmDisconnect(false)}>Keep website connected</button>
                    </div>
                </div> : <button type="button" className="btn btn-blue-ghost" onClick={() => setConfirmDisconnect(true)}>Disconnect website</button>}
            </> : <p>Ask the practice owner to disconnect this website.</p>}
        </> : <>
            {status?.state === 'pending' && <p>The website connection is not ready. Check again in a moment.</p>}
            <button type="button" className="btn btn-blue-ghost" onClick={() => void read()}>Check connection</button>
        </>}
    </div>;
    return <div className="space-y-4">
        {notice && <p role="status">{notice}</p>}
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
