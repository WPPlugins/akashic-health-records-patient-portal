import { categorySystemOf, unsupportedScopes, type CatalogueMatch, type RecordsConnection, type ReplacementOutcome } from "../../../services/RecordsConnectionsService.tsx";
import { categoryWords } from "./retrievalWords.ts";

/** Renewal state comes from the server, never from the browser's clock. */
export const connectionStateLabel = (connection: RecordsConnection, now = Date.now()): string => {
  if (connection.status === "disconnected") return connection.replacedBy ? "Replaced" : "Switched off";
  if (connection.status === "needs-reconnect") return "Needs connecting again";
  if (connection.status === "pending") return "Not ready yet";
  if (connection.status === "adoption-failed") return "Not saved. Connect again.";
  if (connection.renewing) return "Renewing access";
  if (connection.standing === "unknown") return "Status not known yet";
  if (connection.expiresAt && Date.parse(connection.expiresAt) <= now) return "Expired";
  return "Connected";
};

export const connectionRecoveryWords = (connection: RecordsConnection): string | undefined => {
  if (connection.status === "connected" && connection.standing === "unknown")
    return "We could not check this connection. Try again in a few minutes.";
  if (connection.status !== "needs-reconnect") return undefined;
  if (connection.reconnectReason === "renewal-stopped")
    return "Access ran out. Connect again before reading records.";
  if (connection.reconnectReason === "renewal-unknown")
    return "We could not renew access. Connect again before reading records.";
  if (connection.reconnectReason === "credentials-unusable")
    return "Access to this health system ended. Connect again before reading records.";
  if (connection.reconnectReason === "registration-changed")
    return "The setup between Akashic and this health system changed. Connect again before reading records.";
  if (connection.reconnectReason === "client-config-unavailable")
    return "Akashic cannot renew access to this health system right now. Connect again before reading records.";
  return "Connect again before reading records.";
};

export const systemName = (named: { vendorDisplay: string; environmentLabel: string }): string =>
  named.vendorDisplay + " · " + named.environmentLabel;

/**
 * How a search result reads: a clinic found under its health system is named first, then where it is and whose
 * patient portal it uses, so a person sees why a different name is the one they sign in to.
 */
export const foundAs = (issuer: { vendorDisplay: string; environmentLabel: string; anyPractice?: boolean; match?: CatalogueMatch }): { title: string; lines: string[] } => {
  const match = issuer.match;
  const slip = match?.suggested ? ["Closest match to what you typed."] : [];
  if (!match && issuer.anyPractice) return { title: systemName(issuer), lines: ["For practices that use " + issuer.vendorDisplay + ". You choose your practice after you sign in."] };
  // A practice under a shared sign-in: the person signs in once, then picks this practice there.
  if (match?.sharedSignIn) return { title: match.name, lines: [...(match.place ? [match.place] : []),
    "Sign in with your " + (match.portal ?? issuer.vendorDisplay) + " patient portal account, then choose this practice.", ...slip] };
  if (!match || (!match.partOf && !match.portal)) return { title: systemName(issuer), lines: slip };
  return { title: match.name, lines: [
    ...(match.place ? [match.place] : []),
    (match.partOf ? "Part of " + match.partOf + ". " : "") + "Sign in with your " + (match.portal ?? match.partOf) + " patient portal account.",
    ...slip,
  ] };
};

/** One row per search result: the practices under a shared sign-in share its issuer, so each is told apart by name and place. */
export const offerKey = (issuer: { issuerId: string; match?: CatalogueMatch }): string =>
  issuer.match?.sharedSignIn ? issuer.issuerId + "|" + issuer.match.name + "|" + (issuer.match.place ?? "") : issuer.issuerId;

/**
 * The record types a grant reads, as the scopes name them; scopes that read nothing are not listed. A type read only in
 * some categories is listed with them, never as the whole type.
 */
export const readableTypes = (scopes: readonly string[]): string[] => {
  const types: string[] = [];
  const limited = new Map<string, Set<string>>();
  for (const scope of scopes) {
    if (unsupportedScopes([scope]).length) continue;
    const found = /^(?:patient|user)\/([A-Za-z*]+)\.(?:read|r|rs|\*)$/.exec(scope);
    if (found) {
      const type = found[1] === "*" ? "Everything shared" : kindWords(found[1]);
      if (!types.includes(type)) types.push(type);
      continue;
    }
    const category = /^(?:patient|user)\/(Observation|Condition)\.(?:read|r|rs|\*)\?category=(.+)$/.exec(scope);
    const code = category ? safeDecode(category[2]) : undefined;
    const system = category ? categorySystemOf(category[1]) : undefined;
    if (category && system && code?.startsWith(system + "|")) {
      limited.set(category[1], (limited.get(category[1]) ?? new Set()).add(code.slice(system.length + 1)));
    }
  }
  for (const [type, codes] of limited) {
    if (!types.includes(kindWords(type))) types.push(kindWords(type) + " (" + categoryWords([...codes].sort()) + ")");
  }
  return types;
};

const safeDecode = (value: string): string | undefined => {
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
};

/** Access granted in a form Akashic cannot use yet, named so its absence is not mistaken for a refusal. */
export const unusableGrantLine = (scopes: readonly string[]): string | undefined => {
  const kinds = unsupportedScopes(scopes);
  if (!kinds.length) return undefined;
  return kinds.every((kind) => kind in KIND_WORDS)
    ? "Shared in a way Akashic cannot read yet: " + kinds.map(kindWords).join(", ")
    : "Some shared records use a format Akashic cannot read yet.";
};

export const REVOCATION_WORDS: Record<NonNullable<RecordsConnection["revocation"]>, string> = {
  pending: "Switched off. We do not know yet if the other health system ended access.",
  revoked: "Switched off. The other health system ended access.",
  "not-supported": "Switched off. To end access there too, use that health system’s own portal.",
  "could-not-confirm": "Switched off. The other health system did not say it ended access.",
};

export const TOKENS_NOT_DELETED = "Akashic could not delete its saved access, but will not use it.";
export const TOKENS_DELETED = "Akashic deleted its saved access.";

/** Said of a switch-off whose result the server could not store: the list it reads next says what was kept. */
export const SWITCH_OFF_UNCONFIRMED = "Switched off. We could not save the final result. Check again.";

/**
 * Off with its stored access not known deleted: switching off again carries the cleanup on and turns nothing back on.
 * Once deleted, nothing is owed: with no access left to send, the other system cannot be asked again.
 */
export const withdrawalOwed = (connection: RecordsConnection): boolean => connection.status === "disconnected"
  && connection.cleanup !== "tokens-deleted";

/** Replaced by one that is listed and connected: that one is in use, and switching this one off is still owed. */
export const replacedInUse = (connection: RecordsConnection, listed: readonly RecordsConnection[]): boolean =>
  Boolean(connection.replacing) && listed.some((other) => other.connectionId === connection.replacing && other.status === "connected");

export const REPLACED_IN_USE = "A new connection to this system is in use. Switch this one off to finish replacing it.";

export const REPLACES_EARLIER = "Replaces an earlier connection to this health system.";

/** What a completed Connect again says of the connection it replaces. */
export const REPLACEMENT_WORDS: Record<ReplacementOutcome, string> = {
  retired: "The earlier connection was switched off. It stays in your list.",
  pending: "The earlier connection is still on. Switch it off to finish.",
  withdrawn: "The earlier connection was already switched off.",
  "not-replaced": "The earlier connection was not changed and is still listed.",
};

/** Plain names for the kinds of records a health system shares. */
const KIND_WORDS: Record<string, string> = {
  AllergyIntolerance: "Allergies", Condition: "Conditions", Immunization: "Immunizations (vaccines)", MedicationRequest: "Prescriptions",
  MedicationStatement: "Medications you take", Observation: "Readings & measurements", Procedure: "Procedures", Patient: "Your details",
};
export const kindWords = (kind: string): string => KIND_WORDS[kind] ?? kind;

export const issuerLine = (label: string): string | undefined => /^https?:/i.test(label.trim()) ? undefined : label;

/** Where a connection attempt stands, in plain words. */
const ATTEMPT_WORDS: Record<string, string> = {
  "awaiting-vendor": "Waiting for you to finish signing in at the other health system.",
  "awaiting-completion": "Signed in. Finishing the connection.",
  connected: "Connected.",
  refused: "The connection was not made. You can connect again.",
  expired: "The sign-in timed out. You can connect again.",
  disconnected: "Switched off.",
  "needs-reconnect": "Connect again before reading records.",
  "adoption-failed": "We could not save the connection. Connect again.",
};
export const attemptWords = (status: string): string => ATTEMPT_WORDS[status] ?? "Not finished yet. Check again in a moment.";
