import type { PractitionerRole } from "fhir/r4";

export type AdoptOwnNewRoleOutcome = "ignored" | "adopted" | "refresh-failed" | "stale";

interface AdoptOwnNewRoleDeps {
  isMine: (role: PractitionerRole) => boolean;
  reMint: () => Promise<string | null>;
  tokenReady?: (token: string) => boolean;
  waitBeforeRetry?: () => Promise<void>;
  maxAttempts?: number;
  adopt: (role: PractitionerRole) => void;
  /** False once the session or practice that saw the role has changed. */
  stillCurrent: () => boolean;
  onRefreshFailed: () => void;
}

export const roleMayReplace = (next: PractitionerRole, held?: PractitionerRole): boolean => {
  if (!held?.meta?.versionId) return true;
  const nextVersion = next.meta?.versionId;
  if (!nextVersion) return false;
  if (nextVersion === held.meta.versionId) return true;
  const newer = Number(nextVersion);
  const current = Number(held.meta.versionId);
  return Number.isSafeInteger(newer) && Number.isSafeInteger(current) && newer > current;
};

/** A newer event for one role retires every pending handler for its older body. */
export const createLatestRoleClaim = () => {
  const latest = new Map<string, PractitionerRole>();
  return (role: PractitionerRole): (() => boolean) | undefined => {
    if (!role.id || !roleMayReplace(role, latest.get(role.id))) return undefined;
    latest.set(role.id, role);
    return () => latest.get(role.id!) === role;
  };
};

// A role added to yourself opens its workspace only with a token that carries its scopes, so the
// workspace waits for a successful refresh; a failed one keeps the saved role and the old session.
export async function adoptOwnNewRole(role: PractitionerRole, deps: AdoptOwnNewRoleDeps): Promise<AdoptOwnNewRoleOutcome> {
  if (!deps.isMine(role)) return "ignored";
  const attempts = Math.max(1, deps.maxAttempts ?? 1);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!deps.stillCurrent()) return "stale";
    const token = await deps.reMint().catch(() => null);
    if (!deps.stillCurrent()) return "stale";
    if (!token) break;
    if (!deps.tokenReady || deps.tokenReady(token)) {
      deps.adopt(role);
      return "adopted";
    }
    if (attempt + 1 < attempts) {
      await deps.waitBeforeRetry?.();
    }
  }
  deps.onRefreshFailed();
  return "refresh-failed";
}
