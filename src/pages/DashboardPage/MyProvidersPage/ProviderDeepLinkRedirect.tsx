import { Navigate, useParams } from "react-router-dom";
import { OPEN_PRACTICE_PARAM } from "./MyProvidersPage.tsx";

/**
 * `/dashboard/providers/{id}` was a page. It is not one any more - a practice opens inside its card in
 * the list - but the URL keeps working.
 *
 * WHY THE URL SURVIVES A ROUTE THAT DOES NOT. Somebody may hold this link: a patient who bookmarked
 * their practice is exactly the engaged user we least want to break, and a 404 would punish them for a
 * decision we made about our own routing. The route stops BEING a route - nothing renders a page here,
 * so there is no component for anybody to find and build against later - while the address still lands
 * where the thing lives.
 *
 * THE ID HAS TO SURVIVE THE HOP, and that is the whole difficulty. A redirect that dropped it would
 * degrade to "go to the list", which is the same broken promise wearing a 200. It travels as a query
 * parameter the list reads on mount.
 *
 * AN UNKNOWN OR UNAUTHORISED ID LANDS ON THE LIST WITH NOTHING OPEN, never on an error. It looks
 * denial-shaped and is not: nothing is being refused, the practice is simply no longer theirs, and the
 * list of the practices that ARE theirs is the honest answer. Reaching for the denial rule here would
 * produce a refusal for a thing nobody refused.
 */
export const ProviderDeepLinkRedirect = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const to = orgId
    ? `/dashboard/providers?${OPEN_PRACTICE_PARAM}=${encodeURIComponent(orgId)}`
    : "/dashboard/providers";
  return <Navigate to={to} replace />;
};

export default ProviderDeepLinkRedirect;
