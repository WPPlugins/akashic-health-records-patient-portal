import type { AnchorHTMLAttributes } from "react";
import type { Organization } from "fhir/r4";
import { PortalLink } from "../PortalDeparture/PortalLink";
import { useAuthServiceContext } from "../../services/AuthService";
import { useMyOrganizations } from "../../hooks/useMyOrganizations";
import { getHostedPatientPortalUrl, getPatientPortalUrl } from "../../utils/patientPortalUrl";
import { isUnreadableOrganization } from "../../utils/patientOrganizations";

type LinkKind = "portal" | "external" | "plain" | "invalid" | "unknown";

const originOf = (address: string | undefined): string | undefined => {
  if (!address) return undefined;
  try {
    const url = new URL(address);
    return url.protocol === "https:" ? url.origin : undefined;
  } catch {
    return undefined;
  }
};

const portalOrigins = (organizations: (Organization | null | undefined)[]): string[] =>
  organizations.flatMap((organization) => [getPatientPortalUrl(organization), getHostedPatientPortalUrl(organization)])
    .map(originOf).filter((origin): origin is string => Boolean(origin));

const isAkashicHost = (host: string): boolean => host === "akashic.health" || host.endsWith(".akashic.health");

// Only a server-stored practice portal or an Akashic site is a portal; missing support at a site never decides it.
const taskLinkKind = (href: string, registered: readonly string[], complete: boolean): LinkKind => {
  if (!href.startsWith("https://")) return "plain";
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "invalid";
  }
  if (url.username || url.password) return "invalid";
  if (isAkashicHost(url.hostname) && !url.port) return "portal";
  if (registered.includes(url.origin)) return "portal";
  return complete ? "external" : "unknown";
};

const useRegisteredPortalOrigins = (): { origins: string[]; complete: boolean; failed: boolean; retry: () => void } => {
  const { currentUser, USER_ROLES, wpOrganization } = useAuthServiceContext();
  const resourceType = currentUser?.fhir?.resourceType;
  const patientViewer = resourceType === USER_ROLES.PATIENT || resourceType === USER_ROLES.RELATED_PERSON;
  const { organizations, loading, error, retry } = useMyOrganizations({ enabled: patientViewer });
  const own = portalOrigins([wpOrganization?.current]);
  if (!patientViewer) return { origins: own, complete: true, failed: false, retry };
  if (error) return { origins: own, complete: false, failed: true, retry };
  const origins = [...own, ...portalOrigins(organizations)];
  return { origins, complete: !loading && !organizations.some(isUnreadableOrganization), failed: false, retry };
};

export const TaskUrl = ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => {
  const { origins, complete, failed, retry } = useRegisteredPortalOrigins();
  const kind = taskLinkKind(href, origins, complete);
  if (kind === "portal") return <PortalLink {...props} href={href}>{children}</PortalLink>;
  if (kind === "external") return <a {...props} href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
  if (kind === "plain") return <a {...props} href={href}>{children}</a>;
  return (
    <span>
      <span className={props.className}>{children}</span>
      {kind === "unknown" && failed && (
        <>
          {" "}We could not check where this link goes.{" "}
          <button type="button" className="text-primary underline" onClick={retry}>Try again</button>
        </>
      )}
    </span>
  );
};
