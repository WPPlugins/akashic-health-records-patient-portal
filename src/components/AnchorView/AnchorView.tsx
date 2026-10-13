import { useState as useReactState, useEffect, useState } from 'react';
import type { Resource } from 'fhir/r4';

import {
    type AnchorResolveResult,
    useCareViewAnchorServiceContext,
} from '../../services';
import { useAnchorResults } from '../../hooks/useAnchorResults';
import { SnapshotChart, Spinner } from '../PatientSnapshot/SnapshotChart';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { ExportLegalRecordDialog } from './ExportLegalRecordDialog';
import { TamperedBanner } from './TamperedBanner';
import { describeFetchFailure } from '../../utils/fetchFailureMessage';

/** Stable empty references so the pre-resolve render doesn't churn `useAnchorResults`. */
const NO_RESOURCES: Resource[] = [];
const NO_REFS: string[] = [];

interface IntegrityBannerProps {
    hashVerified: boolean;
    unresolvedRefs: string[];
    date?: string;
}

/** Format an ISO instant for display, falling back to the raw value / a neutral phrase. */
function formatInstant(iso?: string): string {
    if (!iso) return 'the time of care';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

/**
 * The court-grade integrity notice for a resolved anchor. GREEN when the server re-hash matched,
 * RED when it did not (contents don't match the stored hash), plus an AMBER line when some pinned
 * versions couldn't be retrieved. Read-only - carries no actions.
 */
function IntegrityBanner({ hashVerified, unresolvedRefs, date }: IntegrityBannerProps) {
    return (
        <div className="mb-4 space-y-2">
            {hashVerified ? (
                <div className="rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-900">
                    <p className="font-medium">
                        Verified — the exact record pinned at {formatInstant(date)}.
                    </p>
                </div>
            ) : (
                <TamperedBanner />
            )}

            {unresolvedRefs.length > 0 && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                    <p className="font-medium">
                        {unresolvedRefs.length} pinned item(s) could not be retrieved.
                    </p>
                    <ul className="mt-1 list-disc pl-5 text-xs text-amber-800">
                        {unresolvedRefs.map((ref) => (
                            <li key={ref}>{ref}</li>
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}

/** Small metadata card describing the anchor (pin time, encounter, source). */
function AnchorMeta({ anchor }: { anchor: AnchorResolveResult['anchor'] }) {
    return (
        <Card className="mb-4">
            <CardHeader>
                <CardTitle className="text-base">Care-view anchor</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm text-muted-foreground">
                <div>Pinned: {formatInstant(anchor.date)}</div>
                {anchor.encounter && <div>Encounter: {anchor.encounter}</div>}
                {anchor.source && <div>Source: {anchor.source}</div>}
                {typeof anchor.resourceCount === 'number' && (
                    <div>{anchor.resourceCount} pinned item(s)</div>
                )}
            </CardContent>
        </Card>
    );
}

interface AnchorViewProps {
    anchorId: string;
}

/**
 * Route-level, READ-ONLY view of a single care-view anchor. On mount it asks the server to
 * resolve the anchor (vread each pinned version + re-verify the hash), then renders the resolved
 * record through the shared `SnapshotChart` under an integrity banner. There are ZERO
 * create/edit/archive/delete affordances anywhere in this component.
 */
export function AnchorView({ anchorId }: AnchorViewProps) {
    const { resolveCareViewAnchor } = useCareViewAnchorServiceContext();

    const [result, setResult] = useState<AnchorResolveResult | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [exportOpen, setExportOpen] = useReactState<boolean>(false);

    useEffect(() => {
        let cancelled = false;

        setLoading(true);
        setError(null);
        setResult(null);

        resolveCareViewAnchor(anchorId)
            .then((res) => {
                if (cancelled) return;
                setResult(res);
                setLoading(false);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setError(describeFetchFailure(err, 'Could not load this care-view anchor'));
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [anchorId, resolveCareViewAnchor]);

    // Hooks must run unconditionally - feed empty refs until the resolve returns.
    const mapped = useAnchorResults(
        result?.resolvedResources ?? NO_RESOURCES,
        result?.unresolvedRefs ?? NO_REFS,
    );

    if (loading) {
        return (
            <div className="p-4">
                <div className="flex items-center justify-center py-10">
                    <Spinner className="h-6 w-6" />
                </div>
            </div>
        );
    }

    if (error || !result) {
        return (
            <div className="p-4">
                <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
                    <p className="font-medium">Couldn&apos;t load this care-view anchor.</p>
                    {error && <p className="mt-1 text-destructive">{error}</p>}
                </div>
            </div>
        );
    }

    return (
        <div className="p-4">
            <SnapshotChart
                results={mapped}
                banner={
                    <>
                        <div className="mb-4 flex justify-end">
                            <button
                                type="button"
                                className="btn btn-blue"
                                disabled={!result.hashVerified}
                                title={
                                    result.hashVerified
                                        ? undefined
                                        : 'Export is unavailable — this anchor failed its integrity check.'
                                }
                                onClick={() => setExportOpen(true)}
                            >
                                Export legal record
                            </button>
                        </div>
                        <AnchorMeta anchor={result.anchor} />
                        <IntegrityBanner
                            hashVerified={result.hashVerified}
                            unresolvedRefs={result.unresolvedRefs}
                            date={result.anchor.date}
                        />
                    </>
                }
                emptyLabel="in this anchor"
            />
            <ExportLegalRecordDialog
                open={exportOpen}
                anchorId={anchorId}
                onClose={() => setExportOpen(false)}
            />
        </div>
    );
}

export default AnchorView;
