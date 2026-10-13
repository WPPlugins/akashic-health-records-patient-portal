import type { RecordsBasis, RecordsDirection, RecordsRequest, RecordsRequestState, RecordsScope } from "../../../services/RecordsService.tsx";

export const STATE_LABEL: Record<RecordsRequestState, string> = {
  received: "New",
  "in-progress": "In progress",
  "awaiting-approval": "Waiting for approval",
  approved: "Approved",
  delivering: "Sending",
  "delivery-unconfirmed": "Delivery not confirmed",
  delivered: "Delivered",
  draft: "Not sent yet",
  "awaiting-records": "Waiting for records",
  "records-received": "Records received",
  filed: "Filed",
  cancelled: "Cancelled",
};

export interface RecordsQueue {
  key: string;
  label: string;
  states: RecordsRequestState[];
}

export const QUEUES: Record<RecordsDirection, RecordsQueue[]> = {
  incoming: [
    { key: "open", label: "Open", states: ["received", "in-progress"] },
    { key: "approval", label: "Approval", states: ["awaiting-approval", "approved"] },
    { key: "delivery", label: "Sending", states: ["delivering", "delivery-unconfirmed"] },
    { key: "closed", label: "Closed", states: ["delivered", "cancelled"] },
  ],
  outgoing: [
    { key: "open", label: "Open", states: ["draft", "awaiting-records"] },
    { key: "received", label: "Received", states: ["records-received"] },
    { key: "closed", label: "Closed", states: ["filed", "cancelled"] },
  ],
};

export const SCOPE_LABEL: Record<RecordsScope, string> = {
  practice: "This practice's records",
  all: "All records",
};

export const BASIS_LABEL: Record<RecordsBasis["kind"], string> = {
  treatment: "Treatment",
  "patient-directed": "The patient asked",
  authorization: "Authorization on file",
  other: "Other (explain)",
};

// Mirrors the server, which refuses this basis until the patient's own signed release can be verified.
export const BASIS_UNAVAILABLE: Partial<Record<RecordsBasis["kind"], string>> = {
  "patient-directed": "A release the patient asked for needs their own signed release, and none can be verified here yet. Nothing can be released on this basis.",
};

export const basisAvailability = (basis: RecordsBasis): string => (BASIS_UNAVAILABLE[basis.kind] ? " (not available yet)" : "");

/** The basis choices; one not available yet stays visible, and stays selectable only where it is already held. */
export const basisOptions = (held: RecordsBasis["kind"] | "" | undefined): { label: string; value: string; disabled?: boolean }[] => [
  { label: "Not decided yet", value: "" },
  ...(Object.entries(BASIS_LABEL) as [RecordsBasis["kind"], string][]).map(([value, label]) => ({
    value,
    label: label + (BASIS_UNAVAILABLE[value] ? " (not available yet)" : ""),
    disabled: Boolean(BASIS_UNAVAILABLE[value]) && value !== held,
  })),
];

/** A request someone else holds is shown as theirs until the hold lapses. */
export const claimedByOther = (request: RecordsRequest, me: string | undefined, now = Date.now()): boolean =>
  Boolean(request.claim && request.claim.by !== me && Date.parse(request.claim.until) > now);

/** The newer of two copies of a request: queues are eventually consistent, a write answer is not. */
export const newer = (a: RecordsRequest, b: RecordsRequest): RecordsRequest => (b.version > a.version ? b : a);
