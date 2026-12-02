import { useCallback } from "react";
import { createPath, parsePath, useHref, useLocation, useNavigate, type NavigateOptions, type To } from "react-router-dom";

const hashRoute = (fragment: string): string => {
  const { pathname = "/", search, hash } = parsePath(fragment.slice(1));
  // HashRouter supplies the leading slash. createPath omits empty query and fragment markers.
  const routePath = pathname.startsWith("/") || pathname.startsWith(".") ? pathname : `/${pathname}`;
  return createPath({ pathname: routePath, search, hash });
};

/** An automatic redirect should yield to a hash change the router has yet to render. */
export const useNavigateFromCurrentRoute = () => {
  const href = useHref(useLocation());
  const navigate = useNavigate();
  return useCallback((to: To, options?: NavigateOptions) => {
    const sourceHash = new URL(href, window.location.href).hash;
    if (!sourceHash || hashRoute(sourceHash) === hashRoute(window.location.hash)) navigate(to, options);
  }, [href, navigate]);
};
