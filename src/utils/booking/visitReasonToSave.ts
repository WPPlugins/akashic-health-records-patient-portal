import type { CodeableConcept } from 'fhir/r4';

/**
 * The reasonCode a desk save writes. The form edits only the first reason's text, so an untouched reason keeps the
 * whole saved list, coded entries included: those carry what sensitivity labels and the Encounter read.
 */
export const visitReasonToSave = (
    saved: CodeableConcept[] | undefined,
    typed: string,
): CodeableConcept[] | undefined => {
    const reasons = saved ?? [];
    const text = typed.trim();
    const [first, ...rest] = reasons;
    if (text === (first?.text ?? '').trim()) return reasons.length ? reasons : undefined;
    if (text) return [{ ...first, text }, ...rest];
    // Cleared: only the words go; any coding, extension and every other reason stay. An empty concept is dropped.
    const remaining: CodeableConcept = { ...first };
    delete remaining.text;
    const kept = Object.keys(remaining).length ? [remaining, ...rest] : rest;
    return kept.length ? kept : undefined;
};

/** A new desk booking needs a reason; an edit may save with none, since a visit booked online can have none. */
export const visitReasonMissing = (editing: boolean, typed: string): boolean => !editing && !typed.trim();
