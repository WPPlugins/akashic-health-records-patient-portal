import type { LabConnection, ResultReturnGap, ResultReturnView } from "../../../../hooks/useLabConnections.ts";

// What a screen says about results coming back from a laboratory, from the server's own record of
// the laboratory's server. Separate from whether orders go to it electronically.

const GAP_WORDS: Record<ResultReturnGap, string> = {
    "capability-statement": "it did not describe itself as a FHIR server",
    "fhir-r4": "it does not run FHIR R4",
    "report-read": "its reports cannot be read one by one",
    "report-search": "its reports cannot be searched",
    "search-based-on": "its reports cannot be found by the order they answer",
    "search-last-updated": "its reports cannot be found by when they changed",
    "result-read": "the results inside a report cannot be read",
    "account-scope-unconfirmed": "nobody has said how its reports are limited to this practice's account",
    "account-parameter": "it does not search reports by the account parameter named here",
};

const REASON_WORDS: Record<string, string> = {
    "no-sign-in": "no sign-in is saved for it",
    refused: "it refused the sign-in",
    "rate-limited": "it asked us to wait",
    unreachable: "it did not answer",
    "timed-out": "it did not answer in time",
    redirected: "it sent us to another address, which is never followed",
    "unsafe-base": "its address is not a secure public one",
};

export const gapWords = (gaps: ResultReturnGap[] | undefined): string[] =>
    (gaps ?? []).map((gap) => GAP_WORDS[gap] ?? "something it needs is missing");

export const reasonWords = (reason: string | undefined): string =>
    REASON_WORDS[reason ?? ""] ?? "its answer could not be read";

/** One line for a laboratory row, or nothing where results cannot come back this way or nothing was said. */
export const returnWords = (connection: LabConnection): string | undefined => {
    const view = connection.resultReturn;
    if (!view || view.state === "not-applicable") return undefined;
    if (view.state === "unchecked") return "Whether results can come back from it has not been checked.";
    if (view.state === "unavailable") return `Whether results can come back could not be checked: ${reasonWords(view.reason)}.`;
    if (view.state === "unsupported") return `Results cannot come back from it: ${gapWords(view.missing).join("; ")}.`;
    if (view.ready) return "Results come back from it electronically.";
    return "It offers what result return needs, but Akashic does not read results from laboratories yet.";
};

// Why the last read did not reach the laboratory's reports, in the practice's words.
const NOT_READ_BECAUSE: Record<string, string> = {
    "rate-limited": "the laboratory asked to wait before it is read again",
    unreachable: "the laboratory could not be reached",
    refused: "the laboratory refused the sign-in or the request",
    redirected: "the laboratory sent the read somewhere else, which is not followed",
    "timed-out": "the laboratory took too long to answer",
    "over-budget": "the read ran out of time",
    "too-large": "the laboratory's answer was larger than is accepted",
    truncated: "the laboratory's answer was cut short",
    unreadable: "the laboratory's answer could not be read",
    looped: "the laboratory's pages led back on themselves",
    "off-base": "the laboratory pointed outside its own address, which is not followed",
    "unsafe-base": "the laboratory's address is not one reports are read from",
    "too-many": "a report named more results than are accepted",
};

/** The last read of the practice's account, said as it went; a read that was not whole is never said as read. */
export const lastReadWords = (last: NonNullable<ResultReturnView["lastRead"]>): string => {
    const at = new Date(last.at).toLocaleString();
    if (last.outcome === "read") return `Last read ${at}. Its reports were taken in.`;
    if (last.outcome === "partial") return `Last read ${at}. Some reports could not be taken in, so that read is repeated next time.`;
    return `Last read ${at} did not reach its reports: ${NOT_READ_BECAUSE[last.reason ?? ""] ?? "the laboratory could not be read"}. It is tried again.`;
};
