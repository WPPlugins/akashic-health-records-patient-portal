import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { readPdfPageText } from '../../utils/pdfText';
import { Button } from '../ui/button';

const previewFailure = 'This file could not be shown. Use Download to read it.';

function PdfFilePreview({ blob, name }: { blob: Blob; name: string }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [pdf, setPdf] = useState<PDFDocumentProxy>();
    const [page, setPage] = useState(1);
    const [drawn, setDrawn] = useState<number>();
    const [pageText, setPageText] = useState<{ page: number; text: string }>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let closed = false;
        let task: PDFDocumentLoadingTask | undefined;
        const load = async () => {
            const pdfjs = await import('pdfjs-dist');
            const data = new Uint8Array(await blob.arrayBuffer());
            if (closed) return;
            pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
            task = pdfjs.getDocument({ data, isEvalSupported: false });
            const document = await task.promise;
            if (!closed) setPdf(document);
        };
        void load().catch(() => { if (!closed) setFailed(true); });
        return () => {
            closed = true;
            if (task) void task.destroy().catch(() => undefined);
        };
    }, [blob]);

    useEffect(() => {
        if (!pdf) return;
        let closed = false;
        let task: RenderTask | undefined;
        const draw = async () => {
            const pdfPage = await pdf.getPage(page);
            const element = canvas.current;
            if (closed || !element) return;
            const canvasContext = element.getContext('2d');
            if (!canvasContext) throw new Error('Preview canvas unavailable');
            const original = pdfPage.getViewport({ scale: 1 });
            const viewport = pdfPage.getViewport({ scale: Math.min(2, 1400 / original.width, 1800 / original.height) });
            element.width = Math.ceil(viewport.width);
            element.height = Math.ceil(viewport.height);
            task = pdfPage.render({ canvasContext, viewport });
            await task.promise;
            if (closed) return;
            setDrawn(page);
            const text = await readPdfPageText(pdfPage).catch(() => '');
            if (!closed) setPageText({ page, text: text.trim() });
        };
        void draw().catch(() => { if (!closed) setFailed(true); });
        return () => { closed = true; task?.cancel(); };
    }, [pdf, page]);

    if (failed) return <p role="status" className="text-sm text-muted-foreground">{previewFailure}</p>;
    const readablePage = drawn === page && pageText?.page === page ? pageText : undefined;
    return (
        <div className="space-y-2">
            {pdf && pdf.numPages > 1 && <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" disabled={page === 1 || drawn !== page}
                    onClick={() => setPage(page - 1)}>Previous page</Button>
                <span className="text-sm">Page {page} of {pdf.numPages}</span>
                <Button type="button" variant="outline" size="sm" disabled={page === pdf.numPages || drawn !== page}
                    onClick={() => setPage(page + 1)}>Next page</Button>
            </div>}
            {drawn !== page && <p role="status" className="text-sm text-muted-foreground">Opening PDF…</p>}
            <canvas ref={canvas} role="img" aria-label={pdf ? `Page ${page} of ${pdf.numPages}` : 'PDF preview'}
                aria-hidden={Boolean(readablePage)} hidden={drawn !== page} className="h-auto max-w-full rounded border border-border" />
            {pdf && readablePage && (
                <section className="sr-only" aria-label={`${name}, page ${page} of ${pdf.numPages}`}>
                    <p className="whitespace-pre-line">{readablePage.text || 'This page has no readable text in the preview.'}</p>
                </section>
            )}
        </div>
    );
}

function ImageFilePreview({ blob, name }: { blob: Blob; name: string }) {
    const [url, setUrl] = useState<string>();
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        const localUrl = URL.createObjectURL(blob);
        setUrl(localUrl);
        return () => URL.revokeObjectURL(localUrl);
    }, [blob]);
    if (failed) return <p role="status" className="text-sm text-muted-foreground">{previewFailure}</p>;
    return url && <img src={url} alt={name} className="h-auto max-w-full rounded border border-border" onError={() => setFailed(true)} />;
}

export function DocumentFilePreview({ blob, name }: { blob: Blob; name: string }) {
    return blob.type === 'application/pdf' ? <PdfFilePreview blob={blob} name={name} /> : <ImageFilePreview blob={blob} name={name} />;
}
