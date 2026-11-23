// The access group the token lists for a practice's administrators (pre-token organization_roles).
const ADMINS_GROUP = 'Admins';

/** Whether this access token lists the group for the practice; undefined when it cannot be read. */
export function tokenGrantsAdmin(accessToken: string | null | undefined, organizationId: string | undefined, group = ADMINS_GROUP): boolean | undefined {
  if (!accessToken || !organizationId) return undefined;
  try {
    const payload = accessToken.split('.')[1];
    if (!payload) return undefined;
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const raw = claims?.organization_roles;
    if (raw === undefined || raw === null) return undefined;
    const roles = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const named = roles?.[organizationId];
    return Array.isArray(named) && named.includes(group);
  } catch {
    return undefined;
  }
}

export type AdminGrantOutcome =
  /** A renewed token carries Admin for the practice and the profile reloaded with it. */
  | 'granted'
  /** The grant never showed in a renewed token within the attempts; the session is unchanged. */
  | 'pending'
  /** The token carries Admin, but the profile could not be re-read; the session is kept. */
  | 'reload';

interface SettleDeps {
  organizationId: string;
  /** The access group the renewed token must list; Admins unless named. */
  group?: string;
  reMint: () => Promise<string | null>;
  /** Re-reads the signed-in person without ever ending the session; false when the read failed. */
  reloadProfile: () => Promise<boolean>;
  wait: (ms: number) => Promise<void>;
  attempts?: number;
  intervalMs?: number;
}

// The server writes the Admin role and group before it answers, but the token is minted from a role
// search that can trail that write, so a renewed token is checked for the grant, a few times, bounded.
export async function settleAdminGrant(deps: SettleDeps): Promise<AdminGrantOutcome> {
  const attempts = deps.attempts ?? 4;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await deps.wait(deps.intervalMs ?? 1500);
    const token = await deps.reMint().catch(() => null);
    if (tokenGrantsAdmin(token, deps.organizationId, deps.group) === true) {
      const loaded = await deps.reloadProfile().catch(() => false);
      return loaded ? 'granted' : 'reload';
    }
  }
  return 'pending';
}
