import { environment } from "../environments/environment";

const FHIR_ID = /^[A-Za-z0-9\-.]{1,64}$/;
const LOCAL_BASES = [environment.fhirClinicalApi, environment.fhirBaseApi];

const pathUnder = (reference: string, bases: readonly string[]): string | undefined => {
  let url: URL;
  try {
    url = new URL(reference);
  } catch {
    return undefined;
  }
  if (url.search || url.hash || url.username || url.password) return undefined;
  const full = url.origin + url.pathname;
  for (const base of bases) {
    const root = new URL(base);
    const prefix = root.origin + root.pathname.replace(/\/+$/, "") + "/";
    if (full.startsWith(prefix)) return full.slice(prefix.length);
  }
  return undefined;
};

// A relative reference or an absolute reference under this deployment's FHIR bases.
export const referencedTarget = (reference: string | undefined, type: string, localBases: readonly string[] = LOCAL_BASES): { id: string; version?: string } | undefined => {
  if (typeof reference !== "string" || !reference) return undefined;
  const absolute = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(reference);
  if (!absolute && (reference.includes("?") || reference.includes("#"))) return undefined;
  const path = absolute ? pathUnder(reference, localBases) : reference;
  const parts = path?.split("/") ?? [];
  if (parts[0] !== type || !FHIR_ID.test(parts[1] ?? "")) return undefined;
  const id = parts[1];
  if (parts.length === 2) return { id };
  if (parts.length === 4 && parts[2] === "_history" && FHIR_ID.test(parts[3])) return { id, version: parts[3] };
  return undefined;
};

export const referencedId = (reference: string | undefined, type: string, localBases?: readonly string[]): string | undefined =>
  referencedTarget(reference, type, localBases)?.id;
