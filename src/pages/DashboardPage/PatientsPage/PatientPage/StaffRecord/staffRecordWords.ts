import { readingsDayQuery, type RecordEvent } from "../../../../../utils/patientRecordStream";
import { visitTimeOf } from "../../../../../utils/visitTimeOf";

const KIND_WORD: Record<RecordEvent["kind"], string> = {
    visit: "Visit",
    care: "Course of care",
    results: "Results",
    prescription: "Prescription",
    "imported-medication": "Prescription from another health system",
    "outside-medicine": "Medicine from another health system",
    imaging: "Imaging",
    condition: "Condition",
    readings: "Readings",
};

// Where each kind of event opens in the staff chart, relative to the Record section.
const CHART_PATHS: Record<string, string> = {
    Encounter: "../management/encounters",
    EpisodeOfCare: "../management/episodes-of-care",
    DiagnosticReport: "../diagnostics/diagnostics-reports",
    MedicationRequest: "../medications/medication-requests",
};

export const chartPathOf = (event: RecordEvent): string | undefined => {
    const [type, id] = event.id.split("/");
    // A day of readings opens the readings list on that day; a condition opens the conditions list, not an edit form.
    if (event.kind === "readings" && id) return `../diagnostics/observations?${readingsDayQuery(id, (event.memberIds ?? []).map((member) => ({ id: member })))}`;
    if (event.kind === "condition") return "../clinical/conditions";
    const base = type ? CHART_PATHS[type] : undefined;
    return base && id ? `${base}/${id}` : undefined;
};

export const headlineOf = (event: RecordEvent): string =>
    [event.lead ?? KIND_WORD[event.kind], visitTimeOf(event), event.title].filter(Boolean).join(" · ");

const parse = (when?: string): Date | undefined => {
    if (!when) return undefined;
    const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when);
    const at = dateOnly
        ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]))
        : new Date(when);
    return Number.isNaN(at.getTime()) ? undefined : at;
};

export const dateOf = (when?: string): string =>
    parse(when)?.toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) ?? "No date recorded";

/** The detail's date: "Entered 29 Sept, 3:14 pm" for a result not yet released, otherwise the date. */
export const whenLineOf = (event: RecordEvent): string => {
    const stamp = event.whenWord ? stampOf(event.when) : undefined;
    return stamp ? `${event.whenWord} ${stamp}` : dateOf(event.when);
};

/** The row's date block: "14" over "Fri". */
export const dayOf = (when?: string): { day: string; weekday: string } | undefined => {
    const at = parse(when);
    return at
        ? { day: String(at.getDate()), weekday: at.toLocaleDateString(undefined, { weekday: "short" }) }
        : undefined;
};

/** "Aug 16, 4:12 PM" under a note or a filed document. */
export const stampOf = (when?: string): string | undefined =>
    parse(when)?.toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
