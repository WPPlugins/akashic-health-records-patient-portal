import type { MedicationRequest, MedicationStatement } from "fhir/r4";
import { isFromAnotherHealthSystem } from "./personalRecordSource";

// What a medication record says, from its own status, intent and negation only, for every list and summary. A prescription
// is a recorded order, not proof it is taken; a statement is reported use; anything else stays visible in its own words.
export type MedicationMeaning =
    | { group: "hidden" }
    | { group: "current"; kind: "prescription" | "reported-use" }
    | { group: "other"; label: string }
    // An imported order its health system still lists as active: shown as that, never as a medicine taken now.
    | { group: "elsewhere"; label: string }
    | { group: "past"; label: string };

/** The intents that make an order a prescription. A proposal, a plan or an option is not one. */
const FORMAL_ORDER = new Set(["order", "original-order", "reflex-order", "filler-order", "instance-order"]);

const REQUEST_STATUS: Record<string, string> = {
    "on-hold": "On hold",
    unknown: "Status unknown",
    stopped: "Stopped",
    completed: "Completed",
    cancelled: "Cancelled",
};

const REQUEST_INTENT: Record<string, string> = { proposal: "Proposed", plan: "Planned", option: "An option" };

const STATEMENT_STATUS: Record<string, string> = {
    intended: "Intended",
    "on-hold": "On hold",
    unknown: "Status unknown",
    stopped: "Stopped",
    completed: "Completed",
    "not-taken": "Recorded as not taken",
};

const said = (table: Record<string, string>, value: string | undefined, absent: string): string =>
    value ? table[value] ?? `Recorded as ${value}` : absent;

/** What an imported formal order is called: what the other system recorded, never a prescription written here. */
export const IMPORTED_REQUEST = "Prescription from another health system";
/** Whether a request's intent makes it an order; a proposal, plan or option never is. */
export const isFormalOrder = (intent: string | undefined): boolean => Boolean(intent && FORMAL_ORDER.has(intent));
const IMPORTED_INTENT: Record<string, string> = { proposal: "Proposed by another health system", plan: "Planned at another health system",
    option: "An option from another health system" };
/** What an imported request is called by its own intent: only a formal order is called a prescription. */
export const importedRequestWord = (intent: string | undefined): string =>
    isFormalOrder(intent) ? IMPORTED_REQUEST : intent && IMPORTED_INTENT[intent] ? IMPORTED_INTENT[intent] : "Medicine from another health system";
/** What a request naming no medicine is called; an imported one is never called a prescription. */
export const unnamedRequest = (request: Pick<MedicationRequest, "extension">): string =>
    isFromAnotherHealthSystem(request) ? "Medicine not named" : "Prescription";

export const requestMeaning = (request: Pick<MedicationRequest, "status" | "intent" | "doNotPerform" | "extension">): MedicationMeaning => {
    const { status, intent } = request;
    const imported = isFromAnotherHealthSystem(request);
    // Every label an imported request gets says it was imported, whatever its status.
    const mark = (label: string) => imported ? [importedRequestWord(intent), label].filter(Boolean).join(" · ") : label;
    if (status === "entered-in-error" || status === "draft") return { group: "hidden" };
    if (status === "stopped" || status === "completed" || status === "cancelled") return { group: "past", label: mark(said(REQUEST_STATUS, status, "")) };
    // An order not to give a medicine is never a claim that it is prescribed.
    if (request.doNotPerform === true) return { group: "other", label: mark("Recorded instruction not to take this") };
    const formal = isFormalOrder(intent);
    // Only an outside order is an outside prescription; it shows where it is still active, never as proof it is taken.
    if (imported && status === "active" && formal) return { group: "elsewhere", label: mark("still active there") };
    if (imported) return { group: "other", label: mark(status === "active" ? "" : said(REQUEST_STATUS, status, "Status not recorded")) };
    if (status === "active" && formal) return { group: "current", kind: "prescription" };
    const label = [
        formal ? undefined : said(REQUEST_INTENT, intent, "Intent not recorded"),
        status === "active" ? undefined : said(REQUEST_STATUS, status, "Status not recorded"),
    ].filter(Boolean).join(" · ");
    return { group: "other", label };
};

export const statementMeaning = (statement: Pick<MedicationStatement, "status">): MedicationMeaning => {
    const status = statement.status as string | undefined;
    if (status === "entered-in-error" || status === "draft") return { group: "hidden" };
    if (status === "stopped" || status === "completed" || status === "not-taken") return { group: "past", label: said(STATEMENT_STATUS, status, "") };
    if (status === "active") return { group: "current", kind: "reported-use" };
    return { group: "other", label: said(STATEMENT_STATUS, status, "Status not recorded") };
};

/**
 * Who reported a statement, from its own `informationSource` only. The subject is themselves, a RelatedPerson is the
 * person caring for them, a clinician or practice is named as recorded; nothing else is guessed, so an absent or
 * unfamiliar source is said to be unrecorded rather than credited to the patient or the care team.
 */
export type StatementSource =
    | { who: "patient" }
    | { who: "helper"; name?: string }
    | { who: "clinician"; name?: string }
    | { who: "unknown" };

export const statementSource = (statement: Pick<MedicationStatement, "informationSource" | "subject">): StatementSource => {
    const reference = statement.informationSource?.reference ?? "";
    const name = statement.informationSource?.display?.trim() || undefined;
    if (reference.startsWith("Patient/") && reference === statement.subject?.reference) return { who: "patient" };
    if (reference.startsWith("RelatedPerson/")) return { who: "helper", name };
    if (/^(Practitioner|PractitionerRole|Organization)\//.test(reference)) return { who: "clinician", name };
    return { who: "unknown" };
};
