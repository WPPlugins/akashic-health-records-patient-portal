import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { List, Patient } from 'fhir/r4';

import { useFhirServiceContext, useListServiceContext } from '../../services';
import { Spinner } from '../PatientSnapshot/SnapshotChart';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { describeFetchFailure } from '../../utils/fetchFailureMessage';

/** Format an ISO instant for display, falling back to the raw value / a neutral phrase. */
function formatInstant(iso?: string): string {
    if (!iso) return 'Unknown date';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

interface AnchorListProps {
    patient: Patient;
}

/**
 * Route-level, READ-ONLY list of a patient's care-view anchors. Fetches the patient's anchor
 * `List` resources (tagged in B1), sorts newest-first, and offers a "View" affordance per row
 * that navigates to the per-anchor `AnchorView`. No per-row verified badge - the integrity badge
 * shows in `AnchorView` on open. Zero write affordances.
 */
export function AnchorList({ patient }: AnchorListProps) {
    const { fetchCareViewAnchors } = useListServiceContext();
    const { unpackBundle } = useFhirServiceContext();
    const navigate = useNavigate();

    const [anchors, setAnchors] = useState<List[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;

        if (!patient?.id) {
            setAnchors([]);
            setLoading(false);
            setError(null);
            return;
        }

        setLoading(true);
        setError(null);

        fetchCareViewAnchors(patient)
            .then((bundle) => {
                if (cancelled) return;
                setAnchors(unpackBundle(bundle).filter((r): r is List => Boolean(r?.id)));
                setLoading(false);
            })
            .catch((err: unknown) => {
                if (cancelled) return;
                setError(describeFetchFailure(err, 'Could not load the care-view anchors'));
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [patient, fetchCareViewAnchors, unpackBundle]);

    const sorted = useMemo(
        () =>
            [...anchors].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '')),
        [anchors],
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

    if (error) {
        return (
            <div className="p-4">
                <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
                    <p className="font-medium">Couldn&apos;t load care-view anchors.</p>
                    <p className="mt-1 text-destructive">{error}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="p-4">
            <Card>
                <CardHeader>
                    <CardTitle className="text-base">Care-view anchors</CardTitle>
                </CardHeader>
                <CardContent className="space-y-2">
                    {sorted.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            No care-view anchors have been pinned for this patient.
                        </p>
                    ) : (
                        sorted.map((anchor) => (
                            <div
                                key={anchor.id}
                                className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"
                            >
                                <div className="min-w-0">
                                    <div className="text-foreground">
                                        {formatInstant(anchor.date)}
                                    </div>
                                    {anchor.encounter?.reference && (
                                        <div className="truncate text-xs text-muted-foreground">
                                            {anchor.encounter.reference}
                                        </div>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-blue shrink-0"
                                    onClick={() => navigate(`${anchor.id}`)}
                                >
                                    View
                                </button>
                            </div>
                        ))
                    )}
                </CardContent>
            </Card>
        </div>
    );
}

export default AnchorList;
