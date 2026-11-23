import type { DiagnosticReport, Extension, Observation } from "fhir/r4";
import { referenceTarget } from "./referenceTarget";

// A returned result is published here as one set: the report names its publication and members, and each value as
// served names the report version it was proved against. The server holds back a set it cannot prove complete; this
// pairs a report and values read at different times again, so a value is shown only beside the report it was proved
// with, and a cached report is never shown over values from another publication.
const SD = "https://akashichealthrecords.com/fhir/StructureDefinition/";
const PUBLICATION_URL = SD + "returned-publication";
const PUBLICATION_MEMBER_URL = SD + "returned-publication-member";
const PUBLICATION_WITHHELD_URL = SD + "returned-publication-withheld";
const PUBLICATION_LOCAL_CHANGE_URL = SD + "returned-publication-local-change";
const PUBLICATION_PROOF_URL = SD + "returned-publication-proof";

export const WITHHELD_RESULT_TEXT =
    "The performing laboratory is still filing this result here. Its values are held back until it is complete.";

export const WITHDRAWN_RESULT_TEXT =
    "This result was withdrawn at this practice. It is kept in the record's history and is not shown as a current result.";

export const CHANGED_HERE_TEXT = "Changed at this practice after the laboratory returned it.";

type Extended = { id?: string; extension?: Extension[]; resourceType?: string } | undefined;

const own = (resource: Extended, url: string) =>
    resource?.extension?.find((extension) => extension.url === url);
const part = (extension: Extension | undefined, url: string) =>
    extension?.extension?.find((inner) => inner.url === url);

/** What the server says about a result it held back, or undefined when it did not. */
export const withheldText = (resource: Extended): string | undefined => {
    const found = own(resource, PUBLICATION_WITHHELD_URL);
    return found ? found.valueString?.trim() || WITHHELD_RESULT_TEXT : undefined;
};

/** A report or value another practice's laboratory returned here. */
export const isReturnedResult = (resource: Extended): boolean =>
    Boolean(resource?.id?.startsWith("ret-")
        || own(resource, PUBLICATION_URL)
        || own(resource, PUBLICATION_MEMBER_URL)
        || own(resource, PUBLICATION_WITHHELD_URL));

/** A returned value this practice changed after it was returned; the server names it so. */
export const changedHere = (resource: Extended): boolean => Boolean(own(resource, PUBLICATION_LOCAL_CHANGE_URL));

/** A returned report or value withdrawn here: kept in history, never a current result. */
export const isWithdrawnReturned = (resource: (Extended & { status?: string }) | undefined): boolean =>
    resource?.status === "entered-in-error" && isReturnedResult(resource);

const publicationOf = (report: DiagnosticReport) => {
    const found = own(report, PUBLICATION_URL);
    const members = (found?.extension ?? []).filter((member) => member.url === "member").map((member) => ({
        copy: part(member, "copy")?.valueString,
        digest: part(member, "digest")?.valueString,
        retracted: Boolean(part(member, "retracted")?.valueBoolean),
    }));
    return {
        found,
        state: part(found, "state")?.valueCode,
        sequence: part(found, "sequence")?.valueInteger,
        attempt: part(found, "attempt")?.valueString,
        release: part(found, "release")?.valueString,
        members,
    };
};

type Publication = ReturnType<typeof publicationOf>;

// The publication's own identity and whole member snapshot, exactly the values its report names.
const whole = (publication: Publication, named: readonly string[]): boolean => {
    if (!publication.found || publication.state !== "complete" || publication.sequence === undefined
        || !publication.attempt || !publication.release) return false;
    const listed = new Set(named.map((id) => `Observation/${id}`));
    const members = new Set(publication.members.map((member) => member.copy));
    if (listed.size !== members.size || [...listed].some((reference) => !members.has(reference))) return false;
    return publication.members.every((member) => member.retracted || Boolean(member.digest));
};

// A value stands beside this report only as the server proved it against this very report version.
const stands = (report: DiagnosticReport, publication: Publication, observation: Observation): boolean => {
    const member = publication.members.find((each) => each.copy === `Observation/${observation.id}`);
    const stamp = own(observation, PUBLICATION_MEMBER_URL);
    const proof = own(observation, PUBLICATION_PROOF_URL);
    const standing = part(proof, "standing")?.valueCode;
    if (!member || !report.id || !report.meta?.versionId) return false;
    if (part(proof, "report")?.valueString !== `DiagnosticReport/${report.id}/_history/${report.meta.versionId}`) return false;
    if (part(stamp, "report")?.valueString !== `DiagnosticReport/${report.id}`
        || part(stamp, "sequence")?.valueInteger !== publication.sequence
        || part(stamp, "attempt")?.valueString !== publication.attempt) return false;
    if (member.retracted) return standing === "retracted" && observation.status === "entered-in-error";
    if (standing === "local") return changedHere(observation);
    return standing === "live" || (standing === "retracted" && observation.status === "entered-in-error");
};

/**
 * Why a returned result's values cannot be shown together, or undefined when they can: the report or a value was
 * held back or withdrawn here, the report names no whole publication, a value it names was not read, or a value
 * read here was not proved against the report read here.
 */
export const returnedResultWithheld = (
    report: DiagnosticReport,
    observations: readonly Observation[],
): string | undefined => {
    const held = withheldText(report);
    if (held) return held;
    // By the member id alone, whatever edition a link names, so no link path reaches past a hold.
    const named = (report.result ?? [])
        .map((reference) => referenceTarget(reference.reference, "Observation")?.id)
        .filter((id): id is string => Boolean(id));
    const byId = new Map(observations.filter((observation) => observation.id).map((observation) => [observation.id!, observation]));
    const heldMember = named.map((id) => withheldText(byId.get(id))).find(Boolean);
    if (heldMember) return heldMember;
    if (!isReturnedResult(report)) return undefined;
    if (report.status === "entered-in-error") return WITHDRAWN_RESULT_TEXT;
    const publication = publicationOf(report);
    if (!whole(publication, named)) return WITHHELD_RESULT_TEXT;
    return named.every((id) => {
        const observation = byId.get(id);
        return observation !== undefined && stands(report, publication, observation);
    }) ? undefined : WITHHELD_RESULT_TEXT;
};
