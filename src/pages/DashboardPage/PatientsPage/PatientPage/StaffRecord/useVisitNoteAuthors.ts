import { useEffect, useState, useSyncExternalStore } from "react";
import type { PractitionerRole } from "fhir/r4";
import { environment } from "../../../../../environments/environment";
import { useHttpService } from "../../../../../services/HttpService";
import type { PractitionerWithRoles } from "../../../../../services/PractitionerService";
import { formatFhirHumanName } from "../../../../../utils/fhirHumanName";
import { forThisViewer, ownedRead } from "../../../../../utils/ownedRead";
import type { VisitNote } from "../../../../../utils/patientVisitDetail";
import { onViewerChange, viewerEpoch } from "../../../../../utils/writeThroughHold";

const localAssessor = (reference: string | undefined) => {
    const match = /^(Practitioner|PractitionerRole)\/([A-Za-z0-9.-]{1,64})$/.exec(reference ?? "");
    if (!match || match[2] === "." || match[2] === "..") return undefined;
    return { type: match[1], id: match[2], reference: match[0] };
};

export const useVisitNoteAuthors = (notes: readonly VisitNote[] | undefined, patientId?: string) => {
    const { get } = useHttpService();
    const epoch = useSyncExternalStore(onViewerChange, viewerEpoch, viewerEpoch);
    const references = [...new Set(notes?.flatMap((note) => {
        const assessor = !note.author && localAssessor(note.authorReference);
        return assessor ? [assessor.reference] : [];
    }))].sort().join(",");
    const scope = JSON.stringify([epoch, patientId, references]);
    const [resolved, setResolved] = useState<{ scope: string; names: Map<string, string> }>();

    useEffect(() => {
        if (!references) return;
        let mounted = true;
        const owns = forThisViewer(() => mounted);
        const track = new Set<AbortController>();
        const base = environment.fhirIdentityApi.replace(/\/?$/, "/");

        for (const reference of references.split(",")) {
            const assessor = localAssessor(reference);
            if (!assessor) continue;
            void ownedRead(async (request) => {
                const options = { ...request, cache: "no-store" as const, quietErrorStatus: 404 };
                let practitionerId = assessor.id;
                if (assessor.type === "PractitionerRole") {
                    const role = await get<PractitionerRole>(base + reference, options);
                    if (role?.resourceType !== "PractitionerRole" || role.id !== assessor.id) return;
                    const practitioner = localAssessor(role.practitioner?.reference);
                    if (practitioner?.type !== "Practitioner") return;
                    practitionerId = practitioner.id;
                }
                request.admit();
                const person = await get<PractitionerWithRoles>(`${base}Practitioner/${practitionerId}`, options);
                const practitioner = person?.practitioner;
                if (practitioner?.resourceType !== "Practitioner" || practitioner.id !== practitionerId) return;
                return formatFhirHumanName(practitioner.name, { emptyText: "" }).trim();
            }, { deadlineMs: 15_000, owns, track }).then((name) => {
                if (!name || !owns()) return;
                setResolved((previous) => ({
                    scope,
                    names: new Map(previous?.scope === scope ? previous.names : undefined).set(reference, name),
                }));
            }).catch(() => { /* The note retains its generic heading. */ });
        }

        return () => {
            mounted = false;
            track.forEach((controller) => controller.abort());
        };
    }, [get, references, scope]);

    return resolved?.scope === scope ? resolved.names : undefined;
};
