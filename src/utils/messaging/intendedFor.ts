import type { Communication, Reference } from "fhir/r4";

/** On a patient's message to the front desk: the member of staff they meant it for. */
export const INTENDED_FOR_EXTENSION = "https://akashichealthrecords.com/fhir/extensions/intended-for";

export const withIntendedFor = (communication: Communication, intendedFor: Reference): Communication => ({
  ...communication,
  extension: [
    ...(communication.extension ?? []).filter((extension) => extension.url !== INTENDED_FOR_EXTENSION),
    { url: INTENDED_FOR_EXTENSION, valueReference: { reference: intendedFor.reference } },
  ],
});

export const intendedForOf = (communication: Communication): Reference | undefined =>
  communication.extension?.find((extension) => extension.url === INTENDED_FOR_EXTENSION)?.valueReference;

/** Where the server sent a patient's message when it could not go to the person it was written to. */
export interface DeskRoute {
  threadId: string;
  organizationId: string;
  intendedFor?: Reference;
}

export const readDeskRoute = (sent: unknown): DeskRoute | undefined => {
  const route = (sent as { routedToFrontDesk?: { threadId?: unknown; organizationId?: unknown; intendedFor?: { reference?: unknown } } } | null)?.routedToFrontDesk;
  if (typeof route?.threadId !== "string" || typeof route.organizationId !== "string" || !route.organizationId) return undefined;
  const reference = typeof route.intendedFor?.reference === "string" ? route.intendedFor.reference : undefined;
  return { threadId: route.threadId, organizationId: route.organizationId, ...(reference ? { intendedFor: { reference } } : {}) };
};
