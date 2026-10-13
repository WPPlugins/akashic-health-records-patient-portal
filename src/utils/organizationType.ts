import type { Organization } from "fhir/r4";

// "Payers are never care organizations" (Spencer, 2026-07-19). Insurance companies ARE modeled as FHIR
// `Organization` resources (type=pay) because Coverage.payor references an Organization, but they must NEVER be
// treated as a care provider in provider-facing surfaces (My Providers, care-team org directories, provider pickers).
// These helpers make that rule explicit and reusable instead of relying on incidental tag-based segregation.
const ORG_TYPE_SYSTEM = "http://terminology.hl7.org/CodeSystem/organization-type";

const hasTypeCode = (org: Organization | null | undefined, code: string): boolean =>
  !!org?.type?.some((t) => t.coding?.some((c) => c.system === ORG_TYPE_SYSTEM && c.code === code));

/** True when the Organization is a PAYER (insurance company), i.e. type coding organization-type|pay. */
export const isPayerOrganization = (org: Organization | null | undefined): boolean => hasTypeCode(org, "pay");

/** True when the Organization is a HEALTHCARE PROVIDER, i.e. type coding organization-type|prov. */
export const isProviderOrganization = (org: Organization | null | undefined): boolean => hasTypeCode(org, "prov");
