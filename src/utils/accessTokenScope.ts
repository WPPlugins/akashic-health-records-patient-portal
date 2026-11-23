/** A token without a readable scope claim grants no client write control. */
export const accessTokenHasScope = (token: string | null | undefined, scope: string): boolean => {
  if (!token) return false;
  try {
    const payload = token.split('.')[1];
    if (!payload) return false;
    const claims = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as { scope?: unknown };
    return typeof claims.scope === 'string' && claims.scope.split(' ').includes(scope);
  } catch {
    return false;
  }
};
