import { useEffect, useRef, useState } from "react";
import type { Bundle, FhirResource } from "fhir/r4";
import { environment } from "../environments/environment";
import { useHttpService } from "../services/HttpService.tsx";
import { recordName, statedSource, type HeldBackRead } from "../utils/records/heldBackRecords";

const API: Record<string, string> = { DocumentReference: environment.fhirFoundationApi, Encounter: environment.fhirBaseApi };
const apiFor = (resourceType: string): string => API[resourceType] ?? environment.fhirClinicalApi;

/** Enough to name what staff would read through; the rest are counted by kind. */
export const HELD_BACK_READ_LIMIT = 40;

type Item = { resourceType: string; id: string; versionId?: string; disposition: string };

/**
 * Names the records a packet leaves out by reading each one as the signed-in staff member, so a name is shown only
 * where their own access already shows the record. Only the version the packet pinned is used: a later edit says
 * nothing about what was left out, so a record whose pinned version cannot be read stays unnamed. Keyed to the packet.
 */
export function useHeldBackReads(items: ReadonlyArray<Item> | undefined, packet: string | undefined): { read: Map<string, HeldBackRead>; reading: boolean } {
  const { get } = useHttpService();
  const latest = useRef(items);
  latest.current = items;
  const [state, setState] = useState<{ for?: string; read: Map<string, HeldBackRead> }>({ read: new Map() });
  useEffect(() => {
    const now = latest.current;
    if (!packet || !now) return;
    const wanted = now.filter((item) => item.disposition !== "include").slice(0, HELD_BACK_READ_LIMIT);
    const controller = new AbortController();
    Promise.all(wanted.map(async (item): Promise<[string, HeldBackRead] | undefined> => {
      try {
        const resource = await pinnedVersion(item, controller.signal);
        if (!resource) return undefined;
        const name = recordName(resource);
        const stated = statedSource(resource);
        return [`${item.resourceType}/${item.id}`, { ...(name ? { name } : {}), ...(stated ? { stated } : {}) }];
      } catch {
        return undefined;
      }
    })).then((answers) => {
      if (!controller.signal.aborted) setState({ for: packet, read: new Map(answers.filter((a): a is [string, HeldBackRead] => Boolean(a))) });
    });
    return () => controller.abort();
  }, [get, packet]);
  async function pinnedVersion(item: Item, signal: AbortSignal): Promise<FhirResource | undefined> {
    if (!item.versionId) return undefined;
    const base = apiFor(item.resourceType) + "/" + item.resourceType + "/" + encodeURIComponent(item.id);
    const same = (r: FhirResource | undefined) => r && r.resourceType === item.resourceType && r.id === item.id && r.meta?.versionId === item.versionId ? r : undefined;
    // The history list is the mounted route; a single-version read and the current record are tried only if it lacks the pin.
    const listed = await get<Bundle>(base + "/_history", { signal }).then(
      (bundle) => (bundle?.resourceType === "Bundle" ? (bundle.entry ?? []) : []).map((e) => same(e.resource)).find(Boolean),
      () => undefined,
    );
    if (listed) return listed;
    const exact = await get<FhirResource>(base + "/_history/" + encodeURIComponent(item.versionId), { signal }).then(same, () => undefined);
    return exact ?? same(await get<FhirResource>(base, { signal }));
  }
  const current = state.for === packet;
  return { read: current ? state.read : new Map(), reading: Boolean(packet && items?.some((i) => i.disposition !== "include")) && !current };
}
