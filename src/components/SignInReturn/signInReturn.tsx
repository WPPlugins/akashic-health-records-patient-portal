import { Navigate, useLocation } from "react-router-dom";

const HOME = "/dashboard/home";
// A portal page and nothing else: no host, no climbing out, no other route.
const PORTAL_PAGE = /^\/dashboard(?:\/[A-Za-z0-9_-]+)+$/;

/** Where sign-in lands: the portal page that sent the visitor to sign in, otherwise Home. */
export const signInReturnPath = (state: unknown): string => {
  const from = (state as { from?: { pathname?: unknown } } | null)?.from;
  const pathname = from && typeof from === "object" ? from.pathname : undefined;
  return typeof pathname === "string" && PORTAL_PAGE.test(pathname) ? pathname : HOME;
};

/**
 * The signed-out redirect to sign-in, remembering only the page asked for. The page itself is not
 * rendered, and the guards on it still decide whether this viewer may open it after sign-in.
 */
export const RedirectToSignIn = () => {
  const location = useLocation();
  return <Navigate to="/login" replace state={{ from: { pathname: location.pathname } }} />;
};
