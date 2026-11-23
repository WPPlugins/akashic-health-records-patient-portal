import { useEffect, useMemo, useState } from "react";
import type { Appointment, Location } from "fhir/r4";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";
import { appointmentLocationId } from "../utils/appointmentDirections";

const siteKey = (id: string, practiceId: string): string => `${id}@${practiceId}`;

/**
 * The practice's loaded Locations plus each appointment's own site from another practice, read under
 * that practice's organization so a patient's booking elsewhere keeps its address and Directions.
 */
export const useAppointmentSites = (
  appointments: readonly Appointment[],
  locations: readonly Location[],
  practiceIdOf: (appointment: Appointment) => string | undefined,
) => {
  const { get } = useHttpService();
  const [read, setRead] = useState<{ sites: Record<string, Location>; finishedFor: string }>({
    sites: {},
    finishedFor: "",
  });

  const missing = useMemo(() => {
    const known = new Set(locations.map((location) => location.id));
    const wanted = new Map<string, string>();
    for (const appointment of appointments) {
      const id = appointmentLocationId(appointment);
      const practiceId = practiceIdOf(appointment);
      if (id && practiceId && !known.has(id)) wanted.set(id, practiceId);
    }
    return [...wanted].sort(([a], [b]) => a.localeCompare(b));
  }, [appointments, locations, practiceIdOf]);
  const missingKey = missing.map(([id, practiceId]) => siteKey(id, practiceId)).join(",");

  useEffect(() => {
    const toRead = missing.filter(([id, practiceId]) => !read.sites[siteKey(id, practiceId)]);
    if (toRead.length === 0) return;
    let cancelled = false;
    void Promise.all(toRead.map(async ([id, practiceId]) => {
      try {
        const location = await get<Location>(`${environment.fhirBaseApi}/Location/${id}`, { organizationId: practiceId });
        return location?.resourceType === "Location" && location.id === id
          ? [[siteKey(id, practiceId), location] as const]
          : [];
      } catch {
        // Without the site the panel keeps the booking's own place name; nothing is claimed about it.
        return [];
      }
    })).then((results) => {
      if (cancelled) return;
      setRead((previous) => ({
        sites: { ...previous.sites, ...Object.fromEntries(results.flat()) },
        finishedFor: missingKey,
      }));
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missingKey, get]);

  return useMemo(() => {
    const sites = [...locations];
    const pendingLocationIds = new Set<string>();
    for (const [id, practiceId] of missing) {
      const site = read.sites[siteKey(id, practiceId)];
      if (site) sites.push(site);
      else if (read.finishedFor !== missingKey) pendingLocationIds.add(id);
    }
    return { sites, pendingLocationIds };
  }, [locations, missing, missingKey, read]);
};

export default useAppointmentSites;
