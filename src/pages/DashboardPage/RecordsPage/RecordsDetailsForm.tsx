import { useState } from "react";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { SelectControl } from "../../../components/ui/select-control.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import { ToggleGroupControl, ToggleGroupControlOption } from "../../../components/ui/toggle-group-control.tsx";
import type { RecordsBasis, RecordsDetailsChange, RecordsRecipient, RecordsRequest, RecordsScope } from "../../../services/RecordsService.tsx";
import { BASIS_UNAVAILABLE, SCOPE_LABEL, basisOptions } from "./recordsWords.ts";

export interface RecordsDraft {
  dueAt: string;
  scope: RecordsScope;
  basis: RecordsBasis["kind"] | "";
  note: string;
  toName: string;
  toFax: string;
  method: RecordsRecipient["method"];
}

const draftOf = (request: RecordsRequest): RecordsDraft => ({
  dueAt: request.dueAt ?? "", scope: request.scope, basis: request.basis?.kind ?? "", note: request.basis?.note ?? "",
  toName: request.recipient?.name ?? "", toFax: request.recipient?.fax ?? "", method: request.recipient?.method ?? "fax",
});

interface Props {
  // The version the editor opened; every change is measured against it and saved at it.
  base: RecordsRequest;
  current: RecordsRequest;
  carried?: Partial<RecordsDraft>;
  busy: boolean;
  locked?: string;
  onSave: (change: RecordsDetailsChange) => void;
  onReconcile: (edits: Partial<RecordsDraft>) => void;
}

// Sends only what this editor changed from the version it opened. Changing which records, the basis or where
// they go voids an approval on the server, so a field nobody touched here is never resent, and a newer version
// is never saved over until the editor has looked at it.
const RecordsDetailsForm = ({ base, current, carried, busy, locked, onSave, onReconcile }: Props) => {
  const incoming = base.direction === "incoming";
  const opened = draftOf(base);
  const [draft, setDraft] = useState<RecordsDraft>({ ...opened, ...carried });
  const set = <K extends keyof RecordsDraft>(key: K, value: RecordsDraft[K]) => setDraft((was) => ({ ...was, [key]: value }));
  const { dueAt, scope, basis, note, toName, toFax, method } = draft;
  const edits = Object.fromEntries(
    (Object.keys(draft) as (keyof RecordsDraft)[]).filter((key) => draft[key] !== opened[key]).map((key) => [key, draft[key]]),
  ) as Partial<RecordsDraft>;

  const change: RecordsDetailsChange = {};
  if (dueAt && dueAt !== opened.dueAt) change.dueAt = dueAt;
  if (incoming && scope !== opened.scope) change.scope = scope;
  if (incoming && basis && (basis !== opened.basis || note.trim() !== opened.note)) {
    change.basis = { kind: basis, ...(note.trim() ? { note: note.trim() } : {}) };
  }
  const recipientChanged = toName.trim() !== opened.toName || toFax.trim() !== opened.toFax
    || (Boolean(toName.trim()) && method !== base.recipient?.method);
  if (incoming && toName.trim() && recipientChanged) {
    change.recipient = { name: toName.trim(), method, ...(toFax.trim() ? { fax: toFax.trim() } : {}) };
  }
  const invalid = (basis === "other" && !note.trim()) || (change.recipient?.method === "fax" && !change.recipient.fax);
  const empty = Object.keys(change).length === 0;
  const stale = current.version !== base.version;
  const still = busy || Boolean(locked);

  return (
    <div className="records-form records-edit">
      <div className="records-field">
        <Label htmlFor="records-edit-due">Due</Label>
        <Input id="records-edit-due" type="date" value={dueAt} disabled={still} onChange={(event) => set("dueAt", event.target.value)} />
      </div>
      {incoming && (
        <>
          <ToggleGroupControl label="Which records" value={scope} isBlock disabled={still}
            onChange={(value) => set("scope", value === "all" ? "all" : "practice")}>
            <ToggleGroupControlOption value="practice" label={SCOPE_LABEL.practice} />
            <ToggleGroupControlOption value="all" label={SCOPE_LABEL.all} />
          </ToggleGroupControl>
          <SelectControl label="Basis for release" value={basis} disabled={still}
            options={basisOptions(current.basis?.kind)}
            onChange={(value) => set("basis", value as RecordsBasis["kind"] | "")} />
          {basis && BASIS_UNAVAILABLE[basis] && <p className="records-note">{BASIS_UNAVAILABLE[basis]}</p>}
          {basis === "other" && (
            <div className="records-field">
              <Label htmlFor="records-edit-note">Explain the basis *</Label>
              <Textarea id="records-edit-note" value={note} disabled={still} onChange={(event) => set("note", event.target.value)} />
            </div>
          )}
          <div className="records-row-fields">
            <div className="records-field">
              <Label htmlFor="records-edit-to">Send to</Label>
              <Input id="records-edit-to" value={toName} disabled={still} onChange={(event) => set("toName", event.target.value)} />
            </div>
            <div className="records-field">
              <Label htmlFor="records-edit-tofax">Their fax</Label>
              <Input id="records-edit-tofax" value={toFax} inputMode="tel" disabled={still} onChange={(event) => set("toFax", event.target.value)} />
            </div>
          </div>
          <ToggleGroupControl label="How it goes" value={method} isBlock disabled={still}
            onChange={(value) => set("method", value === "download" ? "download" : value === "print" ? "print" : "fax")}>
            <ToggleGroupControlOption value="fax" label="Fax" />
            <ToggleGroupControlOption value="download" label="Download" />
            <ToggleGroupControlOption value="print" label="Print" />
          </ToggleGroupControl>
          <p className="records-note">Saving a recipient records you as the person who verified it.</p>
        </>
      )}
      {locked && <p className="records-note">{locked}</p>}
      {!locked && stale && (
        <p className="records-note">Someone changed this request after you started editing. Your edits are kept; review them against the latest before saving.</p>
      )}
      {!locked && (
        <div className="records-actions">
          {stale
            ? <Button className="btn btn-blue" disabled={busy} onClick={() => onReconcile(edits)}>Review against the latest</Button>
            : <Button className="btn btn-blue" disabled={busy || empty || invalid} onClick={() => onSave(change)}>Save details</Button>}
        </div>
      )}
    </div>
  );
};

export default RecordsDetailsForm;
