import { useRef, useState } from 'react';
import type { Attachment } from 'fhir/r4';
import { usePhotoUploadService } from '../../services/PhotoUploadService';
import { HttpError } from '../../services/HttpService';
import { downloadBlob } from '../../utils/downloadBlob';
import { isSaveRetired, useSaveScope } from '../../utils/saveOperation';
import { SCAN_HOLD_WORDS, scanHoldOf } from '../../utils/uploadScanHold';
import { viewerEpoch } from '../../utils/writeThroughHold';
import { Button } from '../ui/button';
import { DocumentFilePreview } from './DocumentFilePreview';

const mimeType = (value?: string): string => value?.split(';', 1)[0].trim().toLowerCase() ?? '';
const extension = (name: string): string => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? '';
const previewFormats: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    gif: 'image/gif',
    webp: 'image/webp',
    avif: 'image/avif',
    bmp: 'image/bmp',
};
const unspecified = (type: string): boolean => !type || type === 'application/octet-stream';

export function PatientDocumentFile({ attachment, fileKey, carrier }: { attachment: Attachment; fileKey: string; carrier?: string }) {
    const { getPresignedDownloadUrl } = usePhotoUploadService();
    const viewer = viewerEpoch();
    const owner = JSON.stringify([viewer, fileKey, carrier]);
    const shown = useRef(owner);
    shown.current = owner;
    const storedName = attachment.title?.trim().split(/[/\\]/).pop();
    const suffix = extension(fileKey);
    const name = storedName || (suffix ? `Document.${suffix}` : 'Document');
    const declared = mimeType(attachment.contentType);
    const type = unspecified(declared) ? previewFormats[suffix] ?? previewFormats[extension(name)] : declared;
    const canPreview = Object.values(previewFormats).includes(type);

    const [result, setResult] = useState<{ owner: string; blob?: Blob; error?: string }>();
    const current = result?.owner === owner ? result : undefined;
    const [busy, setBusy] = useState<{ owner: string; action: 'open' | 'download' }>();
    const active = useRef<typeof busy>(undefined);
    const lifetime = useSaveScope(owner, () => {
        active.current = undefined;
        setBusy(undefined);
        setResult(undefined);
    });

    const read = async (action: 'open' | 'download') => {
        if (viewerEpoch() !== viewer || shown.current !== owner || active.current?.owner === owner) return;
        const request = { owner, action };
        active.current = request;
        setBusy(request);
        setResult((previous) => previous?.owner === owner ? { ...previous, error: undefined } : undefined);
        const life = lifetime.start();
        try {
            // Both actions ask for the version that passes the file and scan checks now.
            const url = await life.step(() => getPresignedDownloadUrl(fileKey, life.transport, carrier));
            const blob = await life.step(async () => {
                const response = await fetch(url, {
                    credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: life.transport.signal,
                });
                if (!response.ok) throw new HttpError(response.status, 'File request failed');
                return response.blob();
            });
            life.admit();
            if (action === 'download') {
                downloadBlob(blob, name);
            } else {
                const received = mimeType(blob.type);
                if (!unspecified(received) && received !== type) {
                    setResult({ owner, error: 'This file could not be shown. Use Download to read it.' });
                    return;
                }
                setResult({ owner, blob: blob.slice(0, blob.size, type) });
            }
        } catch (error) {
            if (isSaveRetired(error) || !life.belongs()) return;
            const hold = scanHoldOf(error);
            const status = error instanceof HttpError ? error.status : undefined;
            if (hold || status === 403 || status === 404) {
                setResult({ owner, error: hold ? SCAN_HOLD_WORDS[hold] : 'Ask the practice that holds this file for access.' });
            } else {
                setResult((previous) => ({
                    owner, blob: previous?.owner === owner ? previous.blob : undefined,
                    error: action === 'download' ? 'We could not download this file. Try again.' : 'We could not open this file. Try again.',
                }));
            }
        } finally {
            life.retire();
            if (active.current === request) {
                active.current = undefined;
                setBusy(undefined);
            }
        }
    };

    const working = busy?.owner === owner ? busy.action : undefined;
    return (
        <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
                {canPreview && <Button type="button" variant="outline" size="sm" disabled={Boolean(working)}
                    onClick={() => current?.blob ? setResult(undefined) : void read('open')}>
                    {current?.blob ? 'Close preview' : 'Open'}
                </Button>}
                <Button type="button" variant="outline" size="sm" disabled={Boolean(working)} onClick={() => void read('download')}>
                    Download
                </Button>
            </div>
            {working && <p role="status" className="text-sm text-muted-foreground">
                {working === 'open' ? 'Opening file…' : 'Downloading file…'}
            </p>}
            {current?.error && <p role="status" className="text-sm text-muted-foreground">{current.error}</p>}
            {current?.blob && <DocumentFilePreview blob={current.blob} name={name} />}
        </div>
    );
}
