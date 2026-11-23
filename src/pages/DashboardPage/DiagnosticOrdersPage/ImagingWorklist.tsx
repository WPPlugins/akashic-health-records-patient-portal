import type { ReactNode } from "react";
import type { DiagnosticOrderQueueRow } from "../../../hooks/useDiagnosticOrderQueue.ts";
import { stateLabel } from "./queueLines.ts";
import "./ImagingWorklist.css";

/** The middle dot that joins the facts on a line. */
export const SEP = " \u00b7 ";

const MINUTE_MS = 60000;
/** Performed with no images for this long is the state worth chasing, so its age turns amber. */
const LATE_MINUTES = 30;

const minutesSince = (iso: string | undefined, now: number): number | undefined => {
  if (!iso) return undefined;
  const at = new Date(iso).getTime();
  return Number.isNaN(at) ? undefined : Math.max(0, Math.floor((now - at) / MINUTE_MS));
};

/** Elapsed time as a department says it: minutes, then hours, then days. */
export const elapsed = (minutes?: number): string | undefined => {
  if (minutes === undefined) return undefined;
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + " hr";
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : days + " days";
};

/** A time today is the time alone; any other day carries its date. */
export const bookedAt = (iso?: string, now = Date.now()): string | undefined => {
  if (!iso) return undefined;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (at.toDateString() === new Date(now).toDateString()) return time;
  return at.toLocaleDateString("en-US", { month: "short", day: "numeric" }) + ", " + time;
};

const isUrgent = (row: DiagnosticOrderQueueRow) => row.priority === "stat" || row.priority === "urgent";

type Tone = "wait" | "go" | "done" | "bad" | "warn";

/** Past this, a pending import has probably lost its completion event and wants checking. */
export const SLOW_IMPORT_MINUTES = 120;

/** An upload the order says is still importing, and whether it has been going too long. */
const pendingImport = (row: DiagnosticOrderQueueRow, now: number) => {
  if (row.imageImport?.state !== "pending") return undefined;
  return { slow: (minutesSince(row.imageImport.startedAt, now) ?? 0) >= SLOW_IMPORT_MINUTES };
};

/** The line under the study that says what happened to its upload, when the order records one. */
const importNote = (row: DiagnosticOrderQueueRow, now: number): string | undefined => {
  const read = row.readElsewhere;
  if (read?.declinedAt && !read.returnedAt) {
    return (read.reader ?? "The reader") + " declined" + (read.declineReason ? ": " + read.declineReason : ".") + " Send it elsewhere.";
  }
  const outside = row.outsideRead;
  if (outside && !outside.confirmation) {
    return "Akashic sends nothing to " + outside.reader + ". Record what they say once the study reaches them.";
  }
  if (outside?.confirmation?.outcome === "not-received") return outside.reader + " did not get the study. Send it again.";
  if (row.images?.instances) return undefined;
  if (row.imageImport?.state === "failed") {
    const reason = row.imageImport.reason ?? "The upload failed; nothing was filed.";
    return row.imageImport.alreadyFiled ? reason : reason + " Upload the study again.";
  }
  const pending = pendingImport(row, now);
  if (!pending) return undefined;
  // Finished but held from filing by its malware check: the server says why, never "still being processed".
  if (row.imageImport?.filingHeld) return row.imageImport.reason ?? "The import finished but was not filed.";
  return pending.slow
    ? "Processing is taking longer than usual. Check again before uploading anything."
    : "Uploaded, still being processed. Do not upload it again.";
};

/** The one word that says where the study stands, and its tone. */
const standing = (row: DiagnosticOrderQueueRow, importing: boolean, now: number): { word: string; tone: Tone } => {
  if (row.state === "ordered") {
    if (row.priority === "stat") return { word: "STAT", tone: "bad" };
    if (row.priority === "urgent") return { word: "Urgent", tone: "bad" };
    return { word: "Ordered", tone: "wait" };
  }
  if (row.state === "scheduled") return { word: "Scheduled", tone: "go" };
  if (row.state === "performed") {
    const read = row.readElsewhere;
    if (read?.returnedAt) return { word: "Report returned", tone: "done" };
    if (read?.declinedAt) return { word: "Declined", tone: "warn" };
    if (read?.acceptedAt) return { word: "Being read", tone: "go" };
    if (read) return { word: "Sent to be read", tone: "wait" };
    const outside = row.outsideRead;
    if (outside?.confirmation?.outcome === "received") return { word: "With reader", tone: "go" };
    if (outside?.confirmation?.outcome === "not-received") return { word: "Did not arrive", tone: "warn" };
    if (outside) return { word: "Not confirmed", tone: "wait" };
    const instances = row.images?.instances;
    if (instances) return { word: instances + (instances === 1 ? " image" : " images"), tone: "done" };
    if (row.imageImport?.state === "failed") return { word: row.imageImport.discarded ? "Upload discarded" : "Upload failed", tone: "bad" };
    const held = row.imageImport?.state === "pending" ? row.imageImport.filingHeld : undefined;
    if (held === "held") return { word: "Being checked", tone: "wait" };
    if (held) return { word: "Not filed", tone: "bad" };
    if (pendingImport(row, now)?.slow) return { word: "Filing slow", tone: "warn" };
    if (pendingImport(row, now)) return { word: "Images filing", tone: "go" };
    if (instances === 0) return importing ? { word: "Images filing", tone: "go" } : { word: "No images yet", tone: "warn" };
    return { word: "Performed", tone: "go" };
  }
  return { word: stateLabel(row.state), tone: "wait" };
};

/** What sits under the study name: who it is for, then where and when, or who performed it. */
const detail = (row: DiagnosticOrderQueueRow, now: number) => {
  const patient = row.patientDisplay ?? "Patient not named";
  const from = row.readFor ? "from " + (row.readFor.from ?? "another practice") : undefined;
  const readBy = row.readElsewhere && !row.readElsewhere.declinedAt
    ? "read by " + (row.readElsewhere.reader ?? "another practice")
    : row.outsideRead ? "read by " + row.outsideRead.reader + ", not on Akashic" : undefined;
  if (row.state === "performed" && row.performed) {
    const by = row.performed.by ? " by " + row.performed.by : "";
    return [patient, from, "performed " + (bookedAt(row.performed.at, now) ?? "") + by, readBy].filter(Boolean).join(SEP);
  }
  if (row.state === "ordered") return [patient, from, row.orderedBy, row.question, readBy].filter(Boolean).join(SEP);
  return [patient, from, row.room, bookedAt(row.scheduledFor, now), readBy].filter(Boolean).join(SEP);
};

const TONE_CLASS: Record<Tone, string> = {
  wait: "ak-row__state",
  go: "ak-row__state imaging-row__state--go",
  done: "ak-row__state ak-row__state--good",
  bad: "ak-row__state ak-row__state--bad",
  warn: "ak-row__state ak-row__state--warn",
};

/** The method a radiology name leads with ("XR Hand PA"), shown until booking names the machine. */
const ORDERED_METHODS = new Set(["XR", "US", "CT", "CTA", "MR", "MRA", "NM", "PT", "MG", "RF", "DXA"]);
export const orderedMethod = (test?: string): string | undefined => {
  const first = test?.trim().split(/\s+/)[0];
  return first && ORDERED_METHODS.has(first) ? first : undefined;
};

/**
 * One study on the worklist: accession and modality first because a technologist works one machine at
 * a time, then the study and who it is for, how long it has waited, where it stands, and its one move.
 */
export const ImagingRow = ({ row, importing, action, now = Date.now() }: {
  row: DiagnosticOrderQueueRow;
  importing: boolean;
  action: ReactNode;
  now?: number;
}) => {
  const { word, tone } = standing(row, importing, now);
  const note = importNote(row, now);
  const since = row.state === "performed" ? minutesSince(row.performed?.at, now) : minutesSince(row.authoredOn, now);
  const waitingOnImages = row.state === "performed" && row.images?.instances === 0 && !importing && !row.imageImport;
  const late = waitingOnImages && (since ?? 0) >= LATE_MINUTES;
  const age = row.state === "scheduled" ? "\u2014" : elapsed(since) ?? "\u2014";

  return (
    <div className={"ak-card imaging-row" + (isUrgent(row) && row.state === "ordered" ? " ak-card--edge imaging-row--urgent" : "")}>
      <span className="imaging-row__acc">{row.accession ?? "\u2014"}</span>
      <span className="imaging-row__mod">{row.modality ?? orderedMethod(row.test) ?? "\u2014"}</span>
      <span className="imaging-row__who">
        <strong className="ak-card__title">{row.test ?? "Study not named"}</strong>
        <span className="ak-card__meta imaging-row__detail">{detail(row, now)}</span>
        {note ? <span className="ak-card__meta imaging-row__detail">{note}</span> : null}
      </span>
      <span className={"ak-row__age imaging-row__age" + (late ? " ak-row__state--warn" : "")}>{age}</span>
      <span className={TONE_CLASS[tone] + " imaging-row__state"}>{word}</span>
      <span className="imaging-row__acts">{action}</span>
    </div>
  );
};

/** A worklist section: the count leads, so a zero reads as settled rather than as a failed load. */
export const ImagingGroup = ({ title, rows, empty, searching, children }: {
  title: string;
  rows: DiagnosticOrderQueueRow[];
  empty: string;
  searching: boolean;
  children: (row: DiagnosticOrderQueueRow) => ReactNode;
}) => (
  <section className="imaging-group" aria-label={title}>
    <div className="ak-section-head">
      <h2 className="ak-section-title">{title}</h2>
      <span className="ak-section-head__count">{rows.length}</span>
    </div>
    {rows.length
      ? <div className="ak-card-list">{rows.map(children)}</div>
      : searching ? null : <p className="ak-card ak-empty ak-empty--compact imaging-group__empty">{empty}</p>}
  </section>
);
