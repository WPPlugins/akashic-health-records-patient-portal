import React, { useMemo, useState } from 'react';
import type { Encounter, Patient } from 'fhir/r4';
import { Check, Loader2, TriangleAlert } from 'lucide-react';
import { Input } from '../../../components/ui/input';
import { useObservationServiceContext } from '../../../services/ObservationService';
import { buildVitalObservations, SIMPLE_VITALS, computeBmi, type VitalsInput } from './vitalsCatalog';

type RawVitals = Partial<Record<keyof VitalsInput, string>>;

type SaveStatus = { kind: 'idle' } | { kind: 'success'; count: number } | { kind: 'error' } | { kind: 'empty' };

interface Props {
  patient?: Patient;
  encounter?: Encounter;
  onSaved?: () => void;
}

/**
 * Compact nurse-facing vitals-entry grid - one-shot capture (no edit-existing/de-dup, a fast-follow).
 * Raw string state per field so the inputs never fight the user over partial numeric entry; parsed to
 * numbers only on save. BMI is derived live from height/weight as the user types.
 */
export const VitalsForm: React.FC<Props> = ({ patient, encounter, onSaved }) => {
  const { createObservation } = useObservationServiceContext();
  const [raw, setRaw] = useState<RawVitals>({});
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<SaveStatus>({ kind: 'idle' });

  const bmi = useMemo(
    () => computeBmi(parseFloat(raw.height ?? ''), parseFloat(raw.weight ?? '')),
    [raw.height, raw.weight],
  );

  const anyFilled = useMemo(
    () => (['systolic', 'diastolic', ...SIMPLE_VITALS.map((v) => v.key)] as (keyof VitalsInput)[])
      .some((key) => (raw[key] ?? '').trim() !== ''),
    [raw],
  );

  if (!patient?.id) {
    return (
      <div className="rounded-lg border border-dashed border-line p-4 text-sm text-faint">
        Vitals capture needs a patient — none selected.
      </div>
    );
  }

  const setField = (key: keyof VitalsInput) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setRaw((prev) => ({ ...prev, [key]: e.target.value }));
    setStatus((prev) => (prev.kind === 'idle' ? prev : { kind: 'idle' }));
  };

  const handleSave = async () => {
    setSaving(true);
    setStatus({ kind: 'idle' });
    try {
      const parsed: VitalsInput = {};
      const assign = (key: keyof VitalsInput) => {
        const n = parseFloat(raw[key] ?? '');
        if (!Number.isNaN(n)) parsed[key] = n;
      };
      assign('systolic');
      assign('diastolic');
      for (const v of SIMPLE_VITALS) assign(v.key);

      const obs = buildVitalObservations(parsed, patient.id as string, encounter?.id, new Date().toISOString());

      // If no valid observations were built, show a neutral nudge and return early
      if (obs.length === 0) {
        setStatus({ kind: 'empty' });
        setSaving(false);
        return;
      }

      await Promise.all(obs.map(createObservation));

      setRaw({});
      setStatus({ kind: 'success', count: obs.length });
      onSaved?.();
    } catch (err) {
      console.error('Failed to save vitals:', err);
      setStatus({ kind: 'error' });
    } finally {
      setSaving(false);
    }
  };

  // The only-one-BP-half case is the common "why didn't it save" gotcha; call it out specifically.
  // Otherwise the filled value(s) just weren't parseable numbers, so keep the nudge generic.
  const sysFilled = (raw.systolic ?? '').trim() !== '';
  const diaFilled = (raw.diastolic ?? '').trim() !== '';
  const emptyHint = sysFilled !== diaFilled
    ? 'Blood pressure needs both numbers to record.'
    : 'Enter a number to save.';

  return (
    <div className="rounded-lg border border-line p-4 space-y-3">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {/* Two columns, because this cell holds TWO fields where every other holds one. In a single
            column each input was 63px, and 14px of field padding either side left ~35px of text -
            not enough for three digits, so a systolic of 120 clipped its last digit. The padding is
            --ak-field-padding-x and is right; the cell was too narrow for what it carries. */}
        <div className="col-span-2">
          <label className="block text-xs text-ink-muted mb-1">Systolic / Diastolic (mmHg)</label>
          <div className="flex items-center gap-1.5">
            <Input type="number" step="any" placeholder="120" value={raw.systolic ?? ''} onChange={setField('systolic')} disabled={saving} />
            <span className="text-faint">/</span>
            <Input type="number" step="any" placeholder="80" value={raw.diastolic ?? ''} onChange={setField('diastolic')} disabled={saving} />
          </div>
        </div>
        {SIMPLE_VITALS.map((v) => (
          <div key={v.key}>
            <label className="block text-xs text-ink-muted mb-1">{v.label} ({v.unitDisplay})</label>
            <Input type="number" step="any" value={raw[v.key] ?? ''} onChange={setField(v.key)} disabled={saving} />
          </div>
        ))}
        <div>
          <label className="block text-xs text-ink-muted mb-1">BMI</label>
          <div className="h-9 flex items-center px-3 rounded-md border border-line bg-sunken text-sm text-ink tabular-nums">
            {bmi ?? '—'}
          </div>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs" aria-live="polite">
          {status.kind === 'success' && (
            <span className="inline-flex items-center gap-1 text-emerald-600">
              <Check className="w-3 h-3" />Saved · {status.count} recorded
            </span>
          )}
          {status.kind === 'error' && (
            <span className="inline-flex items-center gap-1 text-red-600">
              <TriangleAlert className="w-3 h-3" />Couldn't save — retry
            </span>
          )}
          {status.kind === 'empty' && (
            <span className="text-faint">
              {emptyHint}
            </span>
          )}
        </div>
        <button type="button" className="btn btn-green" disabled={!anyFilled || saving} onClick={() => void handleSave()}>
          {saving
            ? <span className="inline-flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" />Saving…</span>
            : 'Save vitals'}
        </button>
      </div>
    </div>
  );
};

export default VitalsForm;
