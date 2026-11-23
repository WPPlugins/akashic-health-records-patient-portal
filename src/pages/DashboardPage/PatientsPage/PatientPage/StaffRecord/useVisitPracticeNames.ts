import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useOrganizationServiceContext } from "../../../../../services/OrganizationService";
import { forThisViewer, ownedRead } from "../../../../../utils/ownedRead";
import type { RecordEvent } from "../../../../../utils/patientRecordStream";
import { onViewerChange, viewerEpoch } from "../../../../../utils/writeThroughHold";

const unnamedVisitPractice = (event: RecordEvent): string | undefined => {
    if (event.kind !== "visit" || event.organizationName) return undefined;
    const id = /^Organization\/([A-Za-z0-9.-]{1,64})$/.exec(event.organizationReference ?? "")?.[1];
    return id && id !== "." && id !== ".." && id === event.organizationId ? id : undefined;
};

export const useVisitPracticeNames = (events: RecordEvent[], enabled: boolean): RecordEvent[] => {
    const { fetchOrganizationAsCaller } = useOrganizationServiceContext();
    const epoch = useSyncExternalStore(onViewerChange, viewerEpoch, viewerEpoch);
    const practiceIds = enabled
        ? [...new Set(events.map(unnamedVisitPractice).filter((id): id is string => Boolean(id)))].sort().join(",")
        : "";
    const scope = `${epoch}:${practiceIds}`;
    const [resolved, setResolved] = useState<{ scope: string; names: Map<string, string> }>();

    useEffect(() => {
        if (!practiceIds) return;
        let active = true;
        const owns = forThisViewer(() => active);
        const track = new Set<AbortController>();
        for (const id of practiceIds.split(",")) {
            void ownedRead(
                (request) => fetchOrganizationAsCaller(id, undefined, undefined, request),
                { deadlineMs: 15_000, owns, track },
            ).then((practice) => {
                if (!owns() || practice?.resourceType !== "Organization" || practice.id !== id) return;
                const name = practice.name?.trim();
                if (!name) return;
                setResolved((previous) => ({
                    scope,
                    names: new Map(previous?.scope === scope ? previous.names : undefined).set(id, name),
                }));
            }).catch(() => { /* The visit still appears without a practice label. */ });
        }
        return () => {
            active = false;
            track.forEach((controller) => controller.abort());
        };
    }, [fetchOrganizationAsCaller, practiceIds, scope]);

    return useMemo(() => {
        if (resolved?.scope !== scope) return events;
        return events.map((event) => {
            const id = unnamedVisitPractice(event);
            const name = id && resolved.names.get(id);
            return name ? { ...event, organizationName: name } : event;
        });
    }, [events, resolved, scope]);
};
