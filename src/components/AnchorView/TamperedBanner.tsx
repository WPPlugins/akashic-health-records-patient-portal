/**
 * The court-grade "integrity check failed" banner. Shared between `AnchorView`'s read-only
 * `IntegrityBanner` (the tampered branch) and `ExportLegalRecordDialog`'s tampered-export state so
 * the two surfaces never drift on wording - a tampered anchor must read as identically alarming
 * everywhere it appears. Extracted to its own file (rather than exported out of `AnchorView.tsx`)
 * to avoid a circular import between `AnchorView.tsx` and `ExportLegalRecordDialog.tsx`.
 */
export function TamperedBanner() {
    return (
        <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
            <p className="font-medium">
                INTEGRITY CHECK FAILED — this anchor&apos;s contents do not match its
                hash.
            </p>
        </div>
    );
}

export default TamperedBanner;
