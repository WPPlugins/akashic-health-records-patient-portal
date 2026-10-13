import { useState } from "react";
import { Button } from "../../../components/ui/button.tsx";
import { Checkbox } from "../../../components/ui/checkbox.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { ToggleGroupControl, ToggleGroupControlOption } from "../../../components/ui/toggle-group-control.tsx";
import type { CandidateDecision, ImportCandidate, ImportCandidateFields, UncertainMark } from "../../../services/RecordsService.tsx";
import { FIELD_LABEL, KIND_LABEL, MARK_LABEL, quoted, SEPARATOR } from "./recordsImportWords.ts";

interface Props {
  candidate: ImportCandidate;
  /** Why accepting is not possible yet, shown instead of the Add button. */
  blocked?: string;
  mayDecide: boolean;
  busy: boolean;
  onDecide: (decision: Pick<CandidateDecision, "decision" | "edits" | "confirmed">) => void;
}

const EDITABLE = ["text", "date", "dosage", "value", "reaction"] as const;

const ImportCandidateRow = ({ candidate, blocked, mayDecide, busy, onDecide }: Props) => {
  const [editing, setEditing] = useState(false);
  const [edits, setEdits] = useState<Partial<ImportCandidateFields>>({});
  const [confirmed, setConfirmed] = useState<UncertainMark[]>([]);
  // Checks and corrections belong to the proposal they were made against; a changed one starts unchecked.
  const identity = [candidate.candidateId, candidate.version,
    candidate.digest ?? JSON.stringify([candidate.fields, candidate.uncertain, candidate.source])].join("|");
  const [checkedAgainst, setCheckedAgainst] = useState(identity);
  if (checkedAgainst !== identity) {
    setCheckedAgainst(identity);
    setEditing(false);
    setEdits({});
    setConfirmed([]);
  }
  const fields = { ...candidate.fields, ...edits };
  const edited = new Set(Object.keys(edits));
  const open = candidate.uncertain.filter((mark) => !edited.has(mark) && !confirmed.includes(mark));
  const checks = open.filter((mark) => mark !== "assertion");
  // A value the original does not tie to this item is not offered; staff add it, or confirm there is none.
  const unassigned = (mark: UncertainMark) => (EDITABLE as readonly string[]).includes(mark) && fields[mark as typeof EDITABLE[number]] === undefined;
  const id = "import-" + candidate.candidateId;
  const facts = [KIND_LABEL[candidate.kind], fields.date, fields.dosage, fields.value, fields.reaction].filter(Boolean).join(SEPARATOR);
  const commit = candidate.commit;
  const pending = candidate.decision === "pending" && mayDecide;
  const resumable = candidate.decision === "accepted" && (commit?.state === "committing" || commit?.state === "evidence-owed");

  return (
    <li className="records-import-item">
      <div className="records-import-item__head">
        <span className="records-import-item__what">
          <b>{fields.text}{fields.assertion === "absent" ? " (recorded as not present)" : ""}</b>
          <small>{facts}</small>
          {candidate.source.lines?.length ? (
            <small className="records-import-item__source">
              {candidate.source.lines.map((line) => "Page " + line.page + ", line " + line.line + ": " + quoted(line.text)).join(" ")}
            </small>
          ) : candidate.structured ? <small className="records-import-item__source">From the structured record that was sent</small> : null}
          {candidate.possibleDuplicates?.length ? <small className="records-import-item__warn">May already be on this chart</small> : null}
        </span>

        {candidate.decision === "declined" && <span className="records-import-item__done">Declined</span>}
        {candidate.decision === "accepted" && commit?.state === "committed" && <span className="records-import-item__added">Added to the chart</span>}
        {commit?.state === "rejected" && <span className="records-import-item__warn">Not added. {commit.reason}</span>}
        {resumable && (
          <span className="records-import-item__actions">
            <span className="records-import-item__done">{commit?.state === "evidence-owed" ? "Added; still recording who added it" : "Not confirmed yet"}</span>
            {mayDecide && <Button className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => onDecide({ decision: "accept" })}>Try again</Button>}
          </span>
        )}
        {pending && (
          <span className="records-import-item__actions">
            {!candidate.structured && !editing && <Button className="btn btn-blue-ghost-sm" disabled={busy} onClick={() => setEditing(true)}>Correct</Button>}
            <Button className="btn btn-red-ghost-sm" disabled={busy} onClick={() => onDecide({ decision: "decline" })}>Decline</Button>
            {!blocked && (
              <Button className="btn btn-blue-ghost-sm" disabled={busy || open.length > 0 || fields.assertion === "uncertain"}
                onClick={() => onDecide({ decision: "accept", ...(edited.size ? { edits } : {}), ...(confirmed.length ? { confirmed } : {}) })}>
                Add to chart
              </Button>
            )}
          </span>
        )}
      </div>

      {pending && blocked && <p className="records-note">{blocked}</p>}

      {pending && editing && (
        <div className="records-import-item__edit">
          {EDITABLE.filter((name) => name === "text" || candidate.fields[name] !== undefined || name in edits || candidate.uncertain.includes(name)).map((name) => (
            <div className="records-field" key={name}>
              <Label htmlFor={id + "-" + name}>{FIELD_LABEL[name]}</Label>
              <Input id={id + "-" + name} value={fields[name] ?? ""} disabled={busy}
                onChange={(event) => setEdits({ ...edits, [name]: event.target.value })} />
            </div>
          ))}
          <ToggleGroupControl label="The original records it as" value={fields.assertion === "uncertain" ? "" : fields.assertion} isBlock disabled={busy}
            onChange={(value) => setEdits({ ...edits, assertion: value === "absent" ? "absent" : "present" })}>
            <ToggleGroupControlOption value="present" label="Present" />
            <ToggleGroupControlOption value="absent" label="Not present" />
          </ToggleGroupControl>
        </div>
      )}

      {pending && checks.length > 0 && (
        <div className="records-import-item__checks">
          {checks.map((mark) => (
            <label key={mark} className="records-import-item__check" htmlFor={id + "-check-" + mark}>
              <Checkbox id={id + "-check-" + mark} disabled={busy}
                onCheckedChange={(checked) => setConfirmed(checked ? [...confirmed, mark] : confirmed.filter((m) => m !== mark))} />
              <span>{unassigned(mark) ? "The original gives no " + MARK_LABEL[mark].replace(/^the /, "") + " for this item; leave it out" : "I checked " + MARK_LABEL[mark] + " against the original"}</span>
            </label>
          ))}
        </div>
      )}
      {pending && fields.assertion === "uncertain" && !editing && (
        <p className="records-note">Say whether the original records this as present or not: choose Correct.</p>
      )}
    </li>
  );
};

export default ImportCandidateRow;
