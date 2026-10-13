// The server refuses to begin care without every agreement in place, or without an identifiable patient
// and practice, or on any day but the visit's, and says why in its own words.
// Read structurally rather than by instanceof, so this stays a pure util.
const REFUSALS: Record<string, { status: number; fallback: string }> = {
  "agreements-outstanding": { status: 409, fallback: "Care cannot begin until every agreement is in place." },
  "agreements-unreadable": { status: 503, fallback: "The agreements could not be checked, so care did not begin." },
  "care-context-missing": {
    status: 409,
    fallback: "Care did not begin because the patient or practice for this visit could not be identified.",
  },
  "not-visit-day": { status: 409, fallback: "A patient can be marked arrived only on the day of the appointment." },
};

/** The server's sentence when a write was refused for agreements not in place or not readable. */
export const treatmentAgreementRefusal = (error: unknown): string | undefined => {
  const failure = error as { status?: unknown; body?: unknown } | null | undefined;
  const body = failure?.body as { code?: unknown; message?: unknown } | null | undefined;
  const refusal = typeof body?.code === "string" ? REFUSALS[body.code] : undefined;
  if (!refusal || failure?.status !== refusal.status) return undefined;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  return message || refusal.fallback;
};
