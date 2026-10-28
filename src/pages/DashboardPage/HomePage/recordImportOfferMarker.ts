// "Do this later" is a per-browser marker, never a completed setup step. Keyed by account (pool, subject),
// Patient, portal and origin so nobody else inherits it; unreadable storage shows the offer, never hides it.
const PREFIX = "akashic.recordImportOffer.v1";
const LATER = "later";

export type RecordImportOfferAccount = { pool: string; sub: string };

/** The session's account, read from its access token; undefined when it cannot be read whole. */
export const accountOfAccessToken = (accessToken: string | undefined): RecordImportOfferAccount | undefined => {
  try {
    const payload = accessToken?.split(".")[1];
    if (!payload) return undefined;
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof json?.iss === "string" && json.iss && typeof json?.sub === "string" && json.sub
      ? { pool: json.iss, sub: json.sub }
      : undefined;
  } catch {
    return undefined;
  }
};

export const recordImportOfferKey = (binding: {
  account: RecordImportOfferAccount;
  patientId: string;
  portal: string;
  origin: string;
}): string =>
  [PREFIX, binding.account.pool, binding.account.sub, "Patient/" + binding.patientId, binding.portal, binding.origin].join("|");

export const recordImportOfferPutOff = (key: string, store: () => Storage = () => window.localStorage): boolean => {
  try {
    return store().getItem(key) === LATER;
  } catch {
    return false;
  }
};

export const putOffRecordImportOffer = (key: string, store: () => Storage = () => window.localStorage): void => {
  try {
    store().setItem(key, LATER);
  } catch {
    // Not kept: the offer is shown again next time, which is the safe direction.
  }
};
