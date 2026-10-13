import type { Resource } from 'fhir/r4';
import { History } from 'lucide-react';

export interface RecordEditedMarkerProps {
    resource: Resource | null | undefined;
}

/**
 * A small "Edited" chip shown next to a record's display when it has more than one FHIR version
 * -- i.e. it has been changed since it was created. Free: reads `resource.meta.versionId`, which
 * is already present on any fetched resource, so this never triggers a fetch of its own (contrast
 * `FieldHistoryProvider.activate()`, Task 7, which does fetch `_history`+`Provenance`).
 *
 * Renders nothing when `versionId` is absent, non-numeric, or <= 1 (the resource's first/only
 * version -- nothing to have "edited" yet).
 */
export function RecordEditedMarker({ resource }: RecordEditedMarkerProps) {
    const versionId = Number(resource?.meta?.versionId);

    if (!(versionId > 1)) {
        return null;
    }

    return (
        <span
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
            title="This record has edits — Show field history to see what changed."
        >
            <History className="size-3" aria-hidden="true" />
            Edited
        </span>
    );
}

export default RecordEditedMarker;
