import { useCallback, useEffect, useState } from "react";
import type { RelatedPerson } from "fhir/r4";
import { useRelatedPersonServiceContext } from "../../../services";
import { useRelatedPersonIdentity } from "../../../hooks/useRelatedPersonIdentity.tsx";
import { formatFhirHumanName } from "../../../utils/fhirHumanName.tsx";
import { formatFhirCodeableConcept } from "../../../utils/fhirCodeableConcept.tsx";
import { inviteAnswerOf } from "../../../config/relatedPersonInviteStatus";

type Answer = { patientId: string; read: number; links?: RelatedPerson[]; failed?: boolean };

// A link's relationship says what the adult is to the child, so it reads as written here.
const GuardianRow = ({ link }: { link: RelatedPerson }) => {
  const { name, loading } = useRelatedPersonIdentity(link.id);
  const shown = formatFhirHumanName(name);
  const relationship = formatFhirCodeableConcept(link.relationship) || "parent or guardian";
  return (
    <li>
      {loading ? <>Loading&hellip;</> : shown || "Name not available"}
      <span className="text-muted-foreground"> &middot; {relationship}</span>
    </li>
  );
};

/** The adults with an accepted parent or guardian link to this child's record. */
export const DeskRecordedGuardians = ({ patientId, reread = 0 }: { patientId: string; reread?: number }) => {
  const { fetchRelatedPersons } = useRelatedPersonServiceContext();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [retries, setRetries] = useState(0);
  const read = reread + retries;

  useEffect(() => {
    let cancelled = false;
    fetchRelatedPersons({ resourceType: "Patient", id: patientId })
      .then((bundle) => {
        if (cancelled) return;
        const links = (bundle.entry ?? [])
          .map((entry) => entry.resource)
          .filter((link): link is RelatedPerson => Boolean(link?.id) && inviteAnswerOf(link) === "accepted");
        setAnswer({ patientId, read, links });
      })
      .catch(() => { if (!cancelled) setAnswer({ patientId, read, failed: true }); });
    return () => { cancelled = true; };
  }, [patientId, read, fetchRelatedPersons]);

  const retry = useCallback(() => setRetries((count) => count + 1), []);
  const current = answer && answer.patientId === patientId && answer.read === read ? answer : null;

  if (!current) return <p className="text-sm text-muted-foreground">Loading parents and guardians&hellip;</p>;
  if (current.failed) {
    return (
      <p className="text-sm">
        Could not load this patient's parents and guardians.{" "}
        <button type="button" className="underline" onClick={retry}>Retry</button>
      </p>
    );
  }
  if (!current.links?.length) return <p className="text-sm text-muted-foreground">No parent or guardian recorded.</p>;
  return (
    <div className="text-sm">
      <p className="font-medium">Parents and guardians</p>
      <ul>
        {current.links.map((link) => <GuardianRow key={link.id} link={link} />)}
      </ul>
    </div>
  );
};

export default DeskRecordedGuardians;
